/**
 * Auto-Refresh Middleware
 *
 * Automatically refreshes access tokens when they're close to expiring.
 * Provides seamless UX without requiring manual token refresh.
 */

import jwt from 'jsonwebtoken';
import refreshTokenService from '../../services/refreshTokenService.js';
import cookieUtils from '../../lib/cookieUtils.js';
import logger from '../../lib/logger.js';
import metrics from '../../lib/metrics.js';
import retryUtils from '../../lib/retryUtils.js';

const REFRESH_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes before expiry

// Bounded timeout budget for refresh-token rotation, aligned with the
// request timeout middleware so an in-flight refresh cannot stall the request.
const REFRESH_TIMEOUT_MS = 5000;
const REFRESH_MAX_RETRIES = 2;
const REFRESH_RETRY_BASE_DELAY_MS = 100;

/**
 * Extract correlated TrustFi context (asset, fee, tenant, settlement) from the
 * request so logs and metrics keep the identifiers together.
 * @param {object} req - Express request
 * @returns {object} Correlated identifiers
 */
function extractTrustFiContext(req) {
  const body = req.body || {};
  const params = req.params || {};
  const headers = req.headers || {};

  return {
    asset: body.asset || params.asset || headers['x-trustfi-asset'] || 'unknown',
    fee: body.fee || params.fee || headers['x-trustfi-fee'] || 'unknown',
    tenant: body.tenantId || params.tenantId || headers['x-trustfi-tenant'] || 'unknown',
    settlement:
      body.settlementId || params.settlementId || headers['x-trustfi-settlement'] || 'unknown',
  };
}

/**
 * Wrap a promise with a bounded timeout so dependency calls cannot hang.
 * @param {Promise} promise - Operation to bound
 * @param {number} timeoutMs - Timeout budget
 * @returns {Promise} Resolves/rejects with the operation or a timeout error
 */
function withTimeout(promise, timeoutMs) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const timeoutError = new Error(`Refresh dependency timed out after ${timeoutMs}ms`);
      timeoutError.code = 'ETIMEDOUT';
      timeoutError.isTimeout = true;
      reject(timeoutError);
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

/**
 * Emit structured metrics for a dependency timeout/failure.
 * @param {object} context - Correlated TrustFi identifiers
 * @param {number} durationMs - Observed duration
 * @param {string} outcome - Outcome label
 */
function recordRefreshDependencyMetric(context, durationMs, outcome) {
  const labels = {
    asset: context.asset,
    fee: context.fee,
    tenant: context.tenant,
    settlement: context.settlement,
    outcome,
  };

  if (typeof metrics.incrementCounter === 'function') {
    metrics.incrementCounter('trustfi_autorefresh_dependency_timeout_total', labels);
  }
  if (typeof metrics.observeHistogram === 'function') {
    metrics.observeHistogram(
      'trustfi_autorefresh_dependency_duration_ms',
      durationMs,
      labels,
    );
  }
}

/**
 * Middleware to auto-refresh access tokens
 * @param {object} options - Configuration options
 * @returns {function} Express middleware function
 */
function autoRefreshMiddleware(options = {}) {
  const {
    enableCookieRefresh = true,
    enableHeaderRefresh = true,
    refreshThreshold = REFRESH_THRESHOLD_MS,
  } = options;

  return async (req, res, next) => {
    const authHeader = req.header('Authorization');

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next();
    }

    const token = authHeader.split(' ')[1];

    try {
      // Decode token without verification to check expiry
      const decoded = jwt.decode(token);

      if (!decoded || !decoded.exp) {
        return next();
      }

      const timeUntilExpiry = decoded.exp * 1000 - Date.now();

      // Only refresh if token is close to expiring
      if (timeUntilExpiry > refreshThreshold) {
        return next();
      }

      // Try to get refresh token from cookie or body
      let refreshToken = null;

      if (enableCookieRefresh) {
        refreshToken = cookieUtils.getRefreshTokenFromCookie(req);
      }

      if (!refreshToken && enableHeaderRefresh && req.body.refreshToken) {
        refreshToken = req.body.refreshToken;
      }

      if (!refreshToken) {
        return next();
      }

      // Attempt to refresh the token
      const deviceInfo = {
        type: 'auto_refresh',
        originalUserAgent: req.get('User-Agent'),
      };

      const trustFiContext = extractTrustFiContext(req);
      const startedAt = Date.now();

      let newTokens;
      try {
        newTokens = await retryUtils.retry(
          () =>
            withTimeout(
              refreshTokenService.rotateRefreshToken(
                refreshToken,
                deviceInfo,
                req.ip,
                req.get('User-Agent'),
              ),
              REFRESH_TIMEOUT_MS,
            ),
          {
            maxRetries: REFRESH_MAX_RETRIES,
            baseDelayMs: REFRESH_RETRY_BASE_DELAY_MS,
            shouldRetry: (err) => err && (err.isTimeout || err.code === 'ETIMEDOUT'),
          },
        );
      } catch (refreshError) {
        const durationMs = Date.now() - startedAt;
        const isTimeout =
          refreshError && (refreshError.isTimeout || refreshError.code === 'ETIMEDOUT');

        recordRefreshDependencyMetric(
          trustFiContext,
          durationMs,
          isTimeout ? 'timeout' : 'error',
        );

        // Reconciliation: the original token remains valid for downstream
        // handling; we never silently drop the request or token state.
        logger.error('[AutoRefresh] Refresh dependency failure', {
          message: refreshError && refreshError.message,
          code: refreshError && refreshError.code,
          timeout: isTimeout,
          durationMs,
          userId: decoded.userId,
          asset: trustFiContext.asset,
          fee: trustFiContext.fee,
          tenant: trustFiContext.tenant,
          settlement: trustFiContext.settlement,
        });

        return next();
      }

      // Set new access token in response header
      res.setHeader('X-New-Access-Token', newTokens.accessToken);

      // Optionally set new refresh token in cookie
      if (enableCookieRefresh) {
        cookieUtils.setRefreshTokenCookie(res, newTokens.refreshToken);
      }

      // Update the authorization header for downstream middleware
      req.headers.authorization = `Bearer ${newTokens.accessToken}`;

      logger.info('[AutoRefresh] Token refreshed', {
        userId: decoded.userId,
        asset: trustFiContext.asset,
        fee: trustFiContext.fee,
        tenant: trustFiContext.tenant,
        settlement: trustFiContext.settlement,
      });
    } catch (error) {
      // Auto-refresh failed, but continue with original token
      logger.warn('[AutoRefresh] Failed to refresh token', {
        message: error && error.message,
        code: error && error.code,
      });
    }

    next();
  };
}

/**
 * Middleware to handle token refresh errors gracefully
 */
function refreshErrorHandler() {
  return (err, req, res, next) => {
    if (err.name === 'TokenExpiredError') {
      // Check if we have a refresh token available
      const refreshToken = cookieUtils.getRefreshTokenFromCookie(req) || req.body.refreshToken;

      if (refreshToken) {
        return res.status(401).json({
          error: 'Access token expired',
          requiresRefresh: true,
          message: 'Please refresh your token',
        });
      }
    }

    next(err);
  };
}

/**
 * Helper function to check if token refresh is needed
 * @param {string} token - JWT token
 * @param {number} threshold - Time threshold in milliseconds
 * @returns {boolean} Whether refresh is needed
 */
function needsRefresh(token, threshold = REFRESH_THRESHOLD_MS) {
  try {
    const decoded = jwt.decode(token);
    if (!decoded || !decoded.exp) {
      return false;
    }

    const timeUntilExpiry = decoded.exp * 1000 - Date.now();
    return timeUntilExpiry <= threshold;
  } catch {
    return false;
  }
}

/**
 * Express route to handle explicit token refresh requests
 */
function createRefreshRoute() {
  return async (req, res) => {
    try {
      const { refreshToken } = req.body;

      if (!refreshToken) {
        return res.status(400).json({ error: 'Refresh token is required' });
      }

      const deviceInfo = {
        type: 'explicit_refresh',
        userAgent: req.get('User-Agent'),
      };

      const tokens = await refreshTokenService.rotateRefreshToken(
        refreshToken,
        deviceInfo,
        req.ip,
        req.get('User-Agent'),
      );

      // Set new refresh token in cookie if requested
      if (req.body.useCookie) {
        cookieUtils.setRefreshTokenCookie(res, tokens.refreshToken);
      }

      res.json({
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
      });
    } catch (error) {
      console.error('[RefreshRoute] Error:', error.message);

      if (error.message.includes('blacklisted')) {
        return res.status(403).json({ error: 'Token has been revoked' });
      }
      if (error.message.includes('Invalid') || error.message.includes('expired')) {
        return res.status(403).json({ error: 'Invalid refresh token' });
      }

      res.status(500).json({ error: 'Internal server error' });
    }
  };
}

export default {
  autoRefreshMiddleware,
  refreshErrorHandler,
  needsRefresh,
  createRefreshRoute,
  REFRESH_THRESHOLD_MS,
  REFRESH_TIMEOUT_MS,
  REFRESH_MAX_RETRIES,
};

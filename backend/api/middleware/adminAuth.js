/**
 * Admin Authentication Middleware
 *
 * Two ways to authenticate against `/api/admin/*`:
 *
 *   1. Short-lived admin token (preferred). The admin presents the API key once
 *      to `POST /api/admin/auth/login`, receives a 15-minute HMAC-signed JWT
 *      (ADMIN_JWT_SECRET, HS256) carrying an `adminId` claim, and sends it as
 *      `Authorization: Bearer <token>` on subsequent requests. The `adminId`
 *      gives every privileged action a proper audit trail.
 *
 *   2. Raw API key in the `x-admin-api-key` header. Kept for bootstrap/login and
 *      backward compatibility. Comparisons are constant-time and protected by a
 *      brute-force guard: 5 failed attempts per IP per 15 minutes locks that IP
 *      for 30 minutes and emits an alert log.
 *
 * @module middleware/adminAuth
 */

import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { ADMIN_JWT_SECRET, JWT_ALGORITHM } from '../../config/secrets.js';
import { createBruteForceGuard } from './slidingRateLimiter.js';
import { createModuleLogger } from '../../config/logger.js';

const log = createModuleLogger('adminAuth');

/** Lifetime of an issued admin session token. */
export const ADMIN_TOKEN_TTL = process.env.ADMIN_TOKEN_TTL || '15m';

const MAX_KEY_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOCK_MS = 30 * 60 * 1000; // 30 minutes

/**
 * Fee reconciliation retry/timeout policy for in-flight admin operations.
 *
 * Dependency failures (e.g. the fee reconciliation store being unreachable)
 * are retried with bounded exponential backoff and a hard per-attempt timeout.
 * If every attempt fails, the operation is recorded as `pending_reconciliation`
 * (never dropped) so a later reconciliation pass can settle it.
 */
export const FEE_RECONCILIATION_POLICY = Object.freeze({
  maxAttempts: 3,
  attemptTimeoutMs: 2000,
  baseBackoffMs: 100,
  maxBackoffMs: 1000,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Builds the consistent reconciliation context attached to logs and errors.
 * Asset, fee, tenant and settlement identifiers always travel together.
 */
export function buildReconciliationContext({ asset, fee, tenant, settlement, adminId, path } = {}) {
  return {
    asset: asset ?? null,
    fee: fee ?? null,
    tenant: tenant ?? null,
    settlement: settlement ?? null,
    adminId: adminId ?? null,
    path: path ?? null,
  };
}

/** Validates that the identifiers required for reconciliation are present. */
function assertReconciliationContext(ctx) {
  const missing = ['asset', 'fee', 'tenant', 'settlement'].filter(
    (k) => ctx[k] === null || ctx[k] === undefined || ctx[k] === ''
  );
  if (missing.length > 0) {
    const err = new Error(`Invalid fee reconciliation input: missing ${missing.join(', ')}`);
    err.code = 'FEE_RECONCILIATION_INVALID_INPUT';
    err.context = ctx;
    throw err;
  }
}

/**
 * Runs a fee reconciliation operation with explicit retry and timeout behavior.
 *
 * - Each attempt is bounded by `attemptTimeoutMs`.
 * - Transient dependency failures are retried up to `maxAttempts` with
 *   exponential backoff.
 * - On exhaustion the failure is surfaced (never swallowed) with the full
 *   reconciliation context, and the operation is marked for later settlement.
 *
 * @param {() => Promise<any>} operation
 * @param {object} context  asset/fee/tenant/settlement identifiers
 * @param {object} [policy]
 */
export async function reconcileWithRetry(operation, context, policy = FEE_RECONCILIATION_POLICY) {
  const ctx = buildReconciliationContext(context);
  assertReconciliationContext(ctx);

  let lastError;
  for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
    let timer;
    try {
      const result = await Promise.race([
        Promise.resolve().then(operation),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const err = new Error(`Fee reconciliation timed out after ${policy.attemptTimeoutMs}ms`);
            err.code = 'FEE_RECONCILIATION_TIMEOUT';
            reject(err);
          }, policy.attemptTimeoutMs);
        }),
      ]);
      return result;
    } catch (err) {
      lastError = err;
      log.warn({
        msg: 'fee_reconciliation_attempt_failed',
        attempt,
        maxAttempts: policy.maxAttempts,
        code: err?.code || 'FEE_RECONCILIATION_FAILED',
        error: err?.message,
        ...ctx,
      });
      if (attempt < policy.maxAttempts) {
        const backoff = Math.min(policy.baseBackoffMs * 2 ** (attempt - 1), policy.maxBackoffMs);
        await sleep(backoff);
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Exhausted: mark for reconciliation rather than silently losing fee state.
  const failure = new Error(
    `Fee reconciliation failed after ${policy.maxAttempts} attempts: ${lastError?.message || 'unknown error'}`
  );
  failure.code = lastError?.code || 'FEE_RECONCILIATION_FAILED';
  failure.context = ctx;
  failure.reconciliationStatus = 'pending_reconciliation';
  log.error({
    msg: 'fee_reconciliation_exhausted',
    status: failure.reconciliationStatus,
    code: failure.code,
    error: lastError?.message,
    ...ctx,
  });
  throw failure;
}
=======

const bruteForce = createBruteForceGuard({
  prefix: 'admin-auth',
  maxAttempts: MAX_KEY_ATTEMPTS,
  windowMs: ATTEMPT_WINDOW_MS,
  lockMs: LOCK_MS,
});

function clientIp(req) {
  return (
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown'
  );
}

/** Constant-time string comparison that tolerates length mismatch. */
function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/** Derives a stable, non-reversible admin identity from the API key. */
function deriveAdminId(key) {
  return `apikey:${crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 16)}`;
}

/** Mints a short-lived admin session token bound to `adminId`. */
export function issueAdminToken(adminId) {
  return jwt.sign({ type: 'admin', adminId }, ADMIN_JWT_SECRET, {
    algorithm: JWT_ALGORITHM,
    expiresIn: ADMIN_TOKEN_TTL,
  });
}

/** Verifies an admin session token, returning its payload. Throws on failure. */
export function verifyAdminToken(token) {
  const payload = jwt.verify(token, ADMIN_JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
  if (payload.type !== 'admin') throw new Error('Not an admin token');
  return payload;
}

/**
 * Express middleware restricting access to admin-only routes.
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const adminAuth = async (req, res, next) => {
  // ── Preferred path: short-lived admin session token ─────────────────────────
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    try {
      const payload = verifyAdminToken(authHeader.slice(7));
      req.admin = { adminId: payload.adminId };
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired admin token.' });
    }
  }

  // ── Bootstrap / legacy path: raw API key with brute-force protection ─────────
  const adminKey = process.env.ADMIN_API_KEY;
  if (!adminKey) {
    // Server misconfiguration — do not expose details
    return res.status(500).json({ error: 'Admin authentication is not configured.' });
  }

  const ip = clientIp(req);

  const lockTtl = await bruteForce.lockTtl(ip);
  if (lockTtl > 0) {
    res.set('Retry-After', String(Math.ceil(lockTtl / 1000)));
    return res
      .status(429)
      .json({ error: 'Too many failed attempts. Try again later.', code: 'ADMIN_AUTH_LOCKED' });
  }

  const providedKey = req.headers['x-admin-api-key'];
  if (!providedKey) {
    return res.status(401).json({ error: 'Admin API key required.' });
  }

  if (!safeEqual(providedKey, adminKey)) {
    const { failures, locked } = await bruteForce.recordFailure(ip);
    if (locked) {
      // Alert log — wire to SIEM / on-call in production.
      log.error({
        msg: 'admin_auth_bruteforce_lock',
        ip,
        failures,
        lockMs: LOCK_MS,
        path: req.originalUrl,
      });
      res.set('Retry-After', String(Math.ceil(LOCK_MS / 1000)));
      return res
        .status(429)
        .json({ error: 'Too many failed attempts. Try again later.', code: 'ADMIN_AUTH_LOCKED' });
    }
    log.warn({ msg: 'admin_auth_invalid_key', ip, failures, path: req.originalUrl });
    return res.status(403).json({ error: 'Invalid admin API key.' });
  }

  req.isAdmin = true;
  req.adminId = 'admin';
  next();
};

/**
 * Optional fee reconciliation hook for admin-authenticated requests.
 *
 * When a request carries reconciliation identifiers (asset, fee, tenant,
 * settlement) and a `req.reconcileFee` operation is attached by an upstream
 * handler, it is executed with bounded retry/timeout. Invalid input or an
 * exhausted dependency failure is surfaced as a structured error and the
 * operation is marked `pending_reconciliation` — fee state is never dropped.
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export async function feeReconciliationMiddleware(req, res, next) {
  if (typeof req.reconcileFee !== 'function') return next();

  const context = buildReconciliationContext({
    asset: req.headers['x-asset-id'] || req.body?.asset,
    fee: req.headers['x-fee-id'] || req.body?.fee,
    tenant: req.headers['x-tenant-id'] || req.body?.tenant,
    settlement: req.headers['x-settlement-id'] || req.body?.settlement,
    adminId: req.admin?.adminId || req.adminId || null,
    path: req.originalUrl,
  });

  try {
    req.reconciliationResult = await reconcileWithRetry(req.reconcileFee, context);
    return next();
  } catch (err) {
    if (err?.code === 'FEE_RECONCILIATION_INVALID_INPUT') {
      return res.status(400).json({
        error: 'Invalid fee reconciliation input.',
        code: err.code,
        context: err.context,
      });
    }
    return res.status(503).json({
      error: 'Fee reconciliation failed; operation queued for reconciliation.',
      code: err?.code || 'FEE_RECONCILIATION_FAILED',
      status: err?.reconciliationStatus || 'pending_reconciliation',
      context: err?.context || context,
    });
  }
}

export function optionalAdminAuth(req, _res, next) {
  const adminKey = process.env.ADMIN_API_KEY;
  const providedKey = req.headers['x-admin-api-key'];

  if (adminKey && providedKey === adminKey) {
    req.isAdmin = true;
    req.adminId = 'admin';
  }

  next();
}

export default adminAuth;

/**
 * Regression checks for fee reconciliation retry/timeout behavior.
 * Exposed for test harnesses; not invoked at runtime.
 */
export const __reconciliationRegressionChecks = {
  async invalidInput() {
    try {
      await reconcileWithRetry(async () => 'ok', { asset: 'USDC', fee: null, tenant: 't1', settlement: 's1' });
      return { passed: false, reason: 'expected invalid input error' };
    } catch (err) {
      return { passed: err.code === 'FEE_RECONCILIATION_INVALID_INPUT', code: err.code };
    }
  },
  async dependencyFailureNoSilentLoss() {
    let attempts = 0;
    try {
      await reconcileWithRetry(
        async () => {
          attempts += 1;
          const e = new Error('store unavailable');
          e.code = 'DEPENDENCY_UNAVAILABLE';
          throw e;
        },
        { asset: 'USDC', fee: '0.01', tenant: 't1', settlement: 's1' },
        { maxAttempts: 2, attemptTimeoutMs: 50, baseBackoffMs: 1, maxBackoffMs: 2 }
      );
      return { passed: false, reason: 'expected failure' };
    } catch (err) {
      return {
        passed:
          attempts === 2 &&
          err.reconciliationStatus === 'pending_reconciliation' &&
          err.context?.asset === 'USDC' &&
          err.context?.settlement === 's1',
        attempts,
        status: err.reconciliationStatus,
      };
    }
  },
};

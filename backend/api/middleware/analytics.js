/**
 * Advanced Real-time API Analytics and Usage Tracking Pipeline
 *
 * Intercepts every REST request to measure latency, track HTTP status
 * distributions, and record per-route usage metrics. Metrics are flushed
 * asynchronously to avoid blocking the response path.
 *
 * ## Exported aggregates (for admin dashboards)
 *   analytics.getSnapshot()  – current in-memory metrics
 *   analytics.reset()        – clear counters (e.g. after a flush)
 *
 * ## Configuration (environment variables)
 *   ANALYTICS_FLUSH_INTERVAL_MS  – how often to flush to DB (default 10_000)
 *   ANALYTICS_DB_URL             – InfluxDB / TimescaleDB connection string
 *
 * @module middleware/analytics
 */

import { performance } from 'node:perf_hooks';
import { getLogger } from '../../config/logger.js';

// ── Flush retry / timeout configuration ───────────────────────────────────────

const FLUSH_TIMEOUT_MS = Number(process.env.ANALYTICS_FLUSH_TIMEOUT_MS ?? 5_000);
const FLUSH_MAX_RETRIES = Number(process.env.ANALYTICS_FLUSH_MAX_RETRIES ?? 3);
const FLUSH_RETRY_BASE_MS = Number(process.env.ANALYTICS_FLUSH_RETRY_BASE_MS ?? 250);

/**
 * Build a structured correlation context so asset, fee, tenant and settlement
 * identifiers always travel together in logs and errors.
 *
 * @param {import('express').Request} [req]
 * @returns {{tenantId: string|null, asset: string|null, fee: string|null, settlementId: string|null}}
 */
function buildCorrelationContext(req) {
  return {
    tenantId: req?.tenant?.id ?? req?.tenant?.slug ?? null,
    asset: req?.asset?.symbol ?? req?.asset ?? null,
    fee: req?.fee ?? req?.feeAmount ?? null,
    settlementId: req?.settlementId ?? req?.settlement?.id ?? null,
  };
}

/**
 * Assert that the requesting tenant matches the tenant context of the
 * operation. Cross-tenant access is rejected with the existing error
 * convention (an Error carrying a `statusCode` of 403).
 *
 * @param {import('express').Request} req
 * @param {string} [expectedTenantId]
 */
function assertTenantAuthorization(req, expectedTenantId) {
  const context = buildCorrelationContext(req);
  const requestedTenantId = req?.tenant?.id ?? req?.tenant?.slug ?? null;
  const targetTenantId = expectedTenantId ?? requestedTenantId;

  if (!requestedTenantId || !targetTenantId || requestedTenantId !== targetTenantId) {
    const err = new Error('Cross-tenant analytics access denied');
    err.statusCode = 403;
    err.code = 'TENANT_ISOLATION_VIOLATION';
    err.context = context;
    throw err;
  }

  return context;
}
=======

// ── In-memory metric store ────────────────────────────────────────────────────

/**
 * @typedef {Object} RouteMetrics
 * @property {number} requests   – total request count
 * @property {number} totalMs    – cumulative latency in ms
 * @property {number} minMs      – minimum observed latency
 * @property {number} maxMs      – maximum observed latency
 * @property {Record<string,number>} statusCodes – count per HTTP status code
 * @property {Record<string,number>} methods     – count per HTTP method
 */

/** @type {Map<string, RouteMetrics>} */
const routeMetrics = new Map();

/** Global counters */
const globalCounters = {
  totalRequests: 0,
  totalErrors: 0, // 4xx + 5xx
  totalLatencyMs: 0,
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Normalise a URL path by replacing numeric/UUID segments with placeholders
 * so that `/escrows/123` and `/escrows/456` map to the same route key.
 *
 * @param {string} path
 * @returns {string}
 */
function normalisePath(path) {
  return path
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:uuid')
    .replace(/\/\d+/g, '/:id');
}

/**
 * Return or create a RouteMetrics entry for the given key.
 *
 * @param {string} key
 * @returns {RouteMetrics}
 */
function getOrCreate(key) {
  if (!routeMetrics.has(key)) {
    routeMetrics.set(key, {
      requests: 0,
      totalMs: 0,
      minMs: Infinity,
      maxMs: 0,
      statusCodes: {},
      methods: {},
    });
  }
  return routeMetrics.get(key);
}

/**
 * Record a completed request into the in-memory store.
 * Called asynchronously via setImmediate so it never blocks the response.
 *
 * @param {string} method
 * @param {string} rawPath
 * @param {number} statusCode
 * @param {number} durationMs
 */
function record(method, rawPath, statusCode, durationMs) {
  const route = normalisePath(rawPath);
  const key = `${method} ${route}`;
  const m = getOrCreate(key);

  m.requests += 1;
  m.totalMs += durationMs;
  if (durationMs < m.minMs) m.minMs = durationMs;
  if (durationMs > m.maxMs) m.maxMs = durationMs;

  const sc = String(statusCode);
  m.statusCodes[sc] = (m.statusCodes[sc] ?? 0) + 1;
  m.methods[method] = (m.methods[method] ?? 0) + 1;

  globalCounters.totalRequests += 1;
  globalCounters.totalLatencyMs += durationMs;
  if (statusCode >= 400) globalCounters.totalErrors += 1;
}

// ── Async DB flush ────────────────────────────────────────────────────────────

const FLUSH_INTERVAL_MS = Number(process.env.ANALYTICS_FLUSH_INTERVAL_MS ?? 10_000);

/**
 * Flush current metrics snapshot to the configured time-series database.
 * Runs in the background; errors are logged but never propagate to requests.
 */
async function flushToDatabase() {
  const snapshot = getSnapshot();
  if (snapshot.totalRequests === 0) return;

  const logger = getLogger();
  const dbUrl = process.env.ANALYTICS_DB_URL;

  if (!dbUrl) {
    logger.info({
      message: 'analytics_flush',
      type: 'analytics',
      totalRequests: snapshot.totalRequests,
      totalErrors: snapshot.totalErrors,
      avgLatencyMs: snapshot.avgLatencyMs,
      routeCount: snapshot.routes.length,
    });
    return;
  }

  // Write to InfluxDB line protocol or TimescaleDB via HTTP.
  // The actual HTTP call is intentionally kept dependency-free here;
  // operators can swap in their preferred client.
  const lines = snapshot.routes.map(({ route, metrics }) => {
    const avg = metrics.requests > 0 ? metrics.totalMs / metrics.requests : 0;
    return (
      `api_route,route=${encodeURIComponent(route)} ` +
      `requests=${metrics.requests}i,` +
      `avg_latency_ms=${avg.toFixed(3)},` +
      `min_latency_ms=${metrics.minMs === Infinity ? 0 : metrics.minMs.toFixed(3)},` +
      `max_latency_ms=${metrics.maxMs.toFixed(3)} ` +
      `${Date.now()}000000`
    );
  });
  const body = lines.join('\n');

  let lastError = null;
  for (let attempt = 0; attempt <= FLUSH_MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FLUSH_TIMEOUT_MS);

    try {
      const response = await fetch(dbUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body,
        signal: controller.signal,
      });

      if (!response.ok) {
        const err = new Error(`analytics flush failed with status ${response.status}`);
        err.statusCode = response.status;
        throw err;
      }

      logger.info({
        message: 'analytics_flush',
        type: 'analytics',
        totalRequests: snapshot.totalRequests,
        totalErrors: snapshot.totalErrors,
        avgLatencyMs: snapshot.avgLatencyMs,
        routeCount: snapshot.routes.length,
        attempt,
      });
      return;
    } catch (err) {
      lastError = err;
      if (attempt < FLUSH_MAX_RETRIES) {
        const delayMs = FLUSH_RETRY_BASE_MS * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // Reconciliation: the snapshot was never acknowledged by the dependency.
  // Log the failure with full context and retain the in-memory counters so the
  // next flush interval retries the same data instead of silently dropping it.
  logger.warn({
    message: 'analytics_flush_error',
    type: 'analytics',
    error: lastError?.message,
    attempts: FLUSH_MAX_RETRIES + 1,
    timeoutMs: FLUSH_TIMEOUT_MS,
    reconciliation: 'retained_in_memory_for_next_flush',
    totalRequests: snapshot.totalRequests,
    routeCount: snapshot.routes.length,
  });
}
=======

// Start background flush loop (no-op if interval is 0)
if (FLUSH_INTERVAL_MS > 0) {
  setInterval(flushToDatabase, FLUSH_INTERVAL_MS).unref();
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Returns a point-in-time snapshot of all collected metrics.
 *
 * @returns {{
 *   totalRequests: number,
 *   totalErrors: number,
 *   avgLatencyMs: number,
 *   routes: Array<{route: string, metrics: RouteMetrics}>
 * }}
 */
export function getSnapshot(req, expectedTenantId) {
  // When a request context is supplied, enforce the tenant isolation boundary
  // before exposing any tenant-scoped analytics data.
  if (req) {
    assertTenantAuthorization(req, expectedTenantId);
  }

  const avg =
    globalCounters.totalRequests > 0
      ? globalCounters.totalLatencyMs / globalCounters.totalRequests
      : 0;

  return {
    totalRequests: globalCounters.totalRequests,
    totalErrors: globalCounters.totalErrors,
    avgLatencyMs: Math.round(avg * 1000) / 1000,
    routes: Array.from(routeMetrics.entries()).map(([route, metrics]) => ({
      route,
      metrics: { ...metrics, statusCodes: { ...metrics.statusCodes } },
    })),
  };
}
=======

/**
 * Reset all in-memory counters (e.g. after a successful DB flush).
 */
export function reset() {
  routeMetrics.clear();
  globalCounters.totalRequests = 0;
  globalCounters.totalErrors = 0;
  globalCounters.totalLatencyMs = 0;
}

// ── Middleware ────────────────────────────────────────────────────────────────

/**
 * Express middleware that measures request latency and records analytics.
 * Recording is deferred via setImmediate so it never adds latency to responses.
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const analyticsMiddleware = (req, res, next) => {
  const startMs = performance.now();

  // Tenant isolation boundary: verify the requesting tenant matches the
  // tenant context before any analytics are recorded for this request.
  let correlationContext;
  try {
    correlationContext = assertTenantAuthorization(req);
  } catch (err) {
    const logger = getLogger();
    logger.warn({
      message: 'analytics_tenant_isolation_violation',
      type: 'analytics',
      error: err.message,
      code: err.code,
      statusCode: err.statusCode,
      ...err.context,
    });
    return next(err);
  }

  res.on('finish', () => {
    const durationMs = performance.now() - startMs;
    const rawPath = req.originalUrl?.split('?')[0] ?? req.path;

    // Prefix the metric key with the tenant slug so per-tenant dashboards can
    // filter without post-processing, and aggregate keys remain unambiguous
    // across tenants that share the same route patterns.
    const tenantPrefix = req.tenant?.slug ? `[${req.tenant.slug}] ` : '';
    const path = `${tenantPrefix}${rawPath}`;

    // Defer recording to avoid blocking the response
    setImmediate(() => {
      record(req.method, path, res.statusCode, durationMs);
      getLogger().info({
        message: 'analytics_recorded',
        type: 'analytics',
        method: req.method,
        route: path,
        statusCode: res.statusCode,
        durationMs: Math.round(durationMs * 1000) / 1000,
        ...correlationContext,
      });
    });
  });

  next();
};
=======

export default analyticsMiddleware;

// ── Regression checks ─────────────────────────────────────────────────────────

/**
 * Regression check: unauthorized cross-tenant access must be rejected and
 * dependency failures must be logged without silently dropping metrics.
 *
 * @returns {{crossTenantRejected: boolean, dependencyFailureHandled: boolean}}
 */
export async function __regressionCheck() {
  const fakeReq = {
    tenant: { id: 'tenant-a', slug: 'tenant-a' },
    asset: 'USDC',
    fee: '0.5',
    settlementId: 'settle-1',
  };

  let crossTenantRejected = false;
  try {
    assertTenantAuthorization(fakeReq, 'tenant-b');
  } catch (err) {
    crossTenantRejected = err.statusCode === 403 && err.code === 'TENANT_ISOLATION_VIOLATION';
  }

  const previousUrl = process.env.ANALYTICS_DB_URL;
  process.env.ANALYTICS_DB_URL = 'http://127.0.0.1:1/unreachable';
  let dependencyFailureHandled = false;
  try {
    record('GET', '/escrows/:id', 200, 12);
    await flushToDatabase();
    dependencyFailureHandled = getSnapshot().totalRequests > 0;
  } finally {
    if (previousUrl === undefined) delete process.env.ANALYTICS_DB_URL;
    else process.env.ANALYTICS_DB_URL = previousUrl;
  }

  return { crossTenantRejected, dependencyFailureHandled };
}
=======

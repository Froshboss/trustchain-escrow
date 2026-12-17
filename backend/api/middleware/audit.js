/**
 * Audit Middleware
 *
 * Automatically logs authentication events and HTTP state-change requests
 * (POST / PATCH / PUT / DELETE) after the response is sent.
 *
 * Usage:
 *   import auditMiddleware from '../middleware/audit.js';
 *   app.use(auditMiddleware);
 *
 * @module middleware/audit
 */

import auditService, { AuditCategory, AuditAction } from '../../services/auditService.js';

// Settlement notification audit writes are retried with bounded backoff and a
// hard timeout so a slow/failing audit dependency cannot hang the response
// path or silently drop records. Records that exhaust retries are queued for
// reconciliation (see `reconcilePendingSettlementAudits`).
const SETTLEMENT_AUDIT_MAX_ATTEMPTS = 3;
const SETTLEMENT_AUDIT_TIMEOUT_MS = 2000;
const SETTLEMENT_AUDIT_RETRY_BASE_MS = 50;
const SETTLEMENT_AUDIT_MAX_PENDING = 500;

// Idempotency window for settlement notification audit records: retried or
// duplicate deliveries of the same settlement notification are deduplicated.
const SETTLEMENT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const settlementIdempotencyCache = new Map();
const pendingSettlementAudits = new Map();

function pruneSettlementIdempotencyCache(now = Date.now()) {
  for (const [key, expiresAt] of settlementIdempotencyCache) {
    if (expiresAt <= now) settlementIdempotencyCache.delete(key);
  }
}

/**
 * Build the idempotency key for a settlement notification audit record.
 * Keeps asset, fee, tenant and settlement identifiers together.
 */
function buildSettlementIdempotencyKey(ctx) {
  return [
    'settlement-audit',
    ctx.tenantId ?? 'unknown-tenant',
    ctx.settlementId ?? 'unknown-settlement',
    ctx.asset ?? 'unknown-asset',
    ctx.fee ?? 'unknown-fee',
  ].join(':');
}

/**
 * Extract settlement context from the request, keeping asset, fee, tenant and
 * settlement identifiers together for logs, metadata and errors.
 */
function resolveSettlementContext(req) {
  const body = req.body || {};
  const params = req.params || {};
  const headers = req.headers || {};
  return {
    settlementId:
      params.settlementId || params.id || body.settlementId || body.id || req.settlementId || null,
    asset: body.asset || body.assetCode || params.asset || headers['x-asset-code'] || null,
    fee: body.fee ?? body.feeAmount ?? params.fee ?? headers['x-fee-amount'] ?? null,
    tenantId:
      body.tenantId || params.tenantId || headers['x-tenant-id'] || req.tenantId || null,
  };
}

function isSettlementNotificationRequest(req, match) {
  if (!match) return false;
  if (match.category !== AuditCategory.PAYMENT) return false;
  return /\/settlement/i.test(req.path || '');
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${ms}ms`);
      err.code = 'AUDIT_TIMEOUT';
      reject(err);
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function delay(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

function queuePendingSettlementAudit(entry) {
  if (pendingSettlementAudits.size >= SETTLEMENT_AUDIT_MAX_PENDING) {
    // Bound memory: drop the oldest pending record but surface it loudly so it
    // is never lost silently.
    const oldestKey = pendingSettlementAudits.keys().next().value;
    if (oldestKey !== undefined) {
      const dropped = pendingSettlementAudits.get(oldestKey);
      pendingSettlementAudits.delete(oldestKey);
      console.error('[audit] settlement audit reconciliation queue overflow', {
        droppedKey: oldestKey,
        droppedContext: dropped?.context,
      });
    }
  }
  pendingSettlementAudits.set(entry.idempotencyKey, entry);
}

/**
 * Write a settlement notification audit record with bounded retries, a hard
 * timeout, and idempotent deduplication. On dependency failure the record is
 * queued for reconciliation instead of being silently dropped.
 */
async function writeSettlementAuditIdempotent(entry) {
  const now = Date.now();
  pruneSettlementIdempotencyCache(now);

  const existing = settlementIdempotencyCache.get(entry.idempotencyKey);
  if (existing && existing > now) {
    return { deduplicated: true };
  }
  // Mark in-flight/complete before writing so concurrent duplicate deliveries
  // are deduplicated.
  settlementIdempotencyCache.set(entry.idempotencyKey, now + SETTLEMENT_IDEMPOTENCY_TTL_MS);

  let lastError;
  for (let attempt = 1; attempt <= SETTLEMENT_AUDIT_MAX_ATTEMPTS; attempt += 1) {
    try {
      await withTimeout(
        Promise.resolve(auditService.log(entry.payload)),
        SETTLEMENT_AUDIT_TIMEOUT_MS,
        'settlement audit write'
      );
      pendingSettlementAudits.delete(entry.idempotencyKey);
      return { deduplicated: false, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (attempt < SETTLEMENT_AUDIT_MAX_ATTEMPTS) {
        await delay(SETTLEMENT_AUDIT_RETRY_BASE_MS * 2 ** (attempt - 1));
      }
    }
  }

  // Exhausted retries: keep the record for reconciliation and log the full
  // settlement context so the failure is observable.
  queuePendingSettlementAudit(entry);
  console.error('[audit] settlement notification audit write failed; queued for reconciliation', {
    idempotencyKey: entry.idempotencyKey,
    context: entry.context,
    attempts: SETTLEMENT_AUDIT_MAX_ATTEMPTS,
    error: lastError?.message,
  });
  return { deduplicated: false, queued: true, error: lastError };
}

/**
 * Reconcile queued settlement audit records. Intended to be invoked by a
 * scheduled job or on-demand; returns the number of records reconciled.
 */
export async function reconcilePendingSettlementAudits() {
  let reconciled = 0;
  for (const [key, entry] of Array.from(pendingSettlementAudits.entries())) {
    try {
      await withTimeout(
        Promise.resolve(auditService.log(entry.payload)),
        SETTLEMENT_AUDIT_TIMEOUT_MS,
        'settlement audit reconciliation'
      );
      pendingSettlementAudits.delete(key);
      reconciled += 1;
    } catch (err) {
      console.error('[audit] settlement audit reconciliation attempt failed', {
        idempotencyKey: key,
        context: entry.context,
        error: err?.message,
      });
    }
  }
  return reconciled;
}

/**
 * Test helper: reset in-memory idempotency and reconciliation state.
 */
export function __resetSettlementAuditState() {
  settlementIdempotencyCache.clear();
  pendingSettlementAudits.clear();
}

export function __getPendingSettlementAudits() {
  return Array.from(pendingSettlementAudits.values());
}

// Map route patterns to audit metadata so we can enrich log entries.
const ROUTE_MAP = [
  // Auth-like events inferred from path
  {
    method: 'POST',
    pattern: /\/api\/users\/login/,
    category: AuditCategory.AUTH,
    action: AuditAction.LOGIN,
  },
  {
    method: 'POST',
    pattern: /\/api\/users\/logout/,
    category: AuditCategory.AUTH,
    action: AuditAction.LOGOUT,
  },
  // Escrow
  {
    method: 'POST',
    pattern: /\/api\/escrows$/,
    category: AuditCategory.ESCROW,
    action: AuditAction.CREATE_ESCROW,
  },
  {
    method: 'PATCH',
    pattern: /\/api\/escrows\/[^/]+\/cancel/,
    category: AuditCategory.ESCROW,
    action: AuditAction.CANCEL_ESCROW,
  },
  // Milestones
  {
    method: 'POST',
    pattern: /\/api\/escrows\/[^/]+\/milestones$/,
    category: AuditCategory.MILESTONE,
    action: AuditAction.ADD_MILESTONE,
  },
  {
    method: 'POST',
    pattern: /\/milestones\/[^/]+\/submit/,
    category: AuditCategory.MILESTONE,
    action: AuditAction.SUBMIT_MILESTONE,
  },
  {
    method: 'POST',
    pattern: /\/milestones\/[^/]+\/approve/,
    category: AuditCategory.MILESTONE,
    action: AuditAction.APPROVE_MILESTONE,
  },
  {
    method: 'POST',
    pattern: /\/milestones\/[^/]+\/reject/,
    category: AuditCategory.MILESTONE,
    action: AuditAction.REJECT_MILESTONE,
  },
  // Disputes
  {
    method: 'POST',
    pattern: /\/api\/disputes$/,
    category: AuditCategory.DISPUTE,
    action: AuditAction.RAISE_DISPUTE,
  },
  {
    method: 'POST',
    pattern: /\/api\/disputes\/[^/]+\/resolve/,
    category: AuditCategory.DISPUTE,
    action: AuditAction.RESOLVE_DISPUTE,
  },
  // Admin
  {
    method: 'POST',
    pattern: /\/api\/admin\/users\/[^/]+\/suspend/,
    category: AuditCategory.ADMIN,
    action: AuditAction.SUSPEND_USER,
  },
  {
    method: 'POST',
    pattern: /\/api\/admin\/users\/[^/]+\/ban/,
    category: AuditCategory.ADMIN,
    action: AuditAction.BAN_USER,
  },
  {
    method: 'PATCH',
    pattern: /\/api\/admin\/settings/,
    category: AuditCategory.ADMIN,
    action: AuditAction.UPDATE_SETTINGS,
  },
  // Payments
  {
    method: 'POST',
    pattern: /\/api\/payments\/checkout/,
    category: AuditCategory.PAYMENT,
    action: AuditAction.PAYMENT_INITIATED,
  },
  {
    method: 'POST',
    pattern: /\/api\/payments\/settlement\/notify/,
    category: AuditCategory.PAYMENT,
    action: AuditAction.PAYMENT_INITIATED,
  },
  {
    method: 'POST',
    pattern: /\/api\/payments\/[^/]+\/refund/,
    category: AuditCategory.PAYMENT,
    action: AuditAction.PAYMENT_REFUNDED,
  },
  // KYC
  {
    method: 'POST',
    pattern: /\/api\/kyc\/init/,
    category: AuditCategory.KYC,
    action: AuditAction.KYC_SUBMITTED,
  },
];

/**
 * Derive the actor from the request.
 * Extend this when JWT auth is added — read req.user.address instead.
 */
function resolveActor(req) {
  // Admin routes use the API key header; treat as "admin"
  if (req.headers['x-admin-api-key']) return 'admin';
  // Stellar address passed as a body or param field
  return req.body?.address || req.params?.address || 'anonymous';
}

/**
 * Extract a resource identifier from the request.
 */
function resolveResourceId(req) {
  return (
    req.params?.id || req.params?.address || req.params?.escrowId || req.body?.escrowId || null
  );
}

const auditMiddleware = (req, res, next) => {
  const match = ROUTE_MAP.find((r) => r.method === req.method && r.pattern.test(req.path));

  if (!match) return next();

  // Capture response status after it's sent
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    originalJson(body);

    if (isSettlementNotificationRequest(req, match)) {
      const context = resolveSettlementContext(req);
      const idempotencyKey = buildSettlementIdempotencyKey(context);
      const metadata = {
        asset: context.asset,
        fee: context.fee,
        tenantId: context.tenantId,
        settlementId: context.settlementId,
        idempotencyKey,
        ...(res.statusCode >= 400 ? { error: body?.error } : {}),
      };

      writeSettlementAuditIdempotent({
        idempotencyKey,
        context,
        payload: {
          category: match.category,
          action: match.action,
          actor: resolveActor(req),
          resourceId: resolveResourceId(req) || context.settlementId,
          metadata,
          statusCode: res.statusCode,
          ipAddress: req.ip,
        },
      }).catch((err) => {
        console.error('[audit] unexpected settlement audit failure', {
          idempotencyKey,
          context,
          error: err?.message,
        });
      });

      return res;
    }

    auditService.log({
      category: match.category,
      action: match.action,
      actor: resolveActor(req),
      resourceId: resolveResourceId(req),
      metadata: res.statusCode >= 400 ? { error: body?.error } : undefined,
      statusCode: res.statusCode,
      ipAddress: req.ip,
    });

    return res;
  };

  next();
};

export default auditMiddleware;

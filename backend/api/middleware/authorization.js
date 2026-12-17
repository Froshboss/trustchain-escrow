import { parsePagination, parseCursorPagination } from '../../lib/pagination.js';

const STELLAR_ADDRESS_RE = /^G[A-Z2-7]{55}$/;

// Upper bound for balance-reconciliation page sizes. Requests above this
// bound are rejected (HTTP 400) rather than silently clamped so callers can
// detect misconfiguration instead of losing rows.
const MAX_LIMIT = 100;

function getReconciliationContext(req) {
  const source = req?.query ?? {};
  return {
    asset: source.asset ?? null,
    fee: source.fee ?? null,
    tenant: source.tenant ?? null,
    settlement: source.settlement ?? null,
  };
}

function parseReconciliationPagination(req, res, next) {
  const context = getReconciliationContext(req);
  const hasCursor = req?.query?.cursor !== undefined && req.query.cursor !== '';

  let parsed;
  try {
    parsed = hasCursor
      ? parseCursorPagination(req.query, { maxLimit: MAX_LIMIT })
      : parsePagination(req.query, { maxLimit: MAX_LIMIT });
  } catch (err) {
    const message = err?.message ?? 'Invalid pagination parameters.';
    console.error('[authorization] invalid reconciliation pagination', {
      ...context,
      message,
    });
    return res.status(400).json({ error: message, context });
  }

  if (!parsed || !Number.isInteger(parsed.limit) || parsed.limit < 1 || parsed.limit > MAX_LIMIT) {
    console.error('[authorization] reconciliation limit out of range', {
      ...context,
      limit: parsed?.limit,
      maxLimit: MAX_LIMIT,
    });
    return res.status(400).json({
      error: `Invalid pagination limit: must be between 1 and ${MAX_LIMIT}.`,
      context,
    });
  }

  if (parsed.page !== undefined && (!Number.isInteger(parsed.page) || parsed.page < 1)) {
    console.error('[authorization] reconciliation page out of range', {
      ...context,
      page: parsed.page,
    });
    return res.status(400).json({
      error: 'Invalid pagination page: must be a positive integer.',
      context,
    });
  }

  // Retry/timeout/reconciliation behavior for in-flight operations:
  // - Pagination parsing is synchronous and side-effect free; it never
  //   mutates the in-flight reconciliation request.
  // - Downstream reconciliation handlers are expected to retry transient
  //   dependency failures with bounded backoff and a per-request timeout;
  //   this middleware does not retry on its own.
  // - If a reconciliation operation is already in flight for the same
  //   asset/fee/tenant/settlement tuple, callers must reconcile against the
  //   latest persisted state rather than replaying stale pages. Invalid
  //   pagination input is rejected before any reconciliation work starts so
  //   no partial state is written.
  req.reconciliationPagination = parsed;
  req.reconciliationContext = context;
  return next();
}
=======

function getAuthenticatedWalletAddress(req) {
  return req.user?.address ?? null;
}

function requireWalletAddress(req, res, next) {
  if (getAuthenticatedWalletAddress(req)) {
    return next();
  }

  return res.status(403).json({
    error: 'Authenticated user is not linked to a wallet address.',
  });
}

function authorizeAddressAccess(getRequestedAddress) {
  return (req, res, next) => {
    const authenticatedAddress = getAuthenticatedWalletAddress(req);
    if (!authenticatedAddress) {
      return res.status(403).json({
        error: 'Authenticated user is not linked to a wallet address.',
      });
    }

    const requestedAddress = getRequestedAddress(req);
    if (!requestedAddress) {
      return res.status(400).json({ error: 'Stellar address is required.' });
    }

    if (!STELLAR_ADDRESS_RE.test(requestedAddress)) {
      return res.status(400).json({ error: 'Invalid Stellar address' });
    }

    if (requestedAddress !== authenticatedAddress) {
      return res.status(403).json({ error: 'Forbidden: cannot access another wallet address.' });
    }

    return next();
  };
}

const authorizeParamAddress = (paramName = 'address') =>
  authorizeAddressAccess((req) => req.params?.[paramName]);

const authorizeBodyAddress = (fieldName = 'address') =>
  authorizeAddressAccess((req) => req.body?.[fieldName]);

export {
  MAX_LIMIT,
  STELLAR_ADDRESS_RE,
  authorizeAddressAccess,
  authorizeBodyAddress,
  authorizeParamAddress,
  getAuthenticatedWalletAddress,
  getReconciliationContext,
  parseReconciliationPagination,
  requireWalletAddress,
};

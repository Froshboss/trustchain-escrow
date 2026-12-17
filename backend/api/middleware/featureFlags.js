import { listFlags, isFeatureEnabled } from '../../services/featureFlags.js';

const MAX_FLAG_PAGE_SIZE = 100;

function requestId(req) {
  return req.id || req.headers['x-request-id'] || null;
}

/**
 * Attaches an `activeFlags` map to `req.user` so controllers can branch
 * without making individual flag lookups.
 *
 * Usage: app.use(attachFeatureFlags) — place after authMiddleware.
 *
 * req.user.activeFlags = { 'new-dashboard': true, 'beta-payments': false, ... }
 */
export async function attachFeatureFlags(req, _res, next) {
  try {
    if (!req.user) return next();
    const page = Number.parseInt(req.query?.page, 10);
    const limit = Number.parseInt(req.query?.limit, 10);
    req.flagQuery = {
      page: Number.isSafeInteger(page) && page > 0 ? page : 1,
      limit: Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, MAX_FLAG_PAGE_SIZE) : 25,
    };
    req.idempotencyKey = req.headers['idempotency-key'] || requestId(req);
    const flags = await listFlags();
    req.user.activeFlags = {};
    await Promise.all(
      flags.map(async (flag) => {
        req.user.activeFlags[flag.key] = await isFeatureEnabled(flag.key, req.user);
      }),
    );
  } catch {
    // Never block the request on a flag evaluation failure
  }
  next();
}

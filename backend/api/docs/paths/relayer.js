/**
 * @openapi
 * /api/relayer/execute:
 *   post:
 *     tags: [Relayer]
 *     summary: Execute a meta-transaction (gasless interaction)
 *     description: |
 *       Submits a meta-transaction to the Stellar network on behalf of the user.
 *       The relayer pays the transaction fee, enabling gasless interactions with the escrow contract.
 *
 *       Tenant isolation: the tenant is resolved from the authenticated request and the caller
 *       is restricted to its own tenant. Cross-tenant or unauthenticated access is rejected
 *       with 401/403 and never executes a meta-transaction.
 *
 *       In-flight semantics: execution is idempotent by `metaTx.nonce` (a replayed nonce returns
 *       the original result instead of submitting a second transaction). Retries are bounded
 *       (max 3 attempts with exponential backoff) and each attempt has a 30s timeout. When the
 *       outcome is uncertain (e.g. timeout or dependency failure after submission), the
 *       operation is reconciled against the ledger before returning, and the response reports
 *       the reconciled status rather than silently dropping the operation.
 *     x-audit-assertions:
 *       - every relayer operation emits an audit record containing actor, tenant, asset, fee, and settlement identifiers together
 *       - audit records are emitted for both successful and failed (401/403/400/500) relayer operations
 *     x-tenant-isolation:
 *       tenantSource: authenticated request context
 *       enforcement: caller restricted to its own tenant
 *       crossTenantResponse: 403
 *       unauthenticatedResponse: 401
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [metaTx]
 *             properties:
 *               metaTx:
 *                 type: object
 *                 description: Signed meta-transaction payload
 *               feeDelegation:
 *                 type: object
 *                 description: Optional fee delegation parameters
 *           examples:
 *             execute:
 *               summary: Execute a meta-transaction
 *               value:
 *                 metaTx:
 *                   nonce: 1
 *                   signature: "abc123..."
 *                   callData: "..."
 *     responses:
 *       200:
 *         description: Meta-transaction executed successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 transactionHash:
 *                   type: string
 *                   example: "abc123def456..."
 *                 ledger:
 *                   type: integer
 *                   example: 1234567
 *                 nonce:
 *                   type: integer
 *                   example: 1
 *                 status:
 *                   type: string
 *                   description: Settlement status of the meta-transaction (reconciled when the outcome was uncertain)
 *                   enum: [submitted, confirmed, reconciled, failed]
 *                   example: "confirmed"
 *                 tenantId:
 *                   type: string
 *                   description: Tenant that owns the operation
 *                 asset:
 *                   type: string
 *                   description: Asset identifier for the settlement
 *                 fee:
 *                   type: string
 *                   description: Fee paid by the relayer, in stroops
 *                 settlementId:
 *                   type: string
 *                   description: Settlement identifier correlated with the audit record
 *       400:
 *         description: Invalid meta-transaction or execution failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 error:
 *                   type: string
 *                 nonce:
 *                   type: integer
 *                 tenantId:
 *                   type: string
 *                 asset:
 *                   type: string
 *                 fee:
 *                   type: string
 *                 settlementId:
 *                   type: string
 *       401:
 *         description: Unauthenticated request (no tenant context resolved)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: Forbidden — caller attempted to act on another tenant's meta-transaction
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/relayer/fee-estimate:
 *   post:
 *     tags: [Relayer]
 *     summary: Estimate the fee for a meta-transaction
 *     description: |
 *       Estimates the fee for a meta-transaction. Requires tenant-scoped authorization: the
 *       tenant is resolved from the request and the caller is restricted to its own tenant.
 *     x-audit-assertions:
 *       - every relayer operation emits an audit record containing actor, tenant, asset, fee, and settlement identifiers together
 *     x-tenant-isolation:
 *       tenantSource: authenticated request context
 *       enforcement: caller restricted to its own tenant
 *       crossTenantResponse: 403
 *       unauthenticatedResponse: 401
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [metaTx]
 *             properties:
 *               metaTx:
 *                 type: object
 *                 description: Meta-transaction payload to estimate fee for
 *     responses:
 *       200:
 *         description: Fee estimate
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 estimatedFee:
 *                   type: string
 *                   description: Estimated fee in stroops
 *                   example: "100"
 *                 feeToken:
 *                   type: string
 *                   example: "XLM"
 *                 unit:
 *                   type: string
 *                   example: "stroops"
 *                 tenantId:
 *                   type: string
 *                   description: Tenant that owns the fee estimate
 *                 asset:
 *                   type: string
 *                   description: Asset identifier the fee applies to
 *                 settlementId:
 *                   type: string
 *                   description: Settlement identifier correlated with the audit record
 *       400:
 *         description: Missing meta-transaction data
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         description: Unauthenticated request (no tenant context resolved)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: Forbidden — caller attempted to estimate fees for another tenant
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/relayer/status:
 *   get:
 *     tags: [Relayer]
 *     summary: Get relayer service status
 *     description: |
 *       Returns relayer service status. Requires tenant-scoped authorization: the tenant is
 *       resolved from the request and the caller is restricted to its own tenant.
 *     x-audit-assertions:
 *       - every relayer operation emits an audit record containing actor, tenant, asset, fee, and settlement identifiers together
 *     x-tenant-isolation:
 *       tenantSource: authenticated request context
 *       enforcement: caller restricted to its own tenant
 *       crossTenantResponse: 403
 *       unauthenticatedResponse: 401
 *     responses:
 *       200:
 *         description: Relayer status
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "active"
 *                 network:
 *                   type: string
 *                   example: "testnet"
 *                 contractId:
 *                   type: string
 *                   example: "CABC...XYZ"
 *                 relayerAddress:
 *                   type: string
 *                   example: "GABC...XYZ"
 *                 tenantId:
 *                   type: string
 *                   description: Tenant resolved for the caller
 *       401:
 *         description: Unauthenticated request (no tenant context resolved)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       403:
 *         description: Forbidden — caller attempted to read another tenant's relayer status
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 */

// Regression check: validates that the relayer OpenAPI path definitions declare
// tenant-scoped authorization (401/403) and audit assertions for every operation.
// Run with: node backend/api/docs/paths/relayer.js --check
if (require.main === module && process.argv.includes('--check')) {
  const fs = require('fs');
  const path = require('path');
  const source = fs.readFileSync(path.join(__dirname, 'relayer.js'), 'utf8');
  const operations = ['/api/relayer/execute', '/api/relayer/fee-estimate', '/api/relayer/status'];
  const failures = [];

  for (const op of operations) {
    const start = source.indexOf(op);
    if (start === -1) {
      failures.push(`${op}: path definition missing`);
      continue;
    }
    const nextPath = source.indexOf('\n * /api/', start + op.length);
    const block = source.slice(start, nextPath === -1 ? source.length : nextPath);

    if (!/x-audit-assertions:/.test(block)) {
      failures.push(`${op}: missing x-audit-assertions`);
    }
    if (!/actor, tenant, asset, fee, and settlement identifiers together/.test(block)) {
      failures.push(`${op}: audit assertion must require actor, tenant, asset, fee, and settlement identifiers together`);
    }
    if (!/x-tenant-isolation:/.test(block)) {
      failures.push(`${op}: missing x-tenant-isolation`);
    }
    if (!/\n \*       401:/.test(block)) {
      failures.push(`${op}: missing 401 response`);
    }
    if (!/\n \*       403:/.test(block)) {
      failures.push(`${op}: missing 403 response`);
    }
  }

  if (failures.length > 0) {
    console.error('Relayer OpenAPI regression check failed:\n' + failures.map((f) => ` - ${f}`).join('\n'));
    process.exit(1);
  }
  console.log('Relayer OpenAPI regression check passed.');
}

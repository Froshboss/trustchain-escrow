/**
 * @openapi
 * /api/disputes:
 *   get:
 *     tags: [Disputes]
 *     summary: List all disputes (paginated)
 *     description: >
 *       Lists disputed escrows. Each dispute entry preserves its asset, fee, tenant,
 *       and settlement identifiers together so callers can reconcile fee state.
 *       Read operations are safe to retry: clients should retry idempotent GETs on
 *       transient failures (5xx / 429) with exponential backoff and a bounded timeout
 *       (default 30s per attempt). If a dispute has an in-flight fee reconciliation,
 *       the response reflects the last committed state; reconciliation is idempotent
 *       and keyed by settlement identifier, so repeated reads never double-count fees.
 *       Dependency failures during reconciliation are surfaced as 5xx errors rather
 *       than silently dropping fee data.
 *     parameters:
 *       - $ref: '#/components/parameters/Page'
 *       - $ref: '#/components/parameters/Limit'
 *     responses:
 *       200:
 *         description: Paginated list of disputed escrows
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/PaginatedResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Escrow'
 *             example:
 *               data:
 *                 - id: 5
 *                   status: "Disputed"
 *                   clientAddress: "GABC...XYZ"
 *                   freelancerAddress: "GXYZ...ABC"
 *                   totalAmount: "3000000000"
 *               page: 1
 *               limit: 20
 *               total: 3
 *               totalPages: 1
 *               hasNextPage: false
 *               hasPreviousPage: false
 *       429:
 *         $ref: '#/components/responses/TooManyRequests'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/disputes/{escrowId}:
 *   get:
 *     tags: [Disputes]
 *     summary: Get dispute details for a specific escrow
 *     description: >
 *       Returns dispute details for an escrow, including asset, fee, tenant, and
 *       settlement identifiers kept together in logs and error responses. The
 *       endpoint is idempotent and safe to retry with exponential backoff and a
 *       bounded per-attempt timeout (default 30s). For an in-flight dispute
 *       operation, fee reconciliation is resolved idempotently against the
 *       settlement identifier: retries return the same reconciled result and never
 *       apply fees twice. If a downstream dependency fails mid-reconciliation, the
 *       request fails with a 5xx error and the pending reconciliation is retained
 *       for retry, ensuring no silent data loss.
 *     parameters:
 *       - name: escrowId
 *         in: path
 *         required: true
 *         description: Escrow ID
 *         schema:
 *           type: integer
 *           example: 5
 *     responses:
 *       200:
 *         description: Dispute details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Escrow'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       429:
 *         $ref: '#/components/responses/TooManyRequests'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *       504:
 *         description: >
 *           Gateway timeout while an in-flight dispute operation or fee
 *           reconciliation exceeded its bounded timeout. The operation is safe to
 *           retry; reconciliation remains idempotent per settlement identifier.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */

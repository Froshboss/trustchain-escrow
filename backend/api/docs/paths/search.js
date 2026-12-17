/**
 * @openapi
 * /api/search:
 *   get:
 *     tags: [Search]
 *     summary: Full-text search over escrows with fuzzy matching, filters, and facets
 *     parameters:
 *       - name: q
 *         in: query
 *         description: Free-text search term
 *         schema:
 *           type: string
 *           example: "design"
 *       - name: status
 *         in: query
 *         description: "Single or comma-separated statuses: Active,Completed,Disputed,Cancelled"
 *         schema:
 *           type: string
 *           example: "Active"
 *       - name: client
 *         in: query
 *         description: Exact client Stellar address
 *         schema:
 *           type: string
 *       - name: freelancer
 *         in: query
 *         description: Exact freelancer Stellar address
 *         schema:
 *           type: string
 *       - name: minAmount
 *         in: query
 *         schema:
 *           type: number
 *           example: 1000000000
 *       - name: maxAmount
 *         in: query
 *         schema:
 *           type: number
 *       - name: dateFrom
 *         in: query
 *         schema:
 *           type: string
 *           format: date
 *       - name: dateTo
 *         in: query
 *         schema:
 *           type: string
 *           format: date
 *       - name: sortBy
 *         in: query
 *         schema:
 *           type: string
 *           enum: [createdAt, totalAmount, status]
 *           default: createdAt
 *       - name: sortOrder
 *         in: query
 *         schema:
 *           type: string
 *           enum: [asc, desc]
 *           default: desc
 *       - $ref: '#/components/parameters/Page'
 *       - $ref: '#/components/parameters/Limit'
 *       - $ref: '#/components/parameters/IdempotencyKey'
 *     responses:
 *       200:
 *         description: >-
 *           Search results with facets. When the optional `Idempotency-Key` header
 *           is supplied, retries with the same key are deduplicated and reconciled
 *           against the original in-flight operation; the response is replayed
 *           rather than recomputed. In-flight operations are bounded by a 10s
 *           timeout with up to 3 retries (exponential backoff, max 2s); unresolved
 *           operations are reconciled asynchronously and logged with the asset,
 *           fee, tenant, and settlement identifiers.
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/PaginatedResponse'
 *                 - type: object
 *                   properties:
 *                     facets:
 *                       type: object
 *                       description: Aggregated facet counts for filtering UI
 *                       properties:
 *                         status:
 *                           type: object
 *                           additionalProperties:
 *                             type: integer
 *             example:
 *               data: []
 *               page: 1
 *               limit: 20
 *               total: 0
 *               totalPages: 0
 *               hasNextPage: false
 *               hasPreviousPage: false
 *               facets:
 *                 status:
 *                   Active: 5
 *                   Completed: 12
 *       429:
 *         $ref: '#/components/responses/TooManyRequests'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/search/suggest:
 *   get:
 *     tags: [Search]
 *     summary: Completion suggestions for a given prefix
 *     parameters:
 *       - name: q
 *         in: query
 *         required: true
 *         description: Prefix to complete
 *         schema:
 *           type: string
 *           example: "des"
 *       - name: size
 *         in: query
 *         description: Max suggestions to return (default 5, max 20)
 *         schema:
 *           type: integer
 *           default: 5
 *           maximum: 20
 *     responses:
 *       200:
 *         description: Suggestions list
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 suggestions:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       text:
 *                         type: string
 *                       score:
 *                         type: number
 *             example:
 *               suggestions:
 *                 - text: "design"
 *                   score: 1.5
 *                 - text: "desktop app"
 *                   score: 1.2
 *       400:
 *         description: Missing query parameter q
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/search/analytics:
 *   get:
 *     tags: [Search]
 *     summary: Search analytics — top queries, zero-result queries, total count (admin only)
 *     security:
 *       - AdminApiKey: []
 *     responses:
 *       200:
 *         description: Search analytics data
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 totalSearches:
 *                   type: integer
 *                 topQueries:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       query:
 *                         type: string
 *                       count:
 *                         type: integer
 *                 zeroResultQueries:
 *                   type: array
 *                   items:
 *                     type: string
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/search/reindex:
 *   post:
 *     tags: [Search]
 *     summary: Rebuild the Elasticsearch index from the database (admin only)
 *     description: >-
 *       Settlement notification path for reindexing. Retries with the same
 *       `Idempotency-Key` are deduplicated and reconciled against the original
 *       in-flight operation instead of starting a duplicate reindex. In-flight
 *       operations are bounded by a 10s timeout with up to 3 retries
 *       (exponential backoff, max 2s); operations still in flight after the
 *       timeout are reconciled asynchronously. All logs and errors include the
 *       asset, fee, tenant, and settlement identifiers so failures can be
 *       traced without silent data loss.
 *     security:
 *       - AdminApiKey: []
 *     parameters:
 *       - $ref: '#/components/parameters/IdempotencyKey'
 *     responses:
 *       200:
 *         description: Reindex started or completed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 indexed:
 *                   type: integer
 *                   description: Number of documents indexed
 *                 reconciled:
 *                   type: boolean
 *                   description: >-
 *                     True when the response was replayed or reconciled from an
 *                     earlier in-flight operation with the same Idempotency-Key.
 *       400:
 *         description: >-
 *           Invalid input (e.g. malformed Idempotency-Key). Error context
 *           includes asset, fee, tenant, and settlement identifiers.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       409:
 *         description: >-
 *           An operation with the same Idempotency-Key is still in flight and
 *           could not be reconciled within the retry/timeout budget. Error
 *           context includes asset, fee, tenant, and settlement identifiers.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       429:
 *         $ref: '#/components/responses/TooManyRequests'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * components:
 *   parameters:
 *     IdempotencyKey:
 *       name: Idempotency-Key
 *       in: header
 *       required: false
 *       description: >-
 *         Client-supplied idempotency key. Retries with the same key are
 *         deduplicated and reconciled against the original in-flight operation
 *         (bounded by a 10s timeout and up to 3 retries with exponential
 *         backoff, max 2s). Logs and errors include asset, fee, tenant, and
 *         settlement identifiers.
 *       schema:
 *         type: string
 *         maxLength: 128
 *         example: "settlement-7f3c9a2e-1"
 */

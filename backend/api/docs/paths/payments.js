/**
 * @openapi
 * /api/payments/checkout:
 *   post:
 *     tags: [Payments]
 *     summary: Create a Stripe Checkout session
 *     description: |
 *       Initiates a fiat on-ramp via Stripe. Requires the user to have an Approved KYC status.
 *
 *       **Tenant isolation:** The caller must be authenticated and authorized for the tenant that owns
 *       the target `escrowId` (when supplied). Cross-tenant access is rejected with `403` and never
 *       leaks the existence of another tenant's escrow.
 *
 *       **Audit:** Emits `payment.checkout.created` / `payment.checkout.rejected` audit events
 *       containing `tenantId`, `escrowId`, `settlementId`, `asset`, `fee`, `address`, and `amountUsd`
 *       together so asset, fee, tenant, and settlement context can be correlated.
 *
 *       **Retry / timeout / reconciliation:** Stripe session creation is attempted with a bounded
 *       timeout (10s) and up to 2 retries on transient dependency failures (5xx / network). If the
 *       dependency remains unavailable, the request fails with `503` and no payment record is
 *       persisted (no silent data loss). In-flight sessions are reconciled against Stripe by
 *       `sessionId`; duplicate checkout requests for the same `escrowId` return the existing
 *       in-flight session rather than creating a second one.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [address, amountUsd]
 *             properties:
 *               address:
 *                 type: string
 *                 description: Stellar public key of the payer
 *                 example: "GABC...XYZ"
 *               amountUsd:
 *                 type: number
 *                 description: Amount in USD
 *                 example: 100
 *               escrowId:
 *                 type: string
 *                 description: Optional escrow ID to associate the payment with
 *                 example: "42"
 *           examples:
 *             basic:
 *               summary: Fund an escrow
 *               value:
 *                 address: "GABC...XYZ"
 *                 amountUsd: 100
 *                 escrowId: "42"
 *     responses:
 *       200:
 *         description: Stripe Checkout session created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 sessionId:
 *                   type: string
 *                   example: "cs_test_abc123..."
 *                 url:
 *                   type: string
 *                   format: uri
 *                   example: "https://checkout.stripe.com/pay/cs_test_abc123..."
 *       400:
 *         description: Missing fields or KYC not approved
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             examples:
 *               kycRequired:
 *                 value: { error: "KYC verification required before making payments" }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Caller is not authorized for the tenant that owns the escrow
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             examples:
 *               tenantForbidden:
 *                 value: { error: "Tenant access denied for payment operation" }
 *       429:
 *         $ref: '#/components/responses/TooManyRequests'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *       503:
 *         description: Payment provider unavailable after retries; no payment record was created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             examples:
 *               providerUnavailable:
 *                 value: { error: "Payment provider unavailable; retry with the same idempotency key" }
 *
 * /api/payments/status/{sessionId}:
 *   get:
 *     tags: [Payments]
 *     summary: Get payment record by Stripe session ID
 *     parameters:
 *       - name: sessionId
 *         in: path
 *         required: true
 *         description: Stripe Checkout session ID
 *         schema:
 *           type: string
 *           example: "cs_test_abc123..."
 *     responses:
 *       200:
 *         description: Payment record
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                 sessionId:
 *                   type: string
 *                 address:
 *                   type: string
 *                 amountUsd:
 *                   type: number
 *                 status:
 *                   type: string
 *                   enum: [pending, completed, failed, refunded]
 *                 createdAt:
 *                   type: string
 *                   format: date-time
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/payments/{address}:
 *   get:
 *     tags: [Payments]
 *     summary: List all payments for a Stellar address
 *     description: |
 *       Lists payments for a Stellar address, scoped to the authenticated caller's tenant.
 *
 *       **Tenant isolation:** Only payments belonging to the caller's tenant are returned. Requests
 *       for an address owned by another tenant return `403` (never an empty list that would mask
 *       cross-tenant probing).
 *
 *       **Audit:** Emits `payment.list.read` audit events with `tenantId`, `address`, and the
 *       `asset` / `fee` / `settlementId` context of returned records.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/StellarAddress'
 *     responses:
 *       200:
 *         description: List of payments
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   id:
 *                     type: string
 *                   amountUsd:
 *                     type: number
 *                   status:
 *                     type: string
 *                   createdAt:
 *                     type: string
 *                     format: date-time
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Address belongs to a different tenant
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/payments/{paymentId}/refund:
 *   post:
 *     tags: [Payments]
 *     summary: Issue a full refund for a completed payment
 *     description: |
 *       Issues a full refund for a completed payment. Refunds are tenant-scoped and idempotent per
 *       `paymentId`.
 *
 *       **Tenant isolation:** The caller must be authorized for the tenant that owns the payment.
 *       Cross-tenant refund attempts return `403` and are audited.
 *
 *       **Audit:** Emits `payment.refund.requested` / `payment.refund.completed` /
 *       `payment.refund.failed` audit events containing `tenantId`, `paymentId`, `settlementId`,
 *       `asset`, `fee`, and `refundId` together.
 *
 *       **Retry / timeout / reconciliation:** Refund submission uses a bounded timeout (15s) with up
 *       to 2 retries on transient provider failures. If the provider outcome is unknown, the payment
 *       is marked `refund_pending` and reconciled against the provider before any retry is issued,
 *       preventing duplicate refunds. Persistent dependency failure returns `503` without mutating
 *       the payment record.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: paymentId
 *         in: path
 *         required: true
 *         description: Internal payment record ID
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Refund issued
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 refundId:
 *                   type: string
 *       400:
 *         description: Payment not eligible for refund
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Payment belongs to a different tenant
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *       503:
 *         description: Refund provider unavailable; payment state left unchanged or refund_pending
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *
 * /api/payments/webhook:
 *   post:
 *     tags: [Payments]
 *     summary: Stripe webhook receiver
 *     description: |
 *       Receives Stripe webhook events to update payment status. The request body must be the raw
 *       payload for signature verification. This endpoint is called by Stripe, not by API consumers.
 *
 *       **Tenant isolation:** Webhook events are resolved to a tenant via the payment record's
 *       `tenantId`; events that cannot be mapped to a known tenant are rejected with `400` and never
 *       applied to another tenant's records.
 *
 *       **Audit:** Emits `payment.webhook.received` / `payment.webhook.processed` /
 *       `payment.webhook.rejected` audit events containing `tenantId`, `sessionId`, `settlementId`,
 *       `asset`, `fee`, and event `id` together.
 *
 *       **Retry / timeout / reconciliation:** Processing is idempotent per Stripe event `id`.
 *       Stripe retries failed deliveries with exponential backoff (up to 3 days); the handler
 *       acknowledges (`200`) only after the payment state transition is durably persisted, and
 *       returns `500` on transient persistence failures so Stripe retries. In-flight payments whose
 *       webhook is delayed are reconciled by polling Stripe session status on a scheduled job; the
 *       reconciliation job uses the same idempotency key as the webhook to avoid double settlement.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Stripe event object
 *     responses:
 *       200:
 *         description: Webhook processed
 *       400:
 *         description: Invalid signature or payload
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         description: Transient persistence failure; Stripe will retry delivery
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */

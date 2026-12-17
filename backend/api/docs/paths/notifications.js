/**
 * @openapi
 * /api/notifications/events:
 *   post:
 *     tags: [Notifications]
 *     summary: Dispatch an email notification event
 *     description: |
 *       Enqueues an email notification for the given event type.
 *       Supported event types:
 *       - `escrow.status_changed` — notifies parties when escrow status changes
 *       - `milestone.completed` — notifies client when a milestone is submitted
 *       - `dispute.raised` — notifies all parties when a dispute is opened
 *     x-dependency-timeout:
 *       description: |
 *         Dependency timeout contract for in-flight notification dispatch.
 *         When the downstream notification dependency (email provider / queue)
 *         does not respond within the timeout budget, the request fails with the
 *         existing 500 InternalError convention. The enqueued event is never
 *         silently dropped: it is retained and reconciled by the queue worker.
 *       timeoutMs: 5000
 *       retry:
 *         maxAttempts: 3
 *         backoff: exponential
 *         initialDelayMs: 200
 *         maxDelayMs: 2000
 *       reconciliation:
 *         strategy: idempotent-replay
 *         description: |
 *           In-flight dispatches that time out are marked for reconciliation and
 *           replayed idempotently using the event's settlement identifiers, so
 *           asset, fee, tenant, and settlement context stay together.
 *         intervalMs: 30000
 *       metrics:
 *         - name: notification_dependency_timeout_total
 *           type: counter
 *           description: Total number of notification dependency timeouts.
 *           labels: [asset, fee, tenant, settlement]
 *         - name: notification_dependency_duration_ms
 *           type: histogram
 *           description: Duration of notification dependency calls in milliseconds.
 *           labels: [asset, fee, tenant, settlement]
 *       failureResponse:
 *         status: 500
 *         schema:
 *           $ref: '#/components/responses/InternalError'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [eventType, data]
 *             properties:
 *               eventType:
 *                 type: string
 *                 enum: [escrow.status_changed, milestone.completed, dispute.raised]
 *                 example: "milestone.completed"
 *               data:
 *                 type: object
 *                 required: [recipients]
 *                 properties:
 *                   recipients:
 *                     type: array
 *                     items:
 *                       type: string
 *                       format: email
 *                     example: ["user@example.com"]
 *                   escrowId:
 *                     type: string
 *                     example: "42"
 *                   asset:
 *                     type: string
 *                     description: Asset identifier kept with fee, tenant, and settlement context.
 *                     example: "USDC"
 *                   fee:
 *                     type: string
 *                     description: Fee identifier kept with asset, tenant, and settlement context.
 *                     example: "fee-001"
 *                   tenant:
 *                     type: string
 *                     description: Tenant identifier kept with asset, fee, and settlement context.
 *                     example: "tenant-001"
 *                   settlement:
 *                     type: string
 *                     description: Settlement identifier kept with asset, fee, and tenant context.
 *                     example: "settlement-001"
 *                   dashboardUrl:
 *                     type: string
 *                     format: uri
 *           examples:
 *             milestoneCompleted:
 *               summary: Milestone completed notification
 *               value:
 *                 eventType: "milestone.completed"
 *                 data:
 *                   recipients: ["client@example.com"]
 *                   escrowId: "42"
 *                   asset: "USDC"
 *                   fee: "fee-001"
 *                   tenant: "tenant-001"
 *                   settlement: "settlement-001"
 *                   milestoneTitle: "Initial Designs"
 *     responses:
 *       202:
 *         description: Notification enqueued
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       400:
 *         description: Missing required fields or unsupported event type
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         description: |
 *           Internal error, including dependency timeouts. Timeout and dependency
 *           failures use the existing InternalError convention and never silently
 *           drop the enqueued event; the event is retained for reconciliation.
 *           Metrics emitted: `notification_dependency_timeout_total` and
 *           `notification_dependency_duration_ms`, labelled with asset, fee,
 *           tenant, and settlement identifiers.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *
 * /api/notifications/unsubscribe:
 *   get:
 *     tags: [Notifications]
 *     summary: Unsubscribe from email notifications (link-based)
 *     description: Used by the unsubscribe link in emails. Returns an HTML confirmation page.
 *     parameters:
 *       - name: email
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *           format: email
 *       - name: token
 *         in: query
 *         required: true
 *         description: Unsubscribe token from the email link
 *         schema:
 *           type: string
 *       - name: reason
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Unsubscribed — HTML confirmation page
 *         content:
 *           text/html:
 *             schema:
 *               type: string
 *       400:
 *         description: Missing email or token
 *         content:
 *           text/html:
 *             schema:
 *               type: string
 *   post:
 *     tags: [Notifications]
 *     summary: Unsubscribe from email notifications (API)
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, token]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               token:
 *                 type: string
 *               reason:
 *                 type: string
 *     responses:
 *       200:
 *         description: Unsubscribed successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 email:
 *                   type: string
 *                 unsubscribedAt:
 *                   type: string
 *                   format: date-time
 *       400:
 *         description: Missing email or token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/notifications/subscribe:
 *   post:
 *     tags: [Notifications]
 *     summary: Re-subscribe to email notifications
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: "user@example.com"
 *     responses:
 *       200:
 *         description: Re-subscribed successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 email:
 *                   type: string
 *                 unsubscribedAt:
 *                   type: string
 *                   nullable: true
 *       400:
 *         description: Missing email
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * /api/notifications/queue:
 *   get:
 *     tags: [Notifications]
 *     summary: Get a snapshot of the email queue
 *     responses:
 *       200:
 *         description: Queue snapshot
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 pending:
 *                   type: integer
 *                 processing:
 *                   type: integer
 *                 failed:
 *                   type: integer
 *       500:
 *         $ref: '#/components/responses/InternalError'
 *
 * Regression check (see backend/api/tests/notifications.openapi.test.js):
 *   - generated spec for POST /api/notifications/events contains
 *     `x-dependency-timeout` with timeoutMs, retry, reconciliation, and metrics
 *   - metric names `notification_dependency_timeout_total` and
 *     `notification_dependency_duration_ms` are documented
 *   - label set is exactly [asset, fee, tenant, settlement]
 *   - request schema exposes asset, fee, tenant, and settlement identifiers
 *   - 500 response documents dependency timeout without silent data loss
 */

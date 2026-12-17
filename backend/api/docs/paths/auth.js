/**
 * @openapi
 * /api/auth/register:
 *   post:
 *     tags: [Auth]
 *     summary: Register a new user
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: user@example.com
 *               password:
 *                 type: string
 *                 format: password
 *                 minLength: 8
 *                 example: "S3cur3P@ss!"
 *               asset:
 *                 type: string
 *                 description: Optional TrustFi asset identifier (e.g. XLM, USDC) carried through logs and errors for multi-asset flows.
 *                 pattern: '^[A-Za-z0-9:_-]{1,32}$'
 *                 example: "USDC"
 *               fee:
 *                 type: string
 *                 description: Optional fee identifier or amount context preserved alongside the asset.
 *                 example: "0.00001"
 *               tenant:
 *                 type: string
 *                 description: Optional tenant identifier scoping the registration.
 *                 example: "tenant-123"
 *               settlement:
 *                 type: string
 *                 description: Optional settlement identifier used for reconciliation of in-flight operations.
 *                 example: "settlement-456"
 *           examples:
 *             basic:
 *               summary: Minimal registration
 *               value: { email: "user@example.com", password: "S3cur3P@ss!" }
 *             trustfi:
 *               summary: Registration with TrustFi context
 *               value: { email: "user@example.com", password: "S3cur3P@ss!", asset: "USDC", fee: "0.00001", tenant: "tenant-123", settlement: "settlement-456" }
 *     responses:
 *       201:
 *         description: User created — returns JWT tokens
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Tokens'
 *       400:
 *         description: >-
 *           Validation error or user already exists. The error envelope echoes the
 *           asset, fee, tenant, and settlement identifiers together so failures can be
 *           correlated without silent data loss.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             examples:
 *               alreadyExists:
 *                 value: { error: "User already exists", asset: "USDC", fee: "0.00001", tenant: "tenant-123", settlement: "settlement-456" }
 *               missingFields:
 *                 value: { error: "Email and password are required", asset: "USDC", fee: "0.00001", tenant: "tenant-123", settlement: "settlement-456" }
 *               invalidAsset:
 *                 value: { error: "Invalid asset identifier", asset: "USDC!", fee: "0.00001", tenant: "tenant-123", settlement: "settlement-456" }
 *       429:
 *         $ref: '#/components/responses/TooManyRequests'
 *       500:
 *         description: >-
 *           Internal error. Dependency failures are surfaced with the asset, fee, tenant,
 *           and settlement identifiers intact; in-flight operations are reconciled using
 *           the settlement identifier rather than silently dropped.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               error: "Dependency unavailable"
 *               asset: "USDC"
 *               fee: "0.00001"
 *               tenant: "tenant-123"
 *               settlement: "settlement-456"
 *     x-trustfi-operations:
 *       idempotency: >-
 *         Clients may retry registration with the same settlement identifier; duplicate
 *         in-flight requests are deduplicated rather than creating duplicate users.
 *       retry: >-
 *         Retry on 429/500 with exponential backoff (max 3 attempts). Retries reuse the
 *         same settlement identifier so reconciliation can match the original attempt.
 *       timeout: >-
 *         Requests time out after 10s; a timed-out request is treated as in-flight and
 *         reconciled by settlement identifier before any retry is issued.
 *       reconciliation: >-
 *         In-flight operations are reconciled by settlement identifier; unresolved
 *         operations are surfaced as errors carrying asset, fee, tenant, and settlement
 *         identifiers, never silently discarded.
 *       dependencyFailure: >-
 *         Downstream dependency failures return 500 with the full identifier context and
 *         are logged together (asset, fee, tenant, settlement) for traceability.
 *
 * /api/auth/login:
 *   post:
 *     tags: [Auth]
 *     summary: Authenticate and obtain JWT tokens
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: user@example.com
 *               password:
 *                 type: string
 *                 format: password
 *                 example: "S3cur3P@ss!"
 *               asset:
 *                 type: string
 *                 description: Optional TrustFi asset identifier carried through logs and errors.
 *                 pattern: '^[A-Za-z0-9:_-]{1,32}$'
 *                 example: "USDC"
 *               fee:
 *                 type: string
 *                 description: Optional fee identifier or amount context preserved alongside the asset.
 *                 example: "0.00001"
 *               tenant:
 *                 type: string
 *                 description: Optional tenant identifier scoping the login.
 *                 example: "tenant-123"
 *               settlement:
 *                 type: string
 *                 description: Optional settlement identifier used for reconciliation of in-flight operations.
 *                 example: "settlement-456"
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Tokens'
 *       400:
 *         description: >-
 *           Missing credentials or invalid TrustFi identifiers. The error envelope echoes
 *           asset, fee, tenant, and settlement identifiers together.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               error: "Email and password are required"
 *               asset: "USDC"
 *               fee: "0.00001"
 *               tenant: "tenant-123"
 *               settlement: "settlement-456"
 *       401:
 *         description: >-
 *           Invalid credentials. The error envelope echoes asset, fee, tenant, and
 *           settlement identifiers together.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               error: "Invalid credentials"
 *               asset: "USDC"
 *               fee: "0.00001"
 *               tenant: "tenant-123"
 *               settlement: "settlement-456"
 *       429:
 *         $ref: '#/components/responses/TooManyRequests'
 *       500:
 *         description: >-
 *           Internal error. Dependency failures are surfaced with asset, fee, tenant, and
 *           settlement identifiers intact; in-flight operations are reconciled by
 *           settlement identifier rather than silently dropped.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               error: "Dependency unavailable"
 *               asset: "USDC"
 *               fee: "0.00001"
 *               tenant: "tenant-123"
 *               settlement: "settlement-456"
 *     x-trustfi-operations:
 *       idempotency: >-
 *         Retries with the same settlement identifier are deduplicated; the same token
 *         response is returned for an already-completed login attempt.
 *       retry: >-
 *         Retry on 429/500 with exponential backoff (max 3 attempts), reusing the same
 *         settlement identifier for reconciliation.
 *       timeout: >-
 *         Requests time out after 10s; timed-out attempts are reconciled by settlement
 *         identifier before retrying.
 *       reconciliation: >-
 *         In-flight operations are reconciled by settlement identifier; unresolved
 *         operations surface as errors carrying asset, fee, tenant, and settlement
 *         identifiers, never silently discarded.
 *       dependencyFailure: >-
 *         Downstream dependency failures return 500 with the full identifier context and
 *         are logged together (asset, fee, tenant, settlement) for traceability.
 *
 * /api/auth/refresh:
 *   post:
 *     tags: [Auth]
 *     summary: Refresh access token using a valid refresh token
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken:
 *                 type: string
 *                 example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
 *               asset:
 *                 type: string
 *                 description: Optional TrustFi asset identifier carried through logs and errors.
 *                 pattern: '^[A-Za-z0-9:_-]{1,32}$'
 *                 example: "USDC"
 *               fee:
 *                 type: string
 *                 description: Optional fee identifier or amount context preserved alongside the asset.
 *                 example: "0.00001"
 *               tenant:
 *                 type: string
 *                 description: Optional tenant identifier scoping the refresh.
 *                 example: "tenant-123"
 *               settlement:
 *                 type: string
 *                 description: Optional settlement identifier used for reconciliation of in-flight operations.
 *                 example: "settlement-456"
 *     responses:
 *       200:
 *         description: New access token issued
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 accessToken:
 *                   type: string
 *       401:
 *         description: >-
 *           Refresh token missing, expired, or invalid. The error envelope echoes asset,
 *           fee, tenant, and settlement identifiers together.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               error: "Invalid refresh token"
 *               asset: "USDC"
 *               fee: "0.00001"
 *               tenant: "tenant-123"
 *               settlement: "settlement-456"
 *       500:
 *         description: >-
 *           Internal error. Dependency failures are surfaced with asset, fee, tenant, and
 *           settlement identifiers intact; in-flight refreshes are reconciled by
 *           settlement identifier rather than silently dropped.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               error: "Dependency unavailable"
 *               asset: "USDC"
 *               fee: "0.00001"
 *               tenant: "tenant-123"
 *               settlement: "settlement-456"
 *     x-trustfi-operations:
 *       idempotency: >-
 *         Retries with the same settlement identifier are deduplicated; a single rotated
 *         token pair is issued per settlement identifier.
 *       retry: >-
 *         Retry on 429/500 with exponential backoff (max 3 attempts), reusing the same
 *         settlement identifier for reconciliation.
 *       timeout: >-
 *         Requests time out after 10s; timed-out refreshes are reconciled by settlement
 *         identifier before retrying.
 *       reconciliation: >-
 *         In-flight refreshes are reconciled by settlement identifier; unresolved
 *         operations surface as errors carrying asset, fee, tenant, and settlement
 *         identifiers, never silently discarded.
 *       dependencyFailure: >-
 *         Downstream dependency failures return 500 with the full identifier context and
 *         are logged together (asset, fee, tenant, settlement) for traceability.
 *
 * /api/auth/logout:
 *   post:
 *     tags: [Auth]
 *     summary: Invalidate the current refresh token
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken:
 *                 type: string
 *               asset:
 *                 type: string
 *                 description: Optional TrustFi asset identifier carried through logs and errors.
 *                 pattern: '^[A-Za-z0-9:_-]{1,32}$'
 *                 example: "USDC"
 *               fee:
 *                 type: string
 *                 description: Optional fee identifier or amount context preserved alongside the asset.
 *                 example: "0.00001"
 *               tenant:
 *                 type: string
 *                 description: Optional tenant identifier scoping the logout.
 *                 example: "tenant-123"
 *               settlement:
 *                 type: string
 *                 description: Optional settlement identifier used for reconciliation of in-flight operations.
 *                 example: "settlement-456"
 *     responses:
 *       200:
 *         description: Logged out successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: "Logged out successfully"
 *       400:
 *         description: >-
 *           Refresh token required or invalid TrustFi identifiers. The error envelope
 *           echoes asset, fee, tenant, and settlement identifiers together.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               error: "Refresh token required"
 *               asset: "USDC"
 *               fee: "0.00001"
 *               tenant: "tenant-123"
 *               settlement: "settlement-456"
 *       500:
 *         description: >-
 *           Internal error. Dependency failures are surfaced with asset, fee, tenant, and
 *           settlement identifiers intact; in-flight logouts are reconciled by settlement
 *           identifier rather than silently dropped.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *             example:
 *               error: "Dependency unavailable"
 *               asset: "USDC"
 *               fee: "0.00001"
 *               tenant: "tenant-123"
 *               settlement: "settlement-456"
 *     x-trustfi-operations:
 *       idempotency: >-
 *         Retries with the same settlement identifier are deduplicated; repeated logouts
 *         for the same settlement identifier return success without side effects.
 *       retry: >-
 *         Retry on 429/500 with exponential backoff (max 3 attempts), reusing the same
 *         settlement identifier for reconciliation.
 *       timeout: >-
 *         Requests time out after 10s; timed-out logouts are reconciled by settlement
 *         identifier before retrying.
 *       reconciliation: >-
 *         In-flight logouts are reconciled by settlement identifier; unresolved operations
 *         surface as errors carrying asset, fee, tenant, and settlement identifiers, never
 *         silently discarded.
 *       dependencyFailure: >-
 *         Downstream dependency failures return 500 with the full identifier context and
 *         are logged together (asset, fee, tenant, settlement) for traceability.
 */

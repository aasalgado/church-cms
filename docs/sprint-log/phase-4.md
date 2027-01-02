# Phase 4

---

## Sprint 4.1 — Backend Architecture

---

## Sprint 4.2 — Contracts & Runtime Schemas

### Status

Completed

### Goal

Introduce runtime validation and a single source-of-truth for CMS content shapes so the backend migration can rely on validated, versioned payloads.

### Completed

- Added Zod as the runtime schema library (code under `lib/schemas/`).
- Implemented Zod-first schemas for each editable section (hero, event-banner, studio-introduction, class-schedule, dance-styles, instructor, location-contact, navbar, footer).
- Exported TypeScript types inferred with `z.infer` and preserved existing type names via re-exports in `content/home-content.ts` and `content/site-content.ts` for compatibility with existing consumers.
- Added shared schema primitives (`NonEmptyString`, `Href`, `ImageSchema`, `CtaSchema`, `LinkSchema`, `Timestamp`) to enforce consistent validation rules across sections.
- Created `SectionSchemas` mapping that associates `sectionId` keys to their Zod schema for programmatic lookup.
- Added `CmsContentMetadataSchema` with approved v1 metadata fields: `sectionId`, `version`, `lastEditedAt`, `lastEditedBy`, `publishedAt`, `publishedBy` (timestamps applied as optional at the field level).
- Ensured no API/Lambda/DynamoDB/AWS wiring or publish workflows were implemented in this sprint.
- Did not introduce a test framework in this sprint.
- Verified local build and type-check: `npm run build` and `npx tsc --noEmit` pass in your environment.

### Notes & Follow-ups

- The Zod schemas are the authoritative source for content shapes going forward. Any future API or Lambda should validate payloads against these schemas before persisting to DynamoDB.
- Small schema consistency items may be addressed in follow-up patches (for example aligning all link `href` fields to use the shared `Href` schema). Those changes are minor and were intentionally limited during this sprint.

### Goal

Perform a backend architecture review and approve a v1 AWS-backed CMS architecture suitable for a small dance studio. Deliverables included an architecture document, sprint-log reorganization, and selection of DynamoDB storage approach.

### Completed

- Current architecture review (TypeScript content models, React state, static content imports, admin editor behavior)
- Backend readiness analysis for DynamoDB, Lambda, API Gateway, S3, Cognito, CloudWatch, and IAM
- AWS service responsibility decisions and v1 responsibilities for each service
- DynamoDB content-storage evaluation and selection of APPROVED v1 decision: one DynamoDB item per editable CMS section (one CmsContent table)
- Decision: no manifest in v1; React controls homepage composition and order
- Draft vs published content planning (draft attribute + published attribute per section, publish transaction model)
- API surface planning (read endpoints public, write/preview endpoints protected by Cognito)
- S3 image upload strategy (presigned URLs for direct uploads) and image key storage guidance
- Cognito integration planning for admin authentication and API protection
- CloudWatch logging and monitoring guidance; IAM least-privilege guidance
- Phase 4 implementation roadmap (Sprint 4.2 → Sprint 4.9)
- Created `docs/architecture.md` documenting the approved architecture
- Reorganized sprint logs into `docs/sprint-log/phase-*.md`

### Decisions & Notes

- APPROVED v1 storage decision: One `CmsContent` DynamoDB table with one item per editable CMS section (Option B). No manifest will be used in v1; a manifest may be introduced later if dynamic page composition is required.
- ADRs created in `docs/architecture.md` (ADR-001 through ADR-003) documenting these approved decisions.

---

## Sprint 4.3 — ContentService Abstraction & API Adapter foundation

### Status

Completed

### Goal

Introduce a minimal async `ContentService` boundary so the rest of the application can load CMS content without coupling to the local file-based implementation. Prepare the codebase for a future API-backed adapter without changing UI components or editor behavior.

### Completed

- Added `lib/content-service.ts` implementing a typed async `ContentService` interface with two read operations: `getPublished<K extends SectionId>(sectionId: K)` and `getAllPublished()`.
- Implemented `ContentMap` and `ContentFor<K>` typing so each `sectionId` maps to its corresponding inferred content type (e.g., `getPublished('hero')` returns `HeroContent`).
- Added `LOCAL_CONTENT` as the temporary local source of truth behind the `ContentService`; the implementation returns existing objects from `content/home-content.ts` and `content/site-content.ts`.
- Updated `app/page.tsx` (server component) to asynchronously load published content via `contentService.getAllPublished()` and pass the same typed props to presentational components.
- Updated admin area architecture: replaced the prior client entry with a small server-side wrapper `app/admin/page.tsx` that loads initial content through `contentService.getPublished(...)` and renders a new client component `app/admin/page.client.tsx` which contains the unchanged interactive editor UI seeded by typed props.
- Ensured presentational components remain prop-driven and the admin editors continue to use local `useState` for drafts and live preview; no editor internals changed.
- Did not implement any API adapter, persistence, publish, authentication, or AWS integration in this sprint — the `ContentService` is intentionally local-backed for now.
- No runtime Zod validation was added in this sprint; runtime validation will be introduced when external/API content is consumed.
- Verified `npx tsc --noEmit` and `npm run build` passed locally; manual smoke testing of public site and `/admin` route was performed before commit.

### Notes & Boundaries

- The `ContentService` provides a single place to swap a local implementation for an API adapter in a future sprint; that swap should be contained to `lib/content-service` (or a new adapter module) and not require changes to UI components.
- Follow-up work (Sprint 4.4+) will add a read-only API adapter and integrate network validation and caching strategies; nothing of that nature was added here.

---

## Sprint 4.4 — Read-Only AWS CMS Backend

### Status

Completed

### Goal

Ship the read-only AWS-backed CMS backend for published content. The backend should provide a stable public API for reading CMS sections, validate response payloads, and enough operational confidence to support the next frontend integration sprint.

### Completed

- Created the `CmsContent` DynamoDB table and seeded it with 9 CMS sections.
- Deployed the Node.js 24 Lambda `content-read-function` using AWS SAM and CloudFormation.
- Configured the API Gateway REST API (`cms-content-api`, `dev` stage) with Lambda invoke permissions for the public content routes.
- Implemented read logic for published content using DynamoDB `GetItem` and `BatchGetItem` calls.
- Used AWS SDK `unmarshall()` to convert DynamoDB `AttributeValue` objects into JavaScript objects before response shaping.
- Added Zod validation for published content responses before returning them to the caller.
- Verified the deployed APIs:
  - `GET /content` returned HTTP 200 with all 9 sections.
  - `GET /content/hero` returned HTTP 200 with the published hero content and metadata.
- Confirmed the deployment completed successfully in the `cms-backend-dev` stack in `us-west-1`.

### Scope still pending

The following items are explicitly not part of Sprint 4.4 and remain planned for future work:

- Next.js frontend integration to consume the read-only API and render published CMS content
- Admin editing workflow and draft persistence
- Draft save and publish operations
- Cognito authentication for admin endpoints
- Publishing/versioning and media upload flows

### Next Sprint

The next planned sprint in the existing roadmap is Sprint 4.5: **Cognito & Admin Authentication**.

This follows the current Phase 4 plan and continues the sequence from read-only backend delivery into protected admin functionality, persisting drafts, and the eventual publishing workflow.

---

## Sprint 4.5, Milestone 1 — Cognito User Pool & Auth

### Status

Completed

### Goal

Establish the Cognito User Pool and initial authentication flow for CMS administrators. This milestone sets up the foundation for secure admin access and prepares for session management integration.

### Completed

- Created the `CmsAdminUserPool` Cognito User Pool with the following settings:
  - Email-based sign-up and sign-in.
  - Auto-verified email addresses.
  - Public app client (`GenerateSecret: false`) configured for the OAuth 2.0 Authorization Code flow with PKCE.
  - `AllowAdminCreateUserOnly: true` — self-registration is disabled.
  - `EnableTokenRevocation: true` and `PreventUserExistenceErrors: ENABLED`.
  - Allowed OAuth scopes: `openid`, `email`, `profile`.
  - `ExplicitAuthFlows` limited to `ALLOW_REFRESH_TOKEN_AUTH`; no `ADMIN_NO_SRP_AUTH` or similar server-side flows.
  - No resource server or custom scopes defined.
- Configured a custom hosted-login domain for the Cognito User Pool.
- Created the `cms-admin` Cognito User Pool Group for administrator authorization.
- Set up a test administrator user assigned to the `cms-admin` group.
- No Cognito API Gateway authorizer was added in this milestone. The existing public read endpoints remain unauthenticated. Protected write endpoint authorization will be evaluated before the first protected write endpoint is implemented.

### Next Steps

The next milestone will implement DynamoDB-backed administrator sessions as the server-side foundation before adding Cognito login routes and browser cookies.

---

## Sprint 4.5, Milestone 2 — DynamoDB-Backed Administrator Sessions

### Status

Completed

### Goal

Implement the server-managed session foundation for CMS administrators without adding Cognito login routes, browser cookies, protected routes, or protected write endpoints.

### DynamoDB session storage

- Added the `CmsSessions` DynamoDB table through SAM with pay-per-request billing.
- Used `sessionHash` as the String partition key.
- Generated 32-byte cryptographically random opaque session IDs with `crypto.randomBytes(32)`.
- Stored only the SHA-256 hex digest of each raw session ID; raw IDs are not written to DynamoDB or logs.
- Enforced an absolute 24-hour session lifetime through `sessionExpiresAt` in epoch milliseconds.
- Stored DynamoDB TTL in the `ttl` attribute as epoch seconds, with cleanup scheduled seven days after `sessionExpiresAt`.
- Enforced expiration in application code independently of DynamoDB TTL, because TTL deletion is eventual.

### Server-side session utilities

- Added `lib/auth/session-core.ts` for cryptographic ID generation, SHA-256 hashing, lifetime constants, and expiration checks.
- Added `lib/auth/sessions.ts` as a server-only module for DynamoDB-backed session operations.
- Implemented `createSession()` with a conditional `PutCommand` that prevents overwriting an existing `sessionHash`.
- Implemented `getSession()` with a strongly consistent `GetCommand` and application-level expired-session rejection.
- Implemented `deleteSession()` with `DeleteCommand`.
- Used AWS SDK v3 `DynamoDBDocumentClient` and the AWS SDK default credential provider chain.
- Created no browser cookie or client-accessible session-token interface in this milestone.

### Local least-privilege IAM

- Created a manually managed `CmsSessionsLocalDevRole` outside SAM.
- Configured the role trust relationship to permit assumption through the existing administrator IAM user relationship.
- Attached restricted inline permissions for `dynamodb:PutItem`, `dynamodb:GetItem`, and `dynamodb:DeleteItem` only on the `CmsSessions` table ARN.
- Configured the local `cms-dev` AWS CLI profile to assume the role through the existing default source profile.
- Verified successful STS role assumption and temporary credential issuance.
- Temporary credentials renew automatically through STS and AWS SDK credential-provider behavior.
- Verified authorized `GetItem` access.
- Verified that `ListTables` is denied with `AccessDeniedException`, demonstrating the role's reduced DynamoDB surface.

This separation keeps infrastructure administration credentials separate from application runtime permissions and limits the local role's blast radius. Permanent source-profile credentials remain an identified migration risk; future administrator credential management should move toward IAM Identity Center or another temporary-credential workflow. A future ECS task role can provide the equivalent `CmsSessions` permissions through temporary runtime credentials without permanent access keys.

### Testing and dependency management

- Added unit coverage for session ID generation, SHA-256 hashing, expiration, conditional writes, retrieval, deletion, and DynamoDB error behavior.
- Added separate mocked unit and live integration Vitest configurations.
- Confirmed 15 unit tests pass across three suites.
- Ran `npx tsc --noEmit` successfully.
- Ran `npm run build` successfully.
- Added an explicitly opt-in live DynamoDB integration test controlled by `RUN_SESSION_DDB_INTEGRATION=true`.
- Required `AWS_PROFILE=cms-dev`, `AWS_REGION=us-west-1`, and `CMS_SESSIONS_TABLE=CmsSessions` for live execution.
- Completed a live integration test covering valid session creation, strongly consistent retrieval, raw-session-ID protection, expired-session rejection, valid-session deletion, and post-deletion retrieval.
- The live test tracks both synthetic session IDs and performs cleanup in `finally` without logging raw IDs or credentials.
- Standardized the root project on npm and removed the redundant root `pnpm-lock.yaml`; service-specific lockfiles were preserved.
- Added the dedicated integration test npm script without making it part of ordinary unit test execution.

### Follow-up items

- Review the 27 dependency vulnerabilities reported by npm.
- Review the existing Vite configuration-loader warning.
- Review pending npm install-script approvals for `fsevents` and `sharp`.
- Migrate future local administrator credentials from permanent source-profile credentials to IAM Identity Center or equivalent temporary credentials.
- Implement Cognito Authorization Code + PKCE login and callback handling.
- Add secure browser session cookies and server-side `/admin` protection.
- Add Cognito logout, token refresh, and `cms-admin` authorization checks.
- Add Cognito authorizers when the first protected API Gateway write endpoint is introduced. *(Note: the protected API authorization strategy is pending reevaluation following Milestone 3. See ADR-003 and ADR-004 in `docs/architecture.md`.)*

Cognito login integration is not considered complete in this milestone. No browser-cookie, protected-route, or protected-write work was added.

---

## Sprint 4.5, Milestone 3 — Full Authentication Implementation

### Status

Completed

### Goal

Implement the complete OAuth 2.0 Authorization Code flow with PKCE, browser session cookies, protected admin routes, secure logout, and administrative navigation controls. Deliver a fully authenticated admin experience backed by Cognito and DynamoDB.

### Tasks

- **3.1 — Authentication architecture review:** Reviewed the existing Cognito User Pool, DynamoDB session foundation, and planned the full authentication flow before writing any code.
- **3.2 — Cognito configuration utilities:** Implemented `lib/auth/cognito.ts`. `getCognitoConfig()` validates all required environment variables and constructs all Cognito endpoints including the hosted login URL, token endpoint, JWKS URI, and logout endpoint. The logout endpoint includes `client_id` and `logout_uri` as query parameters.
- **3.3 — State, nonce and PKCE utilities:** Implemented `lib/auth/oauth-security.ts`. Generates 32-byte cryptographically random state, nonce, and PKCE code verifier values. Derives the S256 PKCE code challenge using SHA-256.
- **3.4 — Encrypted OAuth transaction cookies:** Implemented `lib/auth/oauth-transaction.ts`. Stores OAuth state, nonce, and PKCE verifier in an AES-256-GCM JWE-encrypted cookie with a 10-minute expiry. Payload is versioned (`v: 1`) and validated with strict field-count checks on read. Cookie path is restricted to `/auth`.
- **3.5 — Hosted login route:** Implemented `app/auth/login/route.ts` as a GET handler. Generates PKCE parameters, sets the encrypted transaction cookie, and redirects the browser to the Cognito hosted login page.
- **3.6 — Authorization code exchange and JWT verification:** Implemented `lib/auth/oauth-tokens.ts` for authorization code exchange with a 10-second timeout and HTTPS enforcement. Implemented `lib/auth/jwt.ts` for RS256 JWT verification against the Cognito JWKS endpoint. JWKS responses are cached with a 5-second fetch timeout, 30-second retry cooldown, and 10-minute cache lifetime. Validates issuer, audience, token_use, client_id, nonce, email_verified, subject consistency, and `cms-admin` group membership.
- **3.7 — Authentication callback and administrator session cookie utilities:** Implemented `app/auth/callback/route.ts`. Validates the OAuth state parameter using `timingSafeEqual`, exchanges the authorization code, verifies ID and access tokens, creates a DynamoDB session, sets the session cookie, and deletes the transaction cookie. If a DynamoDB session was successfully created but a subsequent callback operation fails, best-effort cleanup attempts to delete the newly created session record before returning an error response. Implemented `lib/auth/admin-session.ts` for cookie name resolution, base64url session ID validation, and `setAdminSessionCookie`, `readAdminSessionCookie`, and `deleteAdminSessionCookie` helpers. Cookies are HttpOnly, SameSite=Lax, and Secure in production.
- **3.8.1 — Protected routes and logout architecture review:** Reviewed the planned approach for server-side route protection and logout before implementation.
- **3.8.2 — Reusable server-side authentication guard:** Implemented `lib/auth/require-admin.ts`. `requireAdmin()` accepts optional `cookieStore`, `env`, and `nowMs` parameters for testability. Returns a discriminated union: `authenticated | unauthenticated | infrastructure-error`. Validates the session cookie, performs a strongly consistent DynamoDB lookup, checks all session record fields, and verifies `cms-admin` group membership. Fails closed on any unexpected condition.
- **3.8.3 — Protected administrator page:** Integrated `requireAdmin()` into `app/admin/page.tsx` before any content loads. Unauthenticated results redirect to `/auth/login`. Infrastructure errors throw, triggering the Next.js error boundary. Added `export const dynamic = "force-dynamic"` to prevent static prerendering, which would make `cookies()` unavailable and cause `requireAdmin()` to return `infrastructure-error`.
- **3.8.4 — Secure logout route:** Implemented `app/auth/logout/route.ts` as a POST-only handler. Operation order: config validation → exact Origin header comparison → Sec-Fetch-Site validation → session cookie read → Cognito logout URL construction → response preparation including `deleteAdminSessionCookie` → DynamoDB `deleteSession`. If DynamoDB deletion fails, the prepared response (including the cleared cookie) is discarded and an error is returned, preserving the browser cookie to allow retry. The raw `origin` header is compared directly against `new URL(appBaseUrl).origin` without normalization, rejecting any value that includes a path, query string, fragment, or credentials even if the parsed origin would match.
- **3.8.5 — Administrative navigation controls:** Added an Admin Portal link to the public site footer (`components/site-footer.tsx`). Extracted a reusable `AdminHeader` component (`components/admin/admin-header.tsx`) with a Brand Gold label, an outlined View Website anchor, and a text-style Logout POST form button. Integrated `AdminHeader` into `app/admin/page.client.tsx`. `AdminHeader` carries no `"use client"` directive and is a reusable presentational component imported into the client component tree.
- **3.8.6 — Automated and live browser verification:** Automated end-to-end authentication testing is deferred. Manual live authentication testing and DynamoDB integration testing were completed: login redirect, Cognito hosted login, callback handling, session cookie issuance, DynamoDB session record creation, protected admin page access, and logout with session deletion were all verified in a live browser session.
- **3.9 — Final authentication security review:** Comprehensive read-only security review completed. One Medium finding identified: `typescript.ignoreBuildErrors: true` in `next.config.mjs`. All other findings were Informational. Milestone 3 was declared ready pending the Medium fix.
- **3.9.1 — TypeScript build safety remediation:** Removed `typescript.ignoreBuildErrors: true` from `next.config.mjs`. The empty `typescript` block was also removed. The build now enforces TypeScript validation on every run.
- **3.10 — Documentation and Git commit:** Documentation updated to reflect the completed Milestone 3 implementation. Git commit pending approval.

### Security controls implemented

- OAuth 2.0 Authorization Code flow with S256 PKCE — no implicit flow, no client secret in browser.
- State and nonce parameters validated on every callback using `timingSafeEqual`.
- OAuth transaction parameters encrypted with AES-256-GCM; cookie expires in 10 minutes and is path-restricted to `/auth`.
- RS256 JWT verification with JWKS caching; issuer, audience, token_use, client_id, nonce, email_verified, subject consistency, and group membership all validated.
- Cognito tokens are not retained after the callback. The session record stores only the administrator's email and group membership as an authorization snapshot. Future protected API authorization strategy will be evaluated before the first protected write endpoint is implemented.
- Session IDs are 32-byte cryptographically random values. Only the SHA-256 hex digest is stored in DynamoDB.
- Session cookies are HttpOnly, SameSite=Lax, and Secure in production. SameSite=Lax is intentional: it permits the temporary OAuth transaction cookie to accompany the cross-site Cognito callback redirect and avoids potential post-login session redirect issues. Logout has independent CSRF protection via exact Origin header comparison.
- Logout is POST-only with exact Origin header comparison and Sec-Fetch-Site validation.
- `requireAdmin()` fails closed on any unexpected condition.
- `export const dynamic = "force-dynamic"` prevents static prerendering of the protected admin page.
- TypeScript build validation enforced; `ignoreBuildErrors` removed.

### Architectural decisions

- **SameSite=Lax accepted trade-off:** Required for the OAuth callback flow. Logout CSRF protection is provided independently by Origin header validation. Documented as an accepted trade-off.
- **Tokens not retained post-callback:** Cognito ID and access tokens are used only during the callback to verify identity and group membership. The session record stores an authorization snapshot (email, groups) rather than live tokens. Future token retention, refresh, and revocation requirements must be evaluated alongside the protected API architecture.
- **Authorization snapshot model:** Existing sessions retain their authorization snapshot until expiration or explicit invalidation. Group membership changes in Cognito do not affect active sessions.
- **Concurrent login attempts:** Concurrent login attempts within the same browser cookie context overwrite the temporary OAuth transaction cookie. This does not prevent multiple administrators from maintaining independent sessions in separate browser contexts.
- **Protected API authorization deferred:** The authentication and authorization strategy for protected API Gateway endpoints will be evaluated before implementing the first protected write endpoint. Potential approaches include Cognito JWT-based authorization and IAM-based server-to-server authorization. Future server actions and API mutations must independently enforce authentication and authorization.

### Test results

- 176 automated tests across 14 test suites — all passing.
- Key suites: `lib/auth/require-admin` (10 tests), `app/auth/logout/route` (28 tests), `app/admin/page` (3 tests), `lib/auth/sessions` (15 tests), `lib/auth/jwt`, `lib/auth/oauth-transaction`, `lib/auth/oauth-security`, `lib/auth/admin-session`, `lib/auth/cognito`.
- `session-core.ts` intentionally carries no `server-only` import to remain independently testable outside the Next.js server context.
- Live DynamoDB integration test completed separately under `RUN_SESSION_DDB_INTEGRATION=true`.

### Known limitations and deferred items

- 27 npm dependency vulnerabilities previously reported; pending reassessment.
- Automated end-to-end authentication testing deferred.
- Permanent source-profile IAM credentials remain in use locally; migration to IAM Identity Center or equivalent temporary credentials is a future security follow-up.
- Existing Vite configuration-loader warning and pending npm install-script approvals (`fsevents`, `sharp`) carried forward from Milestone 2.
- Git commit and push pending approval.

---

## Sprint 4.5, Milestone 4 — Next.js Frontend API Integration

### Status

Completed

### Goal

Replace the local `ContentService` implementation with a live API-backed adapter that fetches published CMS content from the deployed AWS backend. Consolidate the admin page from nine individual section requests to a single `getAllPublished()` call. Verify the full integration end-to-end against the live AWS environment.

### Tasks

- **4.5.4.1 — Architecture review:** Reviewed the existing `ContentService` interface, local implementation, and planned the API adapter before writing any code. Confirmed the interface contract (`getPublished`, `getAllPublished`) would be preserved unchanged so no presentational components or editor behavior would require modification.
- **4.5.4.2 — Environment configuration:** Added `CMS_API_BASE_URL` to `.env.example` with a placeholder value, retrieval instructions, and a server-side-only note. Added the full environment variable table to `docs/architecture.md`.
- **4.5.4.3 — API adapter implementation:** Replaced the local `ContentService` implementation in `lib/content-service.ts` with a fetch-based API adapter. `getBaseUrl()` validates `CMS_API_BASE_URL` using `new URL()` and enforces the `https:` protocol. `fetchWithTimeout()` uses `AbortController` with a 10-second timeout covering both the network round-trip and response body consumption. `getPublished()` calls `GET /content/{sectionId}`, unwraps `body.published`, and validates with Zod. `getAllPublished()` calls `GET /content`, unwraps `body.all`, iterates all 9 `SectionSchemas` keys, and validates each section. Both methods use `cache: "no-store"`. Added `export const dynamic = "force-dynamic"` to `app/page.tsx`. Added `@/` path alias to `vitest.config.ts`. Focused verification followed: timeout scope confirmed to cover body consumption; URL validation confirmed to enforce HTTPS and reject malformed values; incomplete content map rejection confirmed and tested; single-request assertion added with a valid 9-section fixture. Dead code `lib/content-service-api.ts` identified.
- **4.5.4.4 — Admin page consolidation:** Replaced 9 individual `contentService.getPublished()` calls in `app/admin/page.tsx` with a single `contentService.getAllPublished()` call. All 9 section keys destructured inline. Auth guard order and all `AdminPageClient` props preserved.
- **4.5.4.5 — Automated testing:** Updated `app/admin/page.test.ts`: mock changed from `getPublished` to `getAllPublished`; authenticated test asserts `toHaveBeenCalledTimes(1)`; both negative-path tests assert `getAllPublished` was not called. Confirmed `lib/content-service-api.ts` had no remaining imports and deleted the file. `vitest.config.ts` entry for `lib/content-service-api.test.ts` retained — that file contains the 22 live adapter tests targeting `lib/content-service.ts`. 195 tests passing across 14 suites.
- **4.5.4.6 — Live AWS verification:** Added `CMS_API_BASE_URL` to `.env.local`. Verified `GET /content` and `GET /content/hero` return HTTP 200 with correct response shapes. Verified all 9 section content strings present in the rendered homepage HTML. Verified unauthenticated `/admin` redirects to `/auth/login` (HTTP 307). Verified API failure handling using a temporary invalid URL on port 3001 — application throws with no silent fallback. Confirmed no static content fallback imports exist in production code. Manual verification completed: Cognito login, all nine admin editors populated, live preview, logout, and protected route enforcement.
- **4.5.4.7 — Documentation and commit:** Updated `docs/architecture.md` to document the API-backed `ContentService`, public and admin content retrieval flows, caching strategy, timeout, HTTPS enforcement, and error handling. Removed stale static content references. Updated `docs/roadmap.md`: Sprint 4.5 marked Completed, Sprint 4.6 marked Active. Updated `docs/README.md` to Sprint 4.6. Appended Milestone 4 entry to `docs/sprint-log/phase-4.md`. Final verification: `tsc --noEmit` clean, 195/195 tests passing, `npm run build` clean, `git diff --check` clean.

### Adapter implementation details

- `lib/content-service.ts` is fully replaced. Imports `server-only` and `SectionSchemas`/`SectionId` from `@/lib/schemas`.
- `ContentMap` is derived via `ReturnType<SectionSchemas[K]["parse"]>`.
- `getBaseUrl()` parses with `new URL()`, enforces `https:` protocol, strips trailing slash.
- `fetchWithTimeout()` uses `AbortController` (10s); `res.json()` is called inside the try block so the timeout covers body consumption; returns a synthetic Response with a pre-resolved body.
- Both methods use `cache: "no-store"`. A public-facing caching strategy is deferred.
- All API failures throw immediately. There is no local content fallback.

### Test results

- 195 automated tests across 14 test suites — all passing.
- Net +19 tests from Milestone 3 baseline (176): 22 new adapter tests in `lib/content-service-api.test.ts` replacing 4 old draft tests (+18), plus 1 additional fixture correction test.
- `app/admin/page.test.ts` updated: mock changed from `getPublished` to `getAllPublished`; authenticated test asserts `toHaveBeenCalledTimes(1)`; both negative-path tests assert `getAllPublished` was not called.

### Live integration verification results

| Check | Result |
|---|---|
| `GET /content` (AWS) | HTTP 200, all 9 sections present |
| `GET /content/hero` (AWS) | HTTP 200, correct shape with `published` and `metadata` |
| `GET /content/nonexistent-section` (AWS) | HTTP 404, `{"message":"unknown sectionId"}` |
| Homepage HTML (localhost) | All 9 section content strings present |
| Unauthenticated `/admin` | HTTP 307 → `/auth/login` |
| API failure (invalid URL) | Throws, no silent fallback |
| Static content fallback imports | None found in production code |
| Manual: Cognito login → admin portal | All 9 editors populated, live preview working |
| Manual: Logout | Session cleared, redirect to login |
| Manual: Protected route after logout | Redirects to login |

### Known limitations and deferred items

- Public-facing content caching strategy (CDN, ISR, or stale-while-revalidate) deferred to a future sprint.
- `content/home-content.ts` and `content/site-content.ts` remain on disk as orphaned artifacts; no longer imported by any production code. Cleanup deferred.
- All Production Hardening items from Milestone 3 carried forward.

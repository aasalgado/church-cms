# Project Architecture

## Purpose

This document records the target backend architecture for the RhythmAddict CMS (v1) and the rationale for decisions made during Phase 4. The goal is a simple, secure, maintainable, and affordable serverless architecture using API Gateway, Lambda, DynamoDB, S3, Cognito, CloudWatch, and IAM.

---

## Current Architecture

- **TypeScript content models:** Content shapes and interfaces are defined as Zod schemas under `lib/schemas/`. TypeScript types are inferred with `z.infer` and re-exported from `content/*.ts` for backward compatibility with existing component imports.
- **API-backed ContentService:** `lib/content-service.ts` implements the `ContentService` interface backed by the deployed API Gateway. Both `getPublished(sectionId)` and `getAllPublished()` fetch from the live AWS backend, validate responses with Zod, and throw on any failure. There is no local content fallback.
- **Public homepage content flow:** `app/page.tsx` calls `contentService.getAllPublished()` once per request. A single `GET /content` request returns all 9 published sections. Each section payload is validated against its Zod schema before being passed to presentational components. `export const dynamic = "force-dynamic"` prevents static prerendering.
- **Admin content flow:** `app/admin/page.tsx` calls `requireAdmin()` first. Unauthenticated requests redirect to `/auth/login` before any content is fetched. Authenticated requests call `contentService.getAllPublished()` once, destructure all 9 sections, and pass them as typed props to `AdminPageClient`. The admin editor continues to use local `useState` for drafts and live preview.
- **React state:** The admin editor stores drafts in client-side React state (`useState`) in `app/admin/page.client.tsx` and child editor components under `components/admin/`. Unsaved edits are lost on refresh. There is no persistent draft or publish workflow yet.
- **Caching:** Both public and admin content requests use `cache: "no-store"`. Every page load fetches fresh content from the API. A public-facing caching strategy (CDN, ISR, or stale-while-revalidate) is deferred to a future sprint.
- **Request timeout:** All API requests use a 10-second `AbortController` timeout covering both the network round-trip and response body consumption.
- **HTTPS enforcement:** `getBaseUrl()` validates `CMS_API_BASE_URL` with `new URL()` and rejects any value that does not use the `https:` protocol.
- **Error handling:** All API failures — network errors, timeouts, non-2xx responses, non-JSON bodies, missing response wrappers, and Zod validation failures — throw immediately. Next.js surfaces these as error boundaries. There is no silent fallback to local content.

---

## Target Architecture

The target architecture for v1 uses a minimal serverless stack:

- **Next.js** — Hosts the public site and the admin UI. Server-side rendering or server components call public read endpoints to fetch published content. Admin UI uses client-side code and Cognito for authentication.
- **Amazon API Gateway** — Public REST surface for content read and admin write/preview operations. Public read endpoints are unauthenticated; admin endpoints are protected by Cognito JWT authorizers.
- **AWS Lambda** — Implements business logic: validation, draft persistence, publish transactions, and generating S3 presigned URLs. Keep Lambdas focused and small.
- **Amazon DynamoDB** — Stores structured content: `CmsContent` table with one item per editable section, containing `draft` and `published` attributes plus metadata (version, timestamps, author).
- **Amazon S3** — Stores media (images). Admin obtains presigned URLs from Lambda and uploads directly to S3. S3 objects are referenced by key in DynamoDB content items.
- **Amazon Cognito** — User Pool for admin users; issues JWTs used to protect admin API endpoints.
- **Amazon CloudWatch** — Centralized logs and metrics for Lambdas and API Gateway; set alarms for failed publishes and error-rate thresholds.
- **IAM** — Least-privilege roles for Lambdas (DynamoDB/S3/CloudWatch access); policies for API Gateway and other AWS resources.

---

## Data Flow

Public Website

Browser
↓
Next.js (server components OR client fetch)
↓
API Gateway (GET /v1/content/\*)
↓
Lambda (read handler)
↓
DynamoDB (published payloads)

Admin CMS

Admin (browser)
↓
Edit (React state)
↓
Save (POST /v1/content/:sectionId with Cognito JWT)
↓
API Gateway
↓
Lambda (validation + draft persist)
↓
DynamoDB (draft attribute on section item)

Publish

Admin → POST /v1/content/:sectionId/publish (Cognito JWT)
↓
API Gateway → Lambda (transactional copy of `draft` → `published`, version increment)
↓
DynamoDB (published attribute updated)

---

## Content Storage Strategy (APPROVED v1)

- **CmsContent table:** A single DynamoDB table named `CmsContent`.
- **One item per editable section:** Each editable homepage section (hero, event-banner, class-schedule, etc.) is a separate DynamoDB item (partition key = section id).
- **No manifest in v1:** The homepage composition and ordering remain controlled by React components in Next.js. A manifest may be introduced later if dynamic composition is required.

Rationale: per-section items keep writes small and localized (good for partial saves), avoid item size limits, and enable straightforward per-section versioning. Avoiding a manifest simplifies v1 and preserves the current React-driven composition.

### V1 item schema (approved)

Each DynamoDB item in the `CmsContent` table represents a single editable section. The approved v1 attributes are:

- `sectionId` (PK, string) — unique identifier for the section (e.g., `hero`, `navbar`, `footer`).
- `draft` (map, nullable) — JSON payload for the current saved draft.
- `published` (map, nullable) — JSON payload for the last published content.
- `version` (number) — publish revision number; incremented on successful publish.
- `lastEditedAt` (string, ISO8601) — timestamp of the last draft save.
- `lastEditedBy` (string) — user id or email who last saved the draft.
- `publishedAt` (string, ISO8601, nullable) — timestamp of the last successful publish.
- `publishedBy` (string, nullable) — user id or email who published the content.
- `etag` or `draftHash` (string, optional) — optional optimistic-concurrency token for edits.
- `meta` (map, optional) — free-form metadata/tags.

Note: the `type` attribute is intentionally omitted because `sectionId` uniquely identifies the section and content shape.

### Schema is a design, not an implementation

This DynamoDB item schema is the approved v1 data model for Phase 4. It is a design artifact: no AWS resources have been created yet and no database schema has been provisioned. Implementation of this schema will occur during the backend implementation sprints (starting in Sprint 4.2).

---

### Draft workflow (content lifecycle)

- When the CMS editor opens a section, the client requests the section item. If a saved `draft` exists, the editor loads the saved draft into React state.
- If no `draft` exists, the editor initializes its state using the `published` payload.
- While editing, changes remain in React state only and are not persisted until the user saves.
- Clicking **Save Draft** sends the current editor state to the API, which persists the JSON into the item's `draft` attribute and updates `lastEditedAt` and `lastEditedBy`.
- The public website continues to read only the `published` attribute; saved drafts do not affect public content.
- Clicking **Publish** triggers a publish operation (authenticated): the backend validates the draft, copies `draft` → `published`, increments `version`, sets `publishedAt` and `publishedBy`, and (optionally) clears or retains the `draft` depending on policy.

---

---

## AWS Resource Inventory

Status: Sprint 4.4 completed for the read-only AWS CMS backend. The project now includes a provisioned DynamoDB table, Lambda function, and API Gateway REST API in `us-west-1`.

### Provisioned backend resources (Sprints 4.4–4.5)

- **DynamoDB table:** `CmsContent` — active, seeded with 9 CMS sections
- **DynamoDB session table:** `CmsSessions` — provisioned through SAM with pay-per-request billing, a `sessionHash` partition key, and TTL enabled on `ttl`
- **Lambda:** `content-read-function` — Node.js 24 runtime, deployed via AWS SAM and CloudFormation
- **API Gateway:** `cms-content-api` — `dev` stage, public REST endpoints for read operations
- **IAM / permissions:** The Lambda execution role grants DynamoDB read access (`GetItem` and `BatchGetItem`) to the `CmsContent` table. Separate Lambda resource-based permissions allow API Gateway to invoke the Lambda for the `GET /content` and `GET /content/{sectionId}` routes.

### Server-managed administrator sessions (Sprint 4.5, Milestone 2)

Next.js server utilities generate cryptographically random 32-byte opaque session IDs and store only their SHA-256 hexadecimal hash in `CmsSessions.sessionHash`. The implementation records a 24-hour absolute `sessionExpiresAt` value in epoch milliseconds. The DynamoDB `ttl` attribute is calculated seven days after `sessionExpiresAt` and uses epoch seconds for eventual cleanup.

Session expiration is enforced by application code on every lookup, independently of DynamoDB TTL deletion timing. The DynamoDB record may remain briefly after application expiration until TTL cleanup runs.

- `lib/auth/session-core.ts` provides random ID generation, SHA-256 hashing, session constants, and expiration checks.
- `lib/auth/sessions.ts` is server-only and uses AWS SDK v3 `PutCommand`, `GetCommand`, and `DeleteCommand` through `DynamoDBDocumentClient`.
- `createSession()` performs a conditional put to prevent accidental partition-key overwrites.
- `getSession()` performs a strongly consistent lookup and rejects expired records.
- `deleteSession()` removes a session record by hashed ID.

The AWS SDK uses the default credential provider chain. Local development uses the `cms-dev` profile, while future ECS hosting can use an ECS task role without rewriting the session utilities.

### Local least-privilege IAM (Sprint 4.5, Milestone 2)

A manually created `CmsSessionsLocalDevRole` trusts the existing administrator IAM user relationship and supplies temporary credentials to local Next.js tooling through the `cms-dev` AWS CLI profile. The role's restricted inline permissions allow only `dynamodb:PutItem`, `dynamodb:GetItem`, and `dynamodb:DeleteItem` on the `CmsSessions` table ARN.

This role was created manually and is intentionally not managed by SAM in the current milestone. The role assumption was verified with STS, `GetItem` succeeded, and an attempt to use `ListTables` was denied. STS supplies temporary credentials that renew automatically according to the assumed-role session configuration.

The role separation reduces blast radius: infrastructure deployment credentials remain separate from application-runtime session permissions. Permanent administrator credentials still exist in the current source profile; migrating to AWS IAM Identity Center or a similar temporary-credential workflow is a future security follow-up. A future ECS task role can provide the equivalent DynamoDB permissions through a runtime role with no permanent access keys.

### Verified read-only endpoints

The published backend was validated in the `cms-backend-dev` stack in `us-west-1`:

- `GET /content` → HTTP 200, returns all 9 sections
- `GET /content/hero` → HTTP 200, returns published content and metadata

These endpoints read only the published content and validate the payload with Zod before returning the response. The Lambda uses DynamoDB `GetItem` and `BatchGetItem` to fetch section records and AWS SDK `unmarshall()` to convert `AttributeValue` objects into JavaScript objects before validation.

### Completed backend work through Sprint 4.5, Milestone 3

Completed backend work for v1 includes the read-only infrastructure, public API layer, Cognito infrastructure, DynamoDB-backed administrator session management with verified least-privilege IAM access, and the full OAuth 2.0 Authorization Code flow with PKCE including browser session cookies, protected admin routes, and secure logout.

The following items remain pending:

- Admin UI editing, save drafts, and client-side state persistence.
- Draft authoring and publish workflow.
- Authoring/publish API, validation, and versioning flows.
- Protected API Gateway endpoint authorization strategy (to be evaluated before the first protected write endpoint is implemented).
- Public-facing content caching strategy (CDN, ISR, or stale-while-revalidate) — deferred.

### Next.js environment configuration

The following environment variables are required for the Next.js application. All variables are server-side only. None use the `NEXT_PUBLIC_` prefix.

| Variable | Purpose | Example / Notes |
|---|---|---|
| `AWS_REGION` | AWS region for DynamoDB session operations | `us-west-1` |
| `COGNITO_USER_POOL_ID` | Cognito User Pool ID | `us-west-1_xxxxxxxxx` |
| `COGNITO_APP_CLIENT_ID` | Cognito app client ID | |
| `COGNITO_DOMAIN_PREFIX` | Cognito hosted-login domain prefix | |
| `APP_BASE_URL` | Application base URL for OAuth callbacks and logout | `http://localhost:3000` (local) |
| `APP_ENV` | Controls cookie names and Secure attribute | `local` or `production` |
| `OAUTH_TRANSACTION_ENCRYPTION_KEY` | 32-byte Base64URL AES-256-GCM key for OAuth transaction cookies | Generate with `openssl rand -base64 32 \| tr '+/' '-_' \| tr -d '='` |
| `CMS_SESSIONS_TABLE` | DynamoDB table name for administrator sessions | `CmsSessions` |
| `CMS_API_BASE_URL` | Base URL of the deployed API Gateway content API | Retrieved from the `ApiUrl` CloudFormation stack output (see below) |
| `AWS_PROFILE` | Local AWS CLI profile for DynamoDB session access | `cms-dev` (local development only) |

`CMS_API_BASE_URL` is the base URL of the deployed `cms-content-api` API Gateway. The value follows the pattern `https://{api-id}.execute-api.{region}.amazonaws.com/{stage}`. Retrieve the deployed value from the CloudFormation stack output:

```bash
aws cloudformation describe-stacks \
  --stack-name cms-backend-dev \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" \
  --output text
```

This variable is consumed only by the server-side `ContentService` adapter. It must never be prefixed with `NEXT_PUBLIC_`. The public read endpoints are unauthenticated; no authorization header is required.

---

## Authentication Architecture (Sprint 4.5, Milestone 3)

### Flow overview

The admin authentication flow uses OAuth 2.0 Authorization Code with S256 PKCE against the Cognito hosted login page. No client secret is used. Cognito tokens are verified during the callback and are not retained afterward.

1. Browser navigates to `/auth/login`.
2. Server generates a 32-byte random state, nonce, and PKCE code verifier. The S256 code challenge is derived from the verifier.
3. OAuth parameters are encrypted with AES-256-GCM and stored in a short-lived transaction cookie (10-minute expiry, path `/auth`).
4. Browser is redirected to the Cognito hosted login page.
5. After successful login, Cognito redirects to `/auth/callback` with an authorization code and state parameter.
6. Server decrypts the transaction cookie, validates the state using `timingSafeEqual`, and exchanges the code for Cognito tokens.
7. ID and access tokens are verified: RS256 signature against the Cognito JWKS endpoint, issuer, audience, token_use, client_id, nonce, email_verified, subject consistency, and `cms-admin` group membership.
8. A 32-byte opaque session ID is generated. Only its SHA-256 hex digest is stored in `CmsSessions`. The session record captures the administrator's email and group membership as an authorization snapshot.
9. The session cookie is set (HttpOnly, SameSite=Lax, Secure in production). The transaction cookie is deleted. Cognito tokens are discarded.
10. On subsequent requests, `requireAdmin()` reads the session cookie, looks up the hashed session ID in DynamoDB, and validates the session record and group membership before allowing access.
11. Logout is POST-only. The server validates the Origin header, reads the session cookie, prepares the cleared-cookie response, and then deletes the DynamoDB session record before returning the response.

### Key files

- `lib/auth/cognito.ts` — Cognito configuration and endpoint construction.
- `lib/auth/oauth-security.ts` — State, nonce, and PKCE generation.
- `lib/auth/oauth-transaction.ts` — AES-256-GCM encrypted transaction cookie.
- `lib/auth/oauth-tokens.ts` — Authorization code exchange.
- `lib/auth/jwt.ts` — RS256 JWT verification with JWKS caching.
- `lib/auth/session-core.ts` — Session ID generation, SHA-256 hashing, and expiration constants. No `server-only` import; intentionally independently testable.
- `lib/auth/sessions.ts` — DynamoDB-backed session operations (server-only).
- `lib/auth/admin-session.ts` — Session cookie helpers (server-only).
- `lib/auth/require-admin.ts` — Reusable server-side authentication guard (server-only).
- `app/auth/login/route.ts` — Login redirect handler.
- `app/auth/callback/route.ts` — OAuth callback handler.
- `app/auth/logout/route.ts` — POST-only logout handler.
- `app/admin/page.tsx` — Protected admin page; calls `requireAdmin()` before content loads.
- `components/admin/admin-header.tsx` — Reusable presentational admin header with logout form.

### Cookie configuration

| Cookie | HttpOnly | SameSite | Secure | Path | Max-Age |
|---|---|---|---|---|---|
| Session (`cms_admin_session` / `__Host-cms_admin_session`) | Yes | Lax | Production only | `/` | 24 hours |
| OAuth transaction (`cms_oauth_transaction`) | Yes | Lax | Production only | `/auth` | 10 minutes |

Cookie names are controlled by `APP_ENV`. `production` uses the `__Host-` prefix; `local` and `test` use unprefixed names.

SameSite=Lax is intentional for both cookies. It permits the temporary OAuth transaction cookie to accompany the cross-site Cognito callback redirect and avoids potential post-login session redirect issues. Logout CSRF protection is provided independently by exact Origin header comparison.

### Session authorization snapshot

The `CmsSessions` record stores the administrator's email and group membership at login time. Existing sessions retain this snapshot until expiration or explicit invalidation. Group membership changes in Cognito do not affect active sessions.

### Concurrent login behavior

Concurrent login attempts within the same browser cookie context overwrite the temporary OAuth transaction cookie. This does not prevent multiple administrators from maintaining independent sessions in separate browser contexts.

### Future protected endpoint authorization

The authentication and authorization strategy for protected API Gateway endpoints will be evaluated before implementing the first protected write endpoint. Potential approaches include Cognito JWT-based authorization and IAM-based server-to-server authorization. The current implementation does not retain Cognito tokens after the callback. Future token retention, refresh, and revocation requirements must be evaluated alongside the protected API architecture. Future server actions and API mutations must independently enforce authentication and authorization.

---

### Versioning and history (v1)

- The `version` attribute is metadata only in v1 and represents the current published revision number. It MUST be incremented when a draft is successfully published.
- Full historical version storage and a history UI are intentionally deferred to a later sprint. Possible future approaches include:
  - a separate `CmsContentHistory` table storing snapshots per publish,
  - versioned items in the same `CmsContent` table using a sort key (e.g., `sk = "version#<n>"`), or
  - snapshotting published payloads to S3 and recording keys in a light history index.

These options will be evaluated and implemented only when the team requires full historical retrieval or rollback capabilities.

---

## AWS Service Responsibilities

- **Next.js:** Render public pages; call read endpoints; host admin UI; obtain Cognito tokens for admin users.
- **API Gateway:** Expose REST endpoints; route to Lambdas; enforce Cognito authorizer for admin routes.
- **Lambda:** Validate payloads, persist drafts, execute publish transactions, generate presigned S3 URLs, and return structured errors.
- **DynamoDB:** Store per-section content items with `draft` and `published` attributes and metadata.
- **S3:** Store uploaded media; serve assets via CloudFront later.
- **Cognito:** Provide authentication for admin users and issue JWTs used by API Gateway/Lambda.
- **CloudWatch:** Log Lambda invocations, errors, and publish events; host dashboards and alarms.
- **IAM:** Provide least-privilege access for Lambdas and service integrations.

---

## Architecture Decisions

- **ADR-001:** One DynamoDB item per editable CMS section. (Approved in Sprint 4.1)
- **ADR-002:** No manifest in Version 1; React controls homepage composition. (Approved in Sprint 4.1)
- **ADR-003:** Use Cognito for admin authentication; protect admin write/preview endpoints via JWT authorizers. (Approved in Sprint 4.1) — *Cognito remains the approved administrator identity provider. The protected API authorization portion of this decision is pending reevaluation following Milestone 3. Cognito JWT-based authorization and IAM-based server-to-server authorization will be evaluated before implementing the first protected write endpoint. See ADR-004 and the Authentication Architecture section.*
- **ADR-004:** OAuth 2.0 Authorization Code flow with PKCE for admin authentication; server-managed opaque session cookies; Cognito tokens not retained post-callback; protected API Gateway authorization strategy deferred pending evaluation. (Approved in Sprint 4.5, Milestone 3)

---

## Contracts & Runtime Schemas (Sprint 4.2)

### Summary

Sprint 4.2 introduced a Zod-first contracts strategy: runtime validation schemas are now the single source of truth for CMS content shapes. The primary implementation lives under `lib/schemas/` and complements the approved DynamoDB item model described above.

### Key points

- **Runtime library:** Zod is used for runtime validation of content payloads.
- **Schemas as source-of-truth:** Each editable section has a corresponding Zod schema (hero, event-banner, studio-introduction, class-schedule, dance-styles, instructor, location-contact, navbar, footer).
- **Type inference:** TypeScript types are derived from schemas using `z.infer` and re-exported so existing import paths and type names remain compatible with components (`content/home-content.ts`, `content/site-content.ts`).
- **Shared primitives:** Shared schemas (`NonEmptyString`, `Href`, `ImageSchema`, `CtaSchema`, `LinkSchema`, `Timestamp`) centralize common validation rules (e.g., non-empty strings, href rules, image src rules, datetime format).
- **SectionSchemas mapping:** A `SectionSchemas` mapping is provided to programmatically resolve a `sectionId` to its Zod schema for use by validators or API handlers.
- **Metadata schema:** `CmsContentMetadataSchema` models the approved v1 metadata fields: `sectionId`, `version`, `lastEditedAt`, `lastEditedBy`, `publishedAt`, `publishedBy` (timestamps applied as optional at the field level).
- **No backend wiring yet:** Sprint 4.2 only implements schemas and type inference — no API routes, Lambdas, or DynamoDB integration were added as part of this sprint.
- **Build & type-check:** Local verification shows `npm run build` and `npx tsc --noEmit` pass with the new schemas in place.

### Usage guidance

- Future API/Lambda handlers should validate incoming payloads against the corresponding Zod schema before persisting to DynamoDB. Use `schema.parse()` or `schema.safeParse()` to validate and return structured errors.
- Keep the Zod schema directory (`lib/schemas/`) as the authoritative place for content shape changes; update schemas first, then derive TypeScript types via `z.infer` and re-export for consumers.

### Service boundary (Sprint 4.3)

Sprint 4.3 added a minimal async `ContentService` boundary to decouple content consumers from the local data source implementation. Key points:

- **Service abstraction:** `lib/content-service.ts` implements a typed `ContentService` with two read operations: `getPublished<K extends SectionId>(sectionId: K)` and `getAllPublished()`.
- **Typed mapping:** `ContentMap` / `ContentFor<K>` typings map each `sectionId` to its corresponding Zod-inferred TypeScript type so callers receive strongly typed payloads (e.g., `getPublished('hero')` returns `HeroContent`).
- **Local source (removed):** Sprint 4.3 used `LOCAL_CONTENT` backed by `content/home-content.ts` and `content/site-content.ts` as a temporary source. This was replaced in Sprint 4.5 by the API-backed adapter. The local content files remain on disk as orphaned artifacts but are no longer imported by any production code.
- **Page & admin wiring:** `app/page.tsx` loads all published content via a single `contentService.getAllPublished()` call. `app/admin/page.tsx` calls `requireAdmin()` before content is fetched, then calls `contentService.getAllPublished()` once for all 9 sections.
- **Boundaries:** No persistence, publish, or draft workflow was implemented in Sprint 4.3 or Sprint 4.5. Runtime Zod validation is now applied to all API responses in the adapter.

The `ContentService` interface is unchanged. Presentational components and editor behavior required no modification when the local implementation was replaced by the API adapter.

---

## Future Expansion (deferred)

The following features are intentionally deferred for later phases and will receive separate architecture work:

- Students management
- Bookings and scheduling engine
- Payments integration
- Media library and management UI
- CloudFront origin + advanced image transforms
- Full version history UI and archival strategy
- Dynamic page builder / manifest-driven composition

---

## Architecture Principles

- Keep components presentation-focused.
- Keep backend logic inside Lambda functions.
- Store structured content in DynamoDB per-section.
- Store media in S3; use presigned uploads for admin uploads.
- Use Cognito for admin authentication and JWT-based API protection.
- Prefer simple architecture and iterate — build only what is needed for v1.

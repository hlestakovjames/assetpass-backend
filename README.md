# AssetPass Backend

**Repository:** `hlestakovjames/assetpass-backend`  
**Application responsibility:** Shared AssetPass API, domain services, identity, authorization, persistence and integration foundation.  
**Implementation status:** Early backend foundation; implemented modules and planned domains are distinguished below.

## Registration activation policy — implemented; live email acceptance pending

Email verification is the single routine account-activation gate for **both individual and organization registrations** across the App and Marketplace. The registering person's account remains restricted until their email is verified. Routine Platform Administration approval is not a second account-activation requirement. Organization evidence, legal/identity assurance, representative authority, membership, application entitlements and privileged role grants remain distinct domain controls; they must not be used as a duplicate generic account-approval gate. Suspended or explicitly blocked accounts remain denied. Preserve existing verified production accounts and review any existing unverified accounts deliberately before changing their access. This policy supersedes legacy pending-approval and optional-verification behavior for new registrations. Migration `1796800000000-RequireEmailVerificationForNewAccounts` adds `users.email_verification_required`; new registrations set it to true, pre-existing verified accounts are marked enforcement-required, and pre-existing unverified accounts remain unenforced until a separate impact review. Existing verified production accounts are preserved. The implementation is merged into `main`. Backend CI run [46804980892](https://github.com/hlestakovjames/assetpass-backend/actions/runs/46804980892) passed build, unit tests, end-to-end regression tests and PostgreSQL migration apply/rollback/reapply. App CI run [46798619811](https://github.com/hlestakovjames/assetpass-app/actions/runs/46798619811) passed lint/build and browser-session checks; Marketplace CI run [46813841292](https://github.com/hlestakovjames/assetpass-marketplace/actions/runs/46813841292) passed typecheck, lint, build and BFF proxy security/session tests. Production deployment and controlled live email delivery/verification acceptance remain release gates; automated tests do not prove real mailbox delivery.

## Architecture position

The backend is the authoritative service boundary for AssetPass. It currently follows a NestJS modular application with TypeORM and PostgreSQL. The target direction is a domain-oriented modular monolith with clear domain ownership and selective future service extraction where justified.

Do not treat every documented domain as an existing module or introduce microservices simply to mirror the domain catalogue. Do not replace TypeORM with another ORM without a separately reviewed decision and migration plan.

**Production relational database:** Neon PostgreSQL remains the production database. Local development and CI may use separate PostgreSQL instances. Object storage is independent of the relational database and follows the provider-neutral S3-compatible storage architecture; the existence of a Neon object-storage bucket does not make it the selected application storage provider.

## Current implemented source areas

- `identity`: user identity, profile and consent persistence.
- `auth`: registration, login, email verification, access tokens, rotating refresh-token sessions, JWT strategy, CSRF/browser-origin protections, email delivery, password reset/change and session revocation (Phase 1 integration).
- `platform-governance`: Global Administrator and Central Platform Administrator role hierarchy, plus platform governance/succession foundation. The forward migration preserves existing platform role row IDs, user IDs, grants, assignment/revocation timestamps, governance ownership references, succession history and audit records while mapping legacy role names. The existing Platform Owner becomes the top Global Administrator and retains all registered platform operational permissions. Do not rerun bootstrap or recreate the existing owner account.
- `access-control`: platform and organisation role/permission persistence, retained organization role-assignment history with one-time revocation and platform permission guard.
- `organizations`: organisation records, stable memberships, append-only lifecycle history, invitation/rejoin flows, member/role management, tenant-scoped member-history API and Marketplace participation/representation controls.
- `assets`: asset parties, registration applications/evidence/records, ownership foundation and asset registration APIs.
- `audit`: platform audit records.
- `health`: health endpoint.
- `workspaces`: explicit Individual Workspace activation/deactivation lifecycle, session-scoped workspace context selection, persisted state, audit events and server-side active-workspace guard.
- `database/migrations`: TypeORM migrations.
- `test`: end-to-end test foundation.

The Marketplace, Central Intelligence, Central Security, Cyber Defence, document vault, full lifecycle, taxonomy, workflow and broader operations domains are target architecture areas, not claims of complete implementation.

## Technology baseline

- Node.js 22 in CI
- NestJS 11
- TypeScript
- TypeORM 0.3.31
- PostgreSQL
- Argon2 password hashing
- JWT access tokens and rotating refresh-token sessions
- Jest and Supertest test tooling

Database schema synchronization is disabled. Schema changes must be delivered through reviewed TypeORM migrations.

The API uses three PostgreSQL principals:

- `DATABASE_URL` — `assetpass_runtime`, used by NestJS for ordinary application queries and writes. It can read protected governance records and manage non-global platform role appointments, but it cannot write `platform_governance_state` or `platform_owner_successions`; database triggers reject direct Global Administrator role changes and truncation.
- `MIGRATION_DATABASE_URL` — `assetpass_migrator`, used only by TypeORM migration and the one-time bootstrap CLI. It must not be configured in the deployed API runtime. The one-time bootstrap is allowed only while the governance state is empty; subsequent Global Administrator changes are blocked from direct table writes.
- `SUCCESSION_DATABASE_URL` — `assetpass_succession_executor`, used only by the succession service to execute two narrowly scoped `SECURITY DEFINER` database functions. This principal has no direct table read/write grants. The functions revalidate the current owner, approved successor, pending case and acceptance before atomically changing the appointment, governance pointer and audit history.

The migration `1796700000000-ProtectGlobalAdministratorDatabaseBoundary` requires all three roles to exist and must run as `assetpass_migrator`. CI provisions distinct principals and tests direct runtime DML denial, executor table-access denial and controlled function execution. Production Neon role creation, object ownership transfer and credential configuration remain a separate operator runbook/release action; no production role, migration or database has been changed by this integration work. Never grant runtime or executor membership in `assetpass_migrator`, and do not expose the migration credential to the API runtime.

## Local development

Requires Node.js 22, npm and a PostgreSQL database.

```bash
npm ci
```

Copy the example environment file and set local values:

```bash
cp .env.example .env
```

At minimum, configure a local `DATABASE_URL`, a unique `JWT_ACCESS_SECRET`, `APP_ORIGIN`, the exact `TRUSTED_ORIGINS` for the App and Marketplace BFF origins, `TRUST_PROXY_HOPS` set only to the verified reverse-proxy hop count (default `0`), and an email provider configuration appropriate to your environment. Production Brevo setup, the approved sender (`assetpass.no-reply@nexushubgroup.co.ke`), DNS authentication and end-to-end verification checks are documented in the [email delivery and verification runbook](https://github.com/hlestakovjames/assetpass-docs/blob/main/registration/email-delivery-and-verification.md). Never commit real credentials or production secrets.

For a fresh local PostgreSQL database, create the three local roles before applying migrations (use a disposable database and replace the local passwords to match `.env`):

```sql
CREATE ROLE assetpass_runtime LOGIN PASSWORD 'local' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE ROLE assetpass_migrator LOGIN PASSWORD 'local' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE ROLE assetpass_succession_executor LOGIN PASSWORD 'local' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
GRANT CONNECT ON DATABASE assetpass TO assetpass_runtime, assetpass_migrator, assetpass_succession_executor;
ALTER DATABASE assetpass OWNER TO assetpass_migrator;
ALTER SCHEMA public OWNER TO assetpass_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO assetpass_migrator;
```

For an existing local database, transfer the required schema/table ownership to `assetpass_migrator` through a reviewed local-only procedure before applying the protected-boundary migration. Do not use these local credentials or commands as a production runbook.

Inspect pending migrations before applying them:

```bash
npm run migration:show
npm run migration:run
```

Start the API:

```bash
npm run start:dev
```

The API global prefix is `/api/v1`; the default local port is `3001`. The health endpoint is provided by the health module.

### Workspace context selection API

- `POST /api/v1/workspaces/context/select` — select an authorised platform, Individual Workspace or organisation context for the current authenticated session. The request accepts `contextType` and `contextId` (null only for platform context). The backend verifies current authority and records an audit event. Selection follows refresh-token rotation within the same session family; separate login sessions remain independent.

### Individual Workspace lifecycle API

- `POST /api/v1/workspaces/individual/activate` — activate or reactivate the authenticated user's Individual Workspace.
- `POST /api/v1/workspaces/individual/deactivate` — deactivate the authenticated user's Individual Workspace without deleting its workspace record.

Both operations require an authenticated session. The actor is derived from the validated JWT; the API does not accept a client-supplied user ID. Each transition is committed with an audit event. `GET /api/v1/auth/me` and the login identity response include only activated Individual Workspaces in `availableWorkspaces`; `defaultWorkspace` may now be `null`.

### Password recovery and account security API

The Phase 1 password-recovery implementation adds:

- `POST /api/v1/auth/password-reset/request` — always returns the same generic response whether or not the account exists. Requests are throttled by a keyed email hash; an IP throttle is additionally applied only when the source IP is obtained through an explicitly configured trusted proxy chain.
- `POST /api/v1/auth/password-reset/confirm` — consumes a high-entropy, 15-minute, single-use reset token and updates the password atomically.
- `POST /api/v1/auth/change-password` — requires a valid access token, browser origin and CSRF token, and verifies the current password before changing it.

Reset tokens are stored only as SHA-256 hashes. Email reset links carry the one-time token in the URL fragment; the reset page consumes and removes the fragment before submitting the token. Reset requests use HMAC-hashed email identifiers in a short-retention rate-limit event table rather than storing raw email addresses in that table. Successful reset/change revokes all refresh sessions and invalidates outstanding reset tokens. A fresh login is required.

Password recovery does not change account activation, suspension, email verification, membership, workspace or permission state. An account that remains unverified, explicitly rejected, suspended or deactivated remains subject to the ordinary login eligibility checks.

The additive migration `1795000000000-CreatePasswordRecoveryFoundation` creates `password_reset_tokens` and `password_reset_request_events`. It is merged to `development/architecture-alignment` and passed isolated CI migration validation. It has not been applied to production.

### Membership lifecycle and role history API

The DBR-06 implementation adds:

- `GET /api/v1/organizations/:organizationId/members/:membershipId/history` — requires the caller to hold `organization.members.read` within the requested active organization. It returns the stable membership anchor, first `joined_at`, ordered append-only lifecycle events and retained role-assignment history.
- Membership events record creation, invitation, acceptance, activation, suspension, reactivation, rejection, removal, re-invitation and rejoin. The database enforces append-only event history and monotonic event ordering.
- Role assignment rows are never deleted or reactivated. Revocation records actor, timestamp and reason; a partial unique index permits only one active membership/role assignment. A database trigger blocks deletion, assignment identity rewrites and repeated revocation.
- Rejoining a removed member preserves the original membership ID and first `joined_at`, but requires fresh explicit role grants. Suspended memberships retain their grants while authorization remains blocked by membership status.
- Organization and asset permission checks require an active membership, active role, unrevoked assignment, organization-scoped permission and a system role or role owned by the requested organization.

Migration `1795100000000-CreateOrganizationMembershipHistory` is merged to `development/architecture-alignment` and passed isolated CI apply/rollback/reapply plus SQL trigger-behavior tests. The migration preserves existing membership and role-assignment IDs, records only a migration-time baseline, and closes legacy grants only for memberships already removed/rejected. Its rollback guard prevents discarding real membership events or role revocations. It has not been applied to production.

## Validation

```bash
npm run build
npm test -- --runInBand
npm run test:e2e
```

The GitHub Actions workflow validates the backend build, unit tests, HTTP end-to-end suite, and all TypeORM migrations against disposable PostgreSQL 16 services. The migration-validation job provisions three distinct principals (`assetpass_runtime`, `assetpass_migrator`, and `assetpass_succession_executor`), applies the full migration sequence, verifies runtime direct-SQL denial for Global Administrator appointment/owner state, verifies the executor has no direct table access, rolls back the complete migration chain in reverse order, reapplies it, and runs PostgreSQL lifecycle probes. Backend run [46251528184](https://github.com/hlestakovjames/assetpass-backend/actions/runs/46251528184) passed: build, 46 unit suites / 405 tests, 7 HTTP E2E suites / 97 tests, legacy Global Administrator identity/grant continuity, all migration apply/rollback/reapply checks, direct runtime/migrator privilege checks, Asset Manager capacity, asset-registration regression, organization claim atomicity, private-record access lifecycle, and protected Global Administrator routine succession. The asset-registration scenario is regression coverage only and does not expand Phase 1 scope. CI uses disposable PostgreSQL roles; production Neon role creation, ownership transfer and credential configuration remain a separately approved operator action. Run lint separately when changing code; review the current lint script before using it because it applies automatic fixes.

## Platform role hierarchy and migration

The Global Administrator is the highest platform authority and retains all registered platform operational permissions. Existing Platform Owner and Platform Administrator assignments are converted in place to Global Administrator and Central Platform Administrator, respectively. The migration preserves role IDs, user IDs, permission-grant rows, governance ownership references, succession records and audit history. Central Platform Administrators retain only their explicitly assigned platform permissions. Private individual and organisation records remain subject to their separate access and audit policies.

See [Global Administrator Role Migration](docs/global-administrator-role-migration.md). This migration is not applied to production by a code merge; production application requires a separately approved migration window.

## Workspace lifecycle implementation note

See [Individual Workspace Lifecycle](docs/individual-workspace-lifecycle.md) for the persistence model, endpoints, audit behavior and migration-before-deployment requirement.

## Organisation-first onboarding implementation note

See [Organisation-First Onboarding](docs/organization-first-onboarding.md) for the account-free application submission, mandatory representative mailbox verification, restricted evidence session and separate organisation review/claim flow. The verified representative-email proof is reused when that person later creates a central account, so the same mailbox verification activates the account without a second routine approval gate.

## Critical implementation invariants

- Resolve identity, active context, tenant and permissions on the server.
- Do not infer authority from a client-supplied role, workspace ID or navigation state.
- Preserve platform, organisation and individual authorization boundaries.
- Organisation-first onboarding verifies the named representative's mailbox before the application enters organisation review. The application-bound restricted session remains limited to application/evidence operations. Organisation review and the post-review claim invitation govern organisation assurance and membership/authority only; they are not a second generic account-activation gate. When the representative later creates a central identity using the same name and verified email, the backend reuses the verified application proof to activate that account. Do not permit anonymous sensitive administration.
- Account creation must remain separate from Individual Workspace activation. Existing accounts are backfilled as active by the new migration to preserve their current access; accounts registered after the migration are not automatically given an Individual Workspace.
- Asset identity, ownership, management authority, custody, assignment and location are distinct.
- Preserve recipient acknowledgement and atomic completion of custody-changing asset transfers.
- Marketplace commands must not directly mutate authoritative asset ownership/custody tables.
- Keep audit evidence for consequential state changes.
- New individual accounts activate through self-service email verification. An organisation representative's email is verified during the existing organisation onboarding flow; that proof is reused when their central identity is later created. Neither flow requires a second routine Platform Administration account approval. Do not grant protected account access before verification; do not mark an address verified unless verification actually occurred.
- Keep `synchronize: false`; use migrations only.

## Next alignment work

1. Complete CI and review of the Individual Workspace lifecycle and session-scoped context selection.
2. Complete CI and review of the account-free organisation application, representative verification, platform review and post-approval claim-code flow.
3. Complete current-head CI, PostgreSQL migration apply/rollback/reapply checks, and cross-application authentication/security validation for the Phase 1 shared App and Marketplace browser-authentication integration. Do not promote the password-recovery migration or deploy until those checks pass; then continue with private evidence upload/review and multiple-representative authority.
4. Review and apply the Global Administrator role migration only after the full PR chain is merged and the production migration plan is explicitly approved.
5. Platform-managed asset taxonomy and expanded lifecycle APIs.
6. Marketplace domain, public discovery and transaction boundaries.
7. Shared document, workflow, communication, integration and intelligence/security capabilities.

## Source of truth

The expanded product and technical architecture, requirements, API boundaries, data diagrams, decision register and acceptance criteria are maintained in [assetpass-docs](https://github.com/hlestakovjames/assetpass-docs).


## Organisation-first onboarding

Current Phase 1 organization flow: organisation registration intentionally remains a separate account-free application lifecycle; `POST /api/v1/auth/register` accepts individual account creation only. The representative email is verified before the application enters organisation review. If the representative later creates a central identity using the same first/last name and email, the verified application proof is reused to activate the account without a second verification link.

- `POST /api/v1/organizations/onboarding/applications` — public, browser-origin guarded application submission. Does not create a personal account.
- `POST /api/v1/organizations/onboarding/resend-verification` — generic-response verification resend.
- `POST /api/v1/organizations/onboarding/verify-email` — consumes the hashed, single-use representative email token, records the verified mailbox, moves the application from `pending_email_verification` to `submitted_for_review`, updates an existing eligible central identity if one exists, and returns a fresh restricted application session. The organisation record itself is created at application submission and remains `pending_review` until its separate organisation review is complete.
- Existing `/api/v1/platform/organizations/:id/status` review controls approve/reject the organisation. Approval issues a single-use claim invitation and records the reviewer/audit event; the response reports whether email delivery succeeded.
- `GET /api/v1/organizations/onboarding/session` — returns only the application associated with the restricted session; `POST /api/v1/organizations/onboarding/session/close` revokes it. The session uses `X-Organization-Onboarding-Session`, is hash-stored, read-only, two-hour absolute and 30-minute idle.

- `POST /api/v1/organizations/onboarding/claim` — authenticated representative submits the seven-day one-time claim code; successful claim creates the active membership, records the Founding Owner governance appointment, assigns the initial Asset Manager operational role and revokes outstanding onboarding sessions.

Migrations: `1794700000000-CreateOrganizationFirstOnboarding` and `1794800000000-CreateOrganizationOnboardingSessions`; the email-verification enforcement flag is added by `1796800000000-RequireEmailVerificationForNewAccounts`. Apply migrations in timestamp order after their prerequisites.

Representative email verification proves mailbox control only; it is not legal due diligence or proof of authority. The verified application proof is reused for later central-account activation. Evidence upload/review, session recovery, multi-representative authority, requests for information and browser-level full journey testing remain separate release gates. The restricted session permits only application/evidence operations; no arbitrary object references are accepted as evidence.


### Application entitlements and Marketplace representation API — Phase 1 in development

Draft implementation: [PR #25](https://github.com/hlestakovjames/assetpass-backend/pull/25). These routes are not part of the shared integration branch or a production deployment until the PR is reviewed and merged.

- `GET /api/v1/auth/application-entitlements` — return separate App and individual Marketplace entitlement states.
- `POST /api/v1/auth/application-entitlements/marketplace/opt-in` — grant individual Marketplace participation after an explicit acknowledgement.
- `POST /api/v1/auth/application-entitlements/marketplace/revoke` — revoke only individual Marketplace participation; central identity and App access remain unchanged.
- `GET /api/v1/organizations/:organizationId/application-entitlements` — read the organisation's App and Marketplace entitlement state with the dedicated organisation permission.
- `POST /api/v1/organizations/:organizationId/application-entitlements/marketplace/opt-in` and `/revoke` — activate or revoke organisation Marketplace participation. Revocation also revokes current organisation representative grants.
- `POST /api/v1/organizations/:organizationId/marketplace/representatives` and `/representatives/:grantId/revoke` — grant/revoke effective-dated representation for an active member under the dedicated permission.

The additive migration `1795200000000-CreateApplicationEntitlements` creates retained person and organisation application-entitlement grants plus tenant-bound organisation Marketplace representation records. Existing users and organisations receive only the AssetPass App entitlement during backfill; no historical Marketplace consent or representation is fabricated. The permission `organization.marketplace.manage` is granted to the system Organization Owner and Organization Administrator roles.

The backend identity response exposes independent entitlement state and currently valid organisation representation grants. JWT validation enforces verified email for accounts whose `email_verification_required` flag is true and continues to reject explicitly rejected, suspended or deactivated accounts. Legacy `pending_review` approval status is not a generic account-activation gate. Marketplace login authenticates the central identity but does not itself grant participant entitlement, organisation representation or seller/listing authority.

Representation is not legal ownership, asset management, physical custody or asset-specific listing/sale authority. All mutating browser-facing routes use the existing authenticated session and CSRF protections. Migration apply/rollback/reapply, backend tests and client integration remain pending CI/review. Do not apply this migration to production before the separate release approval.


### Personal profile management — Phase 1 implementation branch

The authenticated central identity can update its own personal profile through:

- `PATCH /api/v1/auth/profile` — requires the current JWT access token and the browser CSRF cookie/header pair. The target user is derived only from the authenticated session; no user ID is accepted from the request body.
- `GET /api/v1/auth/me` — remains the read path and returns the current server-resolved identity, including profile fields.

The update contract accepts first/middle/last name, primary/alternative phone, ISO two-letter country code, county/city legacy text, physical/postal address, occupation and preferred contact method. It rejects unknown/protected fields such as email, account status, approval status, user ID, entitlements and profile-photo URL. A complete valid profile is required when a legacy account has no profile row. Names are normalized and the central `users.full_name` value is kept consistent with the profile name.

Profile writes and the `user.profile.updated` audit event are committed in one database transaction. Audit metadata contains changed field names only, not the submitted personal values. Existing profile-photo references are preserved; photo upload is deliberately outside this endpoint pending the private storage and malware-scanning workstream.

The implementation is on draft branch `feat/phase-1-general-profile-management`; it is not merged or deployed. The App profile editor uses the authenticated App BFF and refreshes the central identity after saving. County/city remain legacy text values for this slice; the next location workstream will replace them with relational country → administrative region → city references and migrate existing values safely.


### Independent App and Marketplace registration channels

The current implementation is being consolidated on `feat/phase-1-registration-email-verification`, based on the latest `main` branch. Older stacked registration drafts (including PRs #26, #32 and #33) are historical context and are not the active integration target for this work.

- `POST /api/v1/auth/register` does not accept a client-selected application channel. The backend derives the source from the validated browser `Origin`.
- App-origin individual registration grants only the `assetpass_app` entitlement.
- Marketplace-origin individual registration requires separate Marketplace terms acceptance and explicit Marketplace participation acknowledgement, then grants only the `marketplace` entitlement.
- Marketplace consent is stored as distinct `user_consents` records for Marketplace terms and Marketplace participation, with version and source.
- Both channels create the same central identity. New individual accounts remain inactive until their email is verified; successful verification activates the account automatically. The registering channel is derived from the trusted browser Origin, and only the relevant App or Marketplace entitlement is granted.
- Organisation onboarding uses the same trusted-origin mapping. App-origin applications grant organisation App only; Marketplace-origin applications require Marketplace terms and participation acknowledgement and grant organisation Marketplace only. The existing account-free organisation application flow is preserved: it records the named representative and verifies that mailbox before review. If the representative later creates a central identity with the same name and email, the verified application proof is reused to activate the account without sending a second verification link.

Configure `MARKETPLACE_ORIGIN` to the exact Marketplace browser origin when `TRUSTED_ORIGINS` contains multiple non-App origins. The value must also be included in `TRUSTED_ORIGINS`; production requires HTTPS. The backend rejects ambiguous origin mappings. No production environment value is changed by these PRs.

### Application entitlements and Marketplace representation API — Phase 1 in development

Draft implementation: [PR #25](https://github.com/hlestakovjames/assetpass-backend/pull/25). These routes are not part of the shared integration branch or a production deployment until the PR is reviewed and merged.

- `GET /api/v1/auth/application-entitlements` — return separate App and individual Marketplace entitlement states.
- `POST /api/v1/auth/application-entitlements/marketplace/opt-in` — grant individual Marketplace participation after an explicit acknowledgement.
- `POST /api/v1/auth/application-entitlements/marketplace/revoke` — revoke only individual Marketplace participation; central identity and App access remain unchanged.
- `GET /api/v1/organizations/:organizationId/application-entitlements` — read the organisation's App and Marketplace entitlement state with the dedicated organisation permission.
- `POST /api/v1/organizations/:organizationId/application-entitlements/marketplace/opt-in` and `/revoke` — activate or revoke organisation Marketplace participation. Revocation also revokes current organisation representative grants.
- `POST /api/v1/organizations/:organizationId/marketplace/representatives` and `/representatives/:grantId/revoke` — grant/revoke effective-dated representation for an active member under the dedicated permission.

The additive migration `1795200000000-CreateApplicationEntitlements` creates retained person and organisation application-entitlement grants plus tenant-bound organisation Marketplace representation records. Existing users and organisations receive only the AssetPass App entitlement during backfill; no historical Marketplace consent or representation is fabricated. The permission `organization.marketplace.manage` is granted to the system Organization Owner and Organization Administrator roles.

The backend identity response exposes independent entitlement state and currently valid organisation representation grants. JWT validation enforces verified email for accounts whose `email_verification_required` flag is true and continues to reject explicitly rejected, suspended or deactivated accounts. Legacy `pending_review` approval status is not a generic account-activation gate. Marketplace login authenticates the central identity but does not itself grant participant entitlement, organisation representation or seller/listing authority.

Representation is not legal ownership, asset management, physical custody or asset-specific listing/sale authority. All mutating browser-facing routes use the existing authenticated session and CSRF protections. Migration apply/rollback/reapply, backend tests and client integration remain pending CI/review. Do not apply this migration to production before the separate release approval.

### Organisation Marketplace participation and representation API

The organisation Marketplace participation foundation uses the dedicated `organization.marketplace.manage` permission, assigned to active Organisation Owner and Organisation Administrator roles.

- `GET /api/v1/organizations/:organizationId/marketplace/participation` — returns current organisation Marketplace entitlement, representative grant history, current server-evaluated representative eligibility and shared consent history.
- `POST /api/v1/organizations/:organizationId/application-entitlements/marketplace/opt-in` — requires `acknowledgementAccepted: true` and the current `consentVersion`; the backend derives the originating application from the validated browser Origin.
- `POST /api/v1/organizations/:organizationId/application-entitlements/marketplace/revoke` — requires a reason; revokes the organisation Marketplace entitlement and all active representative grants without changing App access or organisation membership.
- `POST /api/v1/organizations/:organizationId/marketplace/representatives` — grants an approved, active organisation member effective-dated representation with an authority basis/reference and optional expiry.
- `POST /api/v1/organizations/:organizationId/marketplace/representatives/:grantId/revoke` — revokes a representation grant with a reason.

The draft backend PR #31 adds the append-only `organization_marketplace_consents` table. Each consent event records the actor, organisation, entitlement, trusted-origin-derived application, exact authorising membership/role, versioned notice snapshot, action and timestamp; opt-out events also record the reason. A composite foreign key binds the authorising membership to the actor and organisation. Consent events and entitlement changes are transactional. The database rejects UPDATE/DELETE of consent history.

Representative grants do not confer seller, listing, ownership, disposal, transaction-signing or custody authority. Each consequential asset/Marketplace action must perform its own authorization check. App and Marketplace read the same server-side consent history but retain separate host-only sessions; no cross-origin token transfer is involved.

### Membership lifecycle and role history API

The DBR-06 implementation adds:

- `GET /api/v1/organizations/:organizationId/members/:membershipId/history` — requires the caller to hold `organization.members.read` within the requested active organization. It returns the stable membership anchor, first `joined_at`, ordered append-only lifecycle events and retained role-assignment history.
- Membership events record creation, invitation, acceptance, activation, suspension, reactivation, rejection, removal, re-invitation and rejoin. The database enforces append-only event history and monotonic event ordering.
- Role assignment rows are never deleted or reactivated. Revocation records actor, timestamp and reason; a partial unique index permits only one active membership/role assignment. A database trigger blocks deletion, assignment identity rewrites and repeated revocation.
- Rejoining a removed member preserves the original membership ID and first `joined_at`, but requires fresh explicit role grants. Suspended memberships retain their grants while authorization remains blocked by membership status.
- Organization and asset permission checks require an active membership, active role, unrevoked assignment, organization-scoped permission and a system role or role owned by the requested organization.

Migration `1795100000000-CreateOrganizationMembershipHistory` is merged to `development/architecture-alignment` and passed isolated CI apply/rollback/reapply plus SQL trigger-behavior tests. The migration preserves existing membership and role-assignment IDs, records only a migration-time baseline, and closes legacy grants only for memberships already removed/rejected. Its rollback guard prevents discarding real membership events or role revocations. It has not been applied to production.

## Validation

```bash
npm run build
npm test -- --runInBand
npm run test:e2e
```

The GitHub Actions workflow validates the backend build, unit tests, HTTP end-to-end suite, and all TypeORM migrations against disposable PostgreSQL 16 services. The migration-validation job applies the full sequence, tests the membership event/role-assignment database guards, rolls back the five latest additive foundations in reverse order, reapplies them and verifies the final migration state. Phase 1 DBR-06 integration validation: 26 unit-test suites / 179 tests passed, 3 HTTP E2E suites / 35 tests passed, build passed, migration apply/rollback/reapply and SQL guard checks passed. [Successful backend CI run #445](https://github.com/hlestakovjames/assetpass-backend/actions/runs/46096402182). Run lint separately when changing code; review the current lint script before using it because it applies automatic fixes.

## Platform role hierarchy and migration

The Global Administrator is the highest platform authority and retains all registered platform operational permissions. Existing Platform Owner and Platform Administrator assignments are converted in place to Global Administrator and Central Platform Administrator, respectively. The migration preserves role IDs, user IDs, permission-grant rows, governance ownership references, succession records and audit history. Central Platform Administrators retain only their explicitly assigned platform permissions. Private individual and organisation records remain subject to their separate access and audit policies.

See [Global Administrator Role Migration](docs/global-administrator-role-migration.md). This migration is not applied to production by a code merge; production application requires a separately approved migration window.

## Workspace lifecycle implementation note

See [Individual Workspace Lifecycle](docs/individual-workspace-lifecycle.md) for the persistence model, endpoints, audit behavior and migration-before-deployment requirement.

## Organisation-first onboarding implementation note

See [Organisation-First Onboarding](docs/organization-first-onboarding.md) for the account-free application, mandatory representative verification, restricted session, separate organisation review/claim flow, verified-proof reuse, migration order and guarded rollback behavior.

## Critical implementation invariants

- Resolve identity, active context, tenant and permissions on the server.
- Do not infer authority from a client-supplied role, workspace ID or navigation state.
- Preserve platform, organisation and individual authorization boundaries.
- Organisation-first onboarding must verify an attributable human representative before platform review. The current implementation creates the organisation application before email verification, keeps it pending until the representative verifies their mailbox, and issues a restricted application/evidence session. A separate post-approval claim invitation still governs organisation membership. Do not permit anonymous sensitive administration.
- Account creation must remain separate from Individual Workspace activation. Existing accounts are backfilled as active by the new migration to preserve their current access; accounts registered after the migration are not automatically given an Individual Workspace.
- Asset identity, ownership, management authority, custody, assignment and location are distinct.
- Preserve recipient acknowledgement and atomic completion of custody-changing asset transfers.
- Marketplace commands must not directly mutate authoritative asset ownership/custody tables.
- Keep audit evidence for consequential state changes.
- Keep `synchronize: false`; use migrations only.

## Next alignment work

1. Complete CI and review of the Individual Workspace lifecycle and session-scoped context selection.
2. Complete CI and review of the account-free organisation application, representative verification, platform review and post-approval claim-code flow.
3. Complete current-head CI, PostgreSQL migration apply/rollback/reapply checks, and cross-application authentication/security validation for the Phase 1 shared App and Marketplace browser-authentication integration. Do not promote the password-recovery migration or deploy until those checks pass; then continue with private evidence upload/review and multiple-representative authority.
4. Review and apply the Global Administrator role migration only after the full PR chain is merged and the production migration plan is explicitly approved.
5. Platform-managed asset taxonomy and expanded lifecycle APIs.
6. Marketplace domain, public discovery and transaction boundaries.
7. Shared document, workflow, communication, integration and intelligence/security capabilities.

## Source of truth

The expanded product and technical architecture, requirements, API boundaries, data diagrams, decision register and acceptance criteria are maintained in [assetpass-docs](https://github.com/hlestakovjames/assetpass-docs).


## Organisation-first onboarding

Organisation registration is now a separate lifecycle; `POST /api/v1/auth/register` rejects `accountType=organization` while individual account registration remains unchanged.

- `POST /api/v1/organizations/onboarding/applications` — public, browser-origin guarded application submission. Does not create a personal account.
- `POST /api/v1/organizations/onboarding/resend-verification` — generic-response verification resend.
- `POST /api/v1/organizations/onboarding/verify-email` — consumes the hashed, single-use representative email token, records the verified mailbox, moves the application from `pending_email_verification` to `submitted_for_review`, updates an existing eligible central identity if one exists, and returns a fresh restricted application session. The organisation record itself is created at application submission and remains `pending_review` until its separate organisation review is complete.
- Existing `/api/v1/platform/organizations/:id/status` review controls approve/reject the organisation. Approval issues a single-use claim invitation and records the reviewer/audit event; the response reports whether email delivery succeeded.
- `GET /api/v1/organizations/onboarding/session` — returns only the application associated with the restricted session; `POST /api/v1/organizations/onboarding/session/close` revokes it. The session uses `X-Organization-Onboarding-Session`, is hash-stored, read-only, two-hour absolute and 30-minute idle.

- `POST /api/v1/organizations/onboarding/claim` — authenticated representative submits the seven-day one-time claim code; successful claim creates the active membership, assigns `organization_owner` and revokes outstanding onboarding sessions.

Migrations: `1794700000000-CreateOrganizationFirstOnboarding` and `1794800000000-CreateOrganizationOnboardingSessions`. Apply after migrations `1794500000000` and `1794600000000`.

Representative email verification proves mailbox control only; it is not legal due diligence or proof of authority. The verified application proof is reused for later central-account activation. Evidence upload/review, session recovery, multi-representative authority, requests for information and browser-level full journey testing remain separate release gates. The restricted session permits only application/evidence operations; no arbitrary object references are accepted as evidence.


### Application entitlements and Marketplace representation API — Phase 1 in development

Draft implementation: [PR #25](https://github.com/hlestakovjames/assetpass-backend/pull/25). These routes are not part of the shared integration branch or a production deployment until the PR is reviewed and merged.

- `GET /api/v1/auth/application-entitlements` — return separate App and individual Marketplace entitlement states.
- `POST /api/v1/auth/application-entitlements/marketplace/opt-in` — grant individual Marketplace participation after an explicit acknowledgement.
- `POST /api/v1/auth/application-entitlements/marketplace/revoke` — revoke only individual Marketplace participation; central identity and App access remain unchanged.
- `GET /api/v1/organizations/:organizationId/application-entitlements` — read the organisation's App and Marketplace entitlement state with the dedicated organisation permission.
- `POST /api/v1/organizations/:organizationId/application-entitlements/marketplace/opt-in` and `/revoke` — activate or revoke organisation Marketplace participation. Revocation also revokes current organisation representative grants.
- `POST /api/v1/organizations/:organizationId/marketplace/representatives` and `/representatives/:grantId/revoke` — grant/revoke effective-dated representation for an active member under the dedicated permission.

The additive migration `1795200000000-CreateApplicationEntitlements` creates retained person and organisation application-entitlement grants plus tenant-bound organisation Marketplace representation records. Existing users and organisations receive only the AssetPass App entitlement during backfill; no historical Marketplace consent or representation is fabricated. The permission `organization.marketplace.manage` is granted to the system Organization Owner and Organization Administrator roles.

The backend identity response exposes independent entitlement state and currently valid organisation representation grants. JWT validation enforces verified email for accounts whose `email_verification_required` flag is true and continues to reject explicitly rejected, suspended or deactivated accounts. Legacy `pending_review` approval status is not a generic account-activation gate. Marketplace login authenticates the central identity but does not itself grant participant entitlement, organisation representation or seller/listing authority.

Representation is not legal ownership, asset management, physical custody or asset-specific listing/sale authority. All mutating browser-facing routes use the existing authenticated session and CSRF protections. Migration apply/rollback/reapply, backend tests and client integration remain pending CI/review. Do not apply this migration to production before the separate release approval.

### Relational location references — Phase 1 implementation branch

Migration `1795500000000-CreateGeographicReferenceData` introduces `countries`, `administrative_regions` and `cities`. User profiles, organizations and organization-first onboarding applications retain their legacy `county`/`city` display values while gaining `region_id` and `city_id` foreign keys. Composite constraints prevent a selected city from belonging to a different country or selected region.

The migration backfills country, region and city references from existing profile, organization and onboarding data before adding foreign keys. It seeds Kenya's 47 counties as curated/verified regions, plus the 47 official county-government physical locations (city/urban-area entries) from the Third Schedule of the County Governments Act, marked verified. Other country/region/city selections are created on demand as unverified reference rows (`source=registration_input`); this preserves international registration without treating a user-entered location as verified administrative data. Existing registration selectors remain the source of user-facing country/region/city suggestions in this slice; their provider and legal/data provenance remain part of the Phase 1 legal/privacy review.

The read-only reference endpoints are:
- `GET /api/v1/locations/countries`
- `GET /api/v1/locations/countries/:countryCode/regions`
- `GET /api/v1/locations/regions/:regionId/cities`
- `GET /api/v1/locations/countries/:countryCode/cities` (cities without a selected region)

Registration, organization-first onboarding, direct organization registration and profile updates resolve the selected names inside their existing database transaction. They persist stable reference IDs while retaining legacy labels for compatibility. The relational location-reference schema, migration and read-only Locations API are present in the backend mainline. Kenya's 47 counties are seeded as verified administrative regions, with verified county-government physical-location entries; other user-entered international locations remain unverified until curated. The public read-only endpoints expose verified records only. The Marketplace consumes the verified Kenyan region endpoint for its location dropdown. This documentation describes the merged source state; it does not assert that a production migration or deployment has been executed.


## Platform user directory and approval policy

The Global User Management API is a read-only directory protected by the purpose-bound platform user-directory grant. The generic `PATCH /api/v1/platform/users/:userId/approval` endpoint has been removed. New registrations activate through email verification; there is no routine Platform Administration approval gate. The legacy `platform.users.approve` permission key remains in the permission catalogue only for compatibility with already-applied migrations, is excluded from delegated role ceilings and has no active route. Platform role candidate/assignment operations require an active, email-verified, non-deactivated account. Organisation review remains a separate organisation-assurance process.

## Marketplace administration authorization — Phase 3 in development
The backend establishes a distinct Marketplace control-plane permission boundary so the Global Administrator can administer both AssetPass App and Marketplace without broadening existing delegated platform roles.

- `PermissionScope.MARKETPLACE` and the `marketplace.*` namespace are separate from `platform`, `organization` and `personal` permissions.
- Migrations `1796900000000-ExpandPermissionScopeForMarketplace` and `1797000000000-RegisterMarketplaceAdministrationPermissions` add the constrained Marketplace scope and initial Marketplace administration permission catalogue.
- `MarketplacePermissionGuard` and `RequireMarketplacePermission` require an active Global Administrator appointment and a registered Marketplace-scoped permission.
- The existing `platform.marketplace.moderate` permission and all existing platform role ceilings remain unchanged. A delegated platform grant cannot satisfy a Marketplace-scope check.
- The future Marketplace Administrator is a separate Marketplace-only appointment planned for Part 4. It is not a Platform Role and will not gain AssetPass App or platform-governance access.
- Marketplace permissions do not grant unrestricted private-record access, organization governance, seller authority, legal ownership or asset custody.

This Part 3 foundation adds the scope, catalogue and Global Administrator authorization guard. It does not claim Marketplace operational administration endpoints or a user-facing administration console are complete; those are later roadmap parts. The reconciled implementation head `c675d14569315099bb057f38245e6fecfa9f580f` passed backend build, 50 unit-test suites / 469 tests, 7 E2E suites / 97 tests, and PostgreSQL migration apply/rollback/reapplication with downstream database validation (run [46848335721](https://github.com/hlestakovjames/assetpass-backend/actions/runs/46848335721)). The existing `platform_audit_logs` record model remains available; Part 3 adds no Marketplace operational mutation endpoints, so Marketplace-specific audit writes will be required alongside the corresponding operational actions in later parts, not represented as already implemented here. No production migration, environment, credential or DNS change is included.


## Marketplace Administrator appointments — Part 4 in development

The Global Administrator can appoint a separate Marketplace Administrator through the backend control plane. Marketplace Administrator appointments are not Platform Roles and do not grant App administration, platform governance, organisation governance, seller authority, ownership or custody.

- Migration `1797100000000-CreateMarketplaceAdministratorAppointments` creates a dedicated appointment ledger and a separate Marketplace-permission grant table. Active appointments are unique per user; revoked appointments and permission history remain recorded.
- The assignment, permission replacement and revocation APIs are under `/api/v1/platform/marketplace-administrators`. They require the active Global Administrator, a registered `marketplace.settings.manage` permission, JWT authentication and CSRF protection for mutations.
- Candidates must be active, email-verified and non-deactivated. The Global Administrator selects an explicit non-empty subset of Marketplace-scoped permissions; no permission is silently inherited from a Platform Role.
- Each appointment, permission replacement and revocation writes a corresponding `platform_audit_logs` event in the same database transaction. Audit metadata contains target identity and permission keys, not private evidence or credentials.
- `MarketplacePermissionGuard` now permits the Global Administrator across the registered Marketplace permission catalogue, or a currently appointed Marketplace Administrator only when that appointment has the exact requested permission. Platform-role grants remain ineligible.

This is a backend API slice only. The App-side Global Administrator management interface and Marketplace operational workflows remain separate follow-on integration work; no production migration, merge or deployment is included.

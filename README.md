# AssetPass Backend

**Repository:** `hlestakovjames/assetpass-backend`  
**Responsibility:** Shared AssetPass API, central identity, authentication, authorization, persistence and domain services.  
**Source baseline:** `main` at `2f3c88f3c05e1f2e844fa4419ec92bf045a03ae0` (4 December 2026).  
**Implementation status:** Implemented foundation with clearly bounded target and incomplete domains. A route, entity or migration alone does not mean an end-to-end product capability is complete.

## Architecture and technology

The backend is a NestJS modular application using TypeORM and PostgreSQL. The target direction is a domain-oriented modular monolith with explicit domain ownership; do not split services or replace TypeORM without a reviewed architecture decision and migration plan.

- Node.js 22
- NestJS 11
- TypeScript
- TypeORM 0.3.31
- PostgreSQL
- Argon2 password hashing
- JWT access tokens and rotating, database-backed refresh sessions
- Jest, Supertest and PostgreSQL-backed migration validation

The API prefix is `/api/v1`. TypeORM schema synchronization and automatic migration execution are disabled. Schema changes must be delivered through reviewed migrations.

## Implemented source areas

- **Identity and authentication:** central user identity, profile and consent persistence; registration, login, email verification, access tokens, refresh-session rotation, logout/logout-all, password recovery/change, profile update, browser-Origin and CSRF guards.
- **Application access:** independent App and Marketplace entitlements and Marketplace participation consent. Registration source is derived from the validated browser Origin, not a client-supplied channel field.
- **Organisation governance:** organisation-first onboarding sessions, representative email verification, private evidence metadata/storage boundaries, review and claim flow, memberships, invitations/rejoin, role assignment, append-only membership history, organisation profile and Marketplace participation/representation.
- **Geographic references:** country, administrative-region and city reference data with verified-only lookup endpoints and legacy display-value compatibility.
- **Platform governance:** Global Administrator and Central Platform Administrator role hierarchy, protected governance state, succession workflow and purpose-bound sensitive access.
- **Marketplace administration foundation:** Marketplace-scoped permission catalogue, separate Marketplace Administrator appointment/permission records, control-plane management controller and exact-permission guard. The current `/auth/me` identity response does not yet expose a `marketplacePermissions` claim, so frontend Marketplace Administrator navigation must remain gated until the identity/UI integration is complete.
- **Workspaces:** explicit Individual Workspace activation/deactivation, session-scoped workspace context and server-side active-workspace enforcement.
- **Assets:** asset-party, ownership and asset-registration foundation. Full asset lifecycle, scanning, custody/transfer and later Marketplace exchange workflows are not complete merely because foundational entities or routes exist.
- **Audit and health:** platform audit records and liveness/readiness endpoints.
- **Database:** 37 TypeORM migration source files on the inspected `main`, through `1797100000000-CreateMarketplaceAdministratorAppointments`. This is a source inventory, not proof that every database environment has applied every migration.

## Registration activation policy

Email verification is the single routine account-activation gate for new individual and organisation registrations across App and Marketplace. A second generic Platform Administration approval is not required for personal account activation. Organisation review, legal/identity assurance, representative authority, membership, application entitlements and privileged role appointments remain separate controls.

The product owner confirmed on 4 December 2026 that a production verification email was received, its activation link succeeded, and registration and login worked. This is owner-run live acceptance, distinct from automated CI. Recheck live delivery after material changes to the email provider, sender, DNS, templates, trusted origins or deployment.

The migration `1796800000000-RequireEmailVerificationForNewAccounts` adds `users.email_verification_required`. New registrations require verification; existing verified accounts are preserved; existing unverified accounts retain the separate impact-review treatment. Do not broaden enforcement to legacy unverified accounts without an explicit review.

## Authentication and session contract

The backend is authoritative for account state, session state, identity resolution, entitlements, memberships and permissions.

Relevant implemented routes include:

- `POST /api/v1/auth/register` — registration channel is derived from validated browser Origin.
- `POST /api/v1/auth/verify-email` and `POST /api/v1/auth/resend-verification`.
- `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`, `POST /api/v1/auth/logout-all`.
- `PATCH /api/v1/auth/profile`, `POST /api/v1/auth/change-password`.
- `POST /api/v1/auth/password-reset/request` and `POST /api/v1/auth/password-reset/confirm`.
- `GET /api/v1/auth/sessions` and `DELETE /api/v1/auth/sessions/:sessionId` — authenticated session inventory and individual session-family revocation; revocation is audited.

App, Marketplace and Account Center use separate host-only browser sessions. Refresh credentials are HttpOnly cookies; access tokens are held in memory by browser clients. Browser-facing mutations retain exact-Origin and CSRF protections. Do not widen refresh-cookie scope to the parent domain or introduce ad hoc cross-origin token transfer.

## PostgreSQL principals and protected governance

The application uses three distinct database principals:

- `DATABASE_URL` — runtime role `assetpass_runtime`; ordinary application queries and writes.
- `MIGRATION_DATABASE_URL` — `assetpass_migrator`; TypeORM migrations and the one-time bootstrap CLI only. Never configure it in the deployed API runtime.
- `SUCCESSION_DATABASE_URL` — `assetpass_succession_executor`; execute-only access to narrowly scoped succession functions, with no direct table read/write grants.

The protected governance migration and database triggers prevent direct runtime writes to protected Global Administrator governance/succession state. Never grant the runtime or succession executor membership in `assetpass_migrator`. Do not rerun the one-time bootstrap against an existing installation or recreate/replace the existing Global Administrator account.

Global Administrator is the highest platform RBAC role. Platform Owner is the ownership description/title associated with that top authority, not a separate RBAC role. Central Platform Administrators receive only explicit grants within their hard permission ceiling. Marketplace Administrator is a separate Marketplace-scoped appointment; it does not grant platform or organisation authority.

## Environment configuration

Copy `.env.example` to a local `.env` and provide local-only values.

| Variable | Purpose |
|---|---|
| `PORT` | Local API port (default 3001) |
| `DATABASE_URL` | Runtime PostgreSQL connection |
| `MIGRATION_DATABASE_URL` | Migration/bootstrap-only connection |
| `SUCCESSION_DATABASE_URL` | Restricted succession executor connection |
| `DB_SSL`, `DB_SSL_REJECT_UNAUTHORIZED` | PostgreSQL TLS behavior |
| `JWT_ACCESS_SECRET`, `JWT_ACCESS_ISSUER`, `JWT_ACCESS_AUDIENCE`, `JWT_ACCESS_TTL_SECONDS` | Access-token configuration |
| `REFRESH_TOKEN_TTL_DAYS` | Refresh-session lifetime |
| `APP_ORIGIN` | Canonical authenticated App origin |
| `TRUSTED_ORIGINS` | Exact browser origins allowed to use cookie-authenticated routes |
| `MARKETPLACE_ORIGIN` | Exact Marketplace origin when explicitly configured |
| `TRUST_PROXY_HOPS` | Set only to the verified reverse-proxy hop count |
| `EMAIL_PROVIDER`, `BREVO_API_KEY`, `BREVO_SENDER_NAME`, `BREVO_SENDER_EMAIL` | Brevo transactional email delivery; credentials remain in deployment secrets |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional Resend provider configuration when `EMAIL_PROVIDER=resend` |
| `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `ASSET_EVIDENCE_BUCKET` | Private S3-compatible organisation-evidence storage |

Use the exact App and Marketplace origins in the backend trusted-origin configuration. `MARKETPLACE_ORIGIN` must also appear in `TRUSTED_ORIGINS`. Never expose backend origins, migration credentials, succession credentials or storage secrets in browser bundles or public pages. Production values are not supplied by this repository.

## Local development

Requirements: Node.js 22+, npm and PostgreSQL.

```bash
npm ci
cp .env.example .env
npm run start:dev
```

Useful commands:

```bash
npm run build
npm run lint
npm test
npm run test:e2e
npm run migration:show
```

Migration commands are available for controlled local/CI use:

```bash
npm run migration:run
npm run migration:revert
```

Do not run migration commands against production without the separately approved backup, migration-window and operator procedure. Review the current lint script before use; it applies automatic fixes.

## Validation and deployment boundary

Backend CI runs build, unit tests, HTTP E2E tests and PostgreSQL migration apply/rollback/reapply validation using disposable database services and distinct principals. A successful CI run is not a production migration or deployment.

This README describes the inspected source baseline. It does not assert that Vercel deployment, production environment variables, database migration state, storage CORS, malware scanning, backups or live API health were re-verified on 4 December. Verify those independently before a release.

## Documentation and ownership

- [Central AssetPass documentation](https://github.com/hlestakovjames/assetpass-docs) — requirements, approved six-phase roadmap, architecture, role/permission matrix, API contracts, ERDs and acceptance criteria.
- [Identity, organisation and access model](docs/identity-organization-access-model.md) — current backend implementation guide.
- [Global Administrator role migration](docs/global-administrator-role-migration.md) — role mapping, preservation invariants and production migration boundary.
- [Organisation-first onboarding](docs/organization-first-onboarding.md) — account-free application, representative verification, restricted evidence session, review and claim.
- [Individual Workspace lifecycle](docs/individual-workspace-lifecycle.md) — activation, deactivation and session context behavior.
- [Email delivery and verification](https://github.com/hlestakovjames/assetpass-docs/blob/main/registration/email-delivery-and-verification.md) — sender, DNS and live acceptance guidance.

Keep the owner-approved six-phase delivery model authoritative. Phase 1 is Identity and Organisational Management; do not promote Phase 2 asset lifecycle work into Phase 1 merely because foundational asset code exists. Update relevant architecture, contracts, migrations/ERDs, tests, security notes and this README in the same delivery unit whenever source behavior changes.

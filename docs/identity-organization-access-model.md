# Identity, Organisation and Access Model

**Status:** Source-aligned implementation guide for backend `main` (4 December 2026).  
**Authority:** Backend source, TypeORM migrations, approved AssetPass requirements and the central role/permission matrix. This document describes implemented foundations and keeps target-only capabilities explicit.

## Identity model

A human has one central AssetPass user identity across the App, Marketplace and Account Center. Product participation is represented through independent application entitlements and product-specific consent; it does not create duplicate user/password stores.

An organisation is an independent principal. A person's membership, organisational role, representative grant, platform appointment and Marketplace appointment are separate relationships with different scopes. A role label or membership alone is not proof of authority for a consequential action.

## Registration and activation

- The shared `POST /api/v1/auth/register` endpoint derives the source application from the validated browser `Origin`. The request body cannot choose or spoof the App/Marketplace registration channel.
- New individual registrations use the central identity service and require email verification before protected account access is activated. Marketplace registration may grant Marketplace entitlement according to the source application policy; App entitlement is not inferred from Marketplace login.
- Organisation-first Marketplace onboarding is separate from individual account creation. The application can be submitted without first creating a personal AssetPass account. The named representative's mailbox must be verified before organisation review; this proves mailbox control only.
- Organisation review, evidence assessment, organisation status, representative authority, membership and product entitlements remain separate controls. Approval or mailbox verification must not be described as automatic legal verification or automatic unrestricted workspace access.
- The verified representative-email proof can be reused when the same named representative later creates a central account with the same verified email, subject to the implemented matching rules.
- Existing unverified accounts retain the migration/backfill behavior documented in the registration policy. Do not extend enforcement to them without the required impact review.

## Organisation onboarding and access

Backend source includes:
- controlled type-first organisation registration rules and server-side validation;
- account-free organisation onboarding sessions with scoped, expiring access;
- private evidence metadata and upload/download boundaries;
- organisation review and post-approval claim/linking controls;
- organisation memberships, invitations, rejoin and role assignment;
- append-only membership lifecycle history;
- relational country/region/city reference data;
- organisation Marketplace participation consent and representative grants.

Organisation workspace availability is based on current organisation status, membership state and effective permissions. A claim or application session does not itself grant membership or operational permissions. Organisation permission checks must remain scoped to the selected organisation and action.

## Platform and Marketplace authority

- **Global Administrator** is the highest platform RBAC role and retains all registered platform-scoped operational permissions.
- **Platform Owner** is the ownership description/title associated with that top authority, not a separate operational RBAC role.
- **Central Platform Administrator** is a delegated platform appointment with individually granted permissions and a hard permission ceiling.
- **Marketplace Administrator** is a separate Marketplace-scoped appointment with explicit Marketplace permission grants. It is not a Platform Role or organisation role.
- Backend `main` contains the Marketplace permission scope/catalogue, appointment and permission entities, appointment-management controller and exact-permission guard. The current identity-resolution response does not yet expose a `marketplacePermissions` claim, so frontend navigation must not infer or fabricate Marketplace Administrator access.
- Founding Owner is not a platform operational role and must not be conflated with Global Administrator.

Platform-wide authority does not grant unrestricted access to private organisation or personal records. Sensitive directory/evidence access remains separately purpose-bound, resource-scoped and audited.

## API and source ownership

The controllers and services are the executable contract. Relevant source locations include:

- `src/auth/controllers/auth.controller.ts` — registration, email verification, login, profile, password and session routes.
- `src/auth/registration.service.ts` and `src/auth/identity-resolution.service.ts` — registration policy and resolved identity/context.
- `src/organizations/organization-onboarding.controller.ts` — restricted organisation onboarding session operations.
- `src/organizations/organizations.controller.ts` and `src/organizations/platform-organizations.controller.ts` — organisation and platform review operations.
- `src/access-control/marketplace-administrators.controller.ts` — Global Administrator control-plane management of Marketplace Administrator appointments and grants.
- `src/access-control/marketplace-permission.guard.ts` — exact Marketplace permission enforcement.
- `src/database/migrations/` — authoritative migration history.

Do not copy a route from an architecture proposal into this implementation guide unless it exists in the current controller source. Use the central API catalogue for target contracts and label proposals as such.

## Security invariants

- Password hashes, refresh tokens and token hashes are never returned by identity or directory APIs.
- Refresh sessions are host-only, rotated, revocable and protected by browser-Origin/CSRF controls.
- The App, Marketplace and Account Center maintain separate browser session families; no shared parent-domain refresh cookie or ad hoc token transfer is permitted.
- Email verification proves mailbox control only.
- Membership, employment, custody, possession, application entitlement and organisation representation are not interchangeable.
- Platform and Marketplace permission scopes are distinct; Marketplace permissions do not grant App/platform authority.
- Private identity, organisation and evidence records require the applicable permission and purpose-bound sensitive-access grant.
- TypeORM schema synchronization remains disabled. Schema changes are migration-only and require reviewed, additive migrations.
- Do not rerun the one-time Global Administrator bootstrap against an existing installation.

## Source and release status

Backend `main` contains 37 TypeORM migration files as of 4 December 2026. That source inventory is not proof that every environment has applied every migration. Production migration state, Vercel deployment, environment variables and live browser behavior must be verified separately.

The owner confirmed live verification-email receipt, activation-link consumption, registration and login on 4 December 2026. Automated CI remains separate evidence and does not replace a live acceptance check after provider or deployment changes.

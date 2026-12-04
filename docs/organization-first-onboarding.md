# Organisation-First Onboarding — Backend Implementation

**Status:** Account-free organisation-first onboarding foundation implemented on backend `main`; production migration and deployment state are separate release checks.  
**Migrations:** `1794700000000-CreateOrganizationFirstOnboarding`, `1794800000000-CreateOrganizationOnboardingSessions`.  
**Production:** Not deployed by this change. Review and apply migrations only under the separately authorised release procedure.

## Implemented lifecycle

1. A representative submits an organisation application without creating an AssetPass account.
2. The application records organisation details, representative identity/contact, authority declaration, privacy acknowledgement and a hashed single-use verification token.
3. The representative verifies mailbox control using the 24-hour token.
4. Verification creates an organisation with `created_by_user_id = NULL` and `pending_review` status, and issues a separate application-bound read-only onboarding session.
5. Platform review approves, rejects or suspends the organisation.
6. Approval issues a separate seven-day one-time claim invitation to the representative email.
7. The representative authenticates with an active account whose email matches the representative address and submits the invitation code.
8. Claim creates the initial active organisation membership, assigns `organization_owner`, records audit history and revokes remaining onboarding sessions.

Email verification proves control of the representative mailbox only. It does not prove legal identity, registration or representative authority.

## Session boundary

The onboarding session is a random bearer token whose SHA-256 hash is stored. The raw token is returned once, is sent in the `X-Organization-Onboarding-Session` header, and is never put in a URL. It is application-bound, read-only, has a two-hour absolute expiry and a 30-minute idle expiry. Explicit close, successful claim, platform rejection and organisation suspension revoke it.

The session returns only the representative-facing application status. It does not provide ordinary authentication, organisation administration, evidence upload or platform access.

## Migration order

Apply after the already established migrations `1794500000000-CreateIndividualWorkspaceActivation` and `1794600000000-CreateSessionWorkspaceContext`:

1. `1794700000000-CreateOrganizationFirstOnboarding`
2. `1794800000000-CreateOrganizationOnboardingSessions`

The older asset-evidence PR #16 is a separate Phase 2 asset-registry concern. Do not use that historical branch as the source for Phase 1 organisation-onboarding evidence; reconcile its migration sequence and provider-neutral storage design independently before any Phase 2 work.

## Rollback behavior and data safety

Migration `1794700000000-CreateOrganizationFirstOnboarding` makes `organizations.created_by_user_id` nullable because organisation-first records are created before a personal account is linked.

Its rollback is deliberately guarded:

1. It first counts rows in `organization_onboarding_applications`. If any applications exist, rollback aborts before dropping the table, preserving pending, verified and claimed application history.
2. It then counts organisations whose `created_by_user_id` is NULL. If any exist, rollback aborts with a clear error rather than orphaning organisation identity from its establishing workflow.
3. Only when both checks are clear does it drop `organization_onboarding_applications` and restore `created_by_user_id` to `NOT NULL`.

The preceding onboarding-session migration must be reverted first. The migration CI job applies the full sequence, reverts `179480`, then reverts `179470`, reapplies both migrations and confirms the final migration state.

A failed guarded rollback requires an explicit data-retention/reconciliation plan. Do not delete or fabricate creator identities merely to make a migration rollback succeed.

## Outstanding scope

Evidence upload/review, RFI responses, editable application amendments, session recovery, multiple-representative authority and a complete browser-driven submit → verify → review → claim journey remain outside this implementation slice. The evidence-storage architecture is provider-neutral; object storage is separate from the Neon PostgreSQL production relational database.


## Rollback verification

The migration unit tests cover all three outcomes: refusal when application rows remain, refusal when creator-less organisations remain, and successful rollback when both data checks are clear. PostgreSQL migration CI additionally verifies the real migration sequence can be reverted in dependency order and reapplied on a clean disposable database.

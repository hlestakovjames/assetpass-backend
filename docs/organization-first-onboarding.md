# Organisation-First Onboarding — Backend Implementation

**Status:** Account-free organisation-first onboarding foundation implemented on backend `main`; production migration and deployment state are separate release checks.  
**Migrations:** `1794700000000-CreateOrganizationFirstOnboarding`, `1794800000000-CreateOrganizationOnboardingSessions`.  
**Release boundary:** The original onboarding implementation change did not itself deploy production. Current production migration state is not established by this document; verify the target migration ledger independently.

## Implemented lifecycle

1. A representative submits an organisation application without creating an AssetPass account.
2. The application records organisation details, representative identity/contact, authority declaration, privacy acknowledgement and a hashed single-use verification token.
3. The representative verifies mailbox control using the 24-hour token.
4. Verification creates an organisation with `created_by_user_id = NULL` and `pending_review` status, and issues a separate application-bound restricted onboarding session for status and evidence operations.
5. Platform review approves, rejects or suspends the organisation.
6. Approval issues a separate seven-day one-time claim invitation to the representative email.
7. The representative authenticates with an active account whose email matches the representative address and submits the invitation code.
8. Claim creates the initial active organisation membership, assigns `organization_owner`, records audit history and revokes remaining onboarding sessions.

Email verification proves control of the representative mailbox only. It does not prove legal identity, registration or representative authority.

## Session boundary

The onboarding session is a random bearer token whose SHA-256 hash is stored. The raw token is returned once, is sent in the `X-Organization-Onboarding-Session` header, and is never put in a URL. It is application-bound, permits only the explicitly scoped application-status and evidence-upload operations, and has a two-hour absolute expiry and a 30-minute idle expiry. Explicit close, successful claim, platform rejection and organisation suspension revoke it.

The session returns only the representative-facing application status and supports the restricted evidence upload-url/completion operations. It does not provide ordinary authentication, organisation administration or platform access. Reviewer download/accept/reject operations use permission-gated platform APIs. The Global Administrator can use those APIs under standing organisation-approval authority without requesting a separate sensitive-access grant or waiting for a second approver. Each Global Administrator evidence access is audited, and private objects remain available only through short-lived download URLs. Other platform reviewers remain subject to the existing purpose-bound, independently approved sensitive-access grant.

## Migration order

The initial onboarding tables were introduced after `1794500000000-CreateIndividualWorkspaceActivation` and `1794600000000-CreateSessionWorkspaceContext`:

1. `1794700000000-CreateOrganizationFirstOnboarding`
2. `1794800000000-CreateOrganizationOnboardingSessions`

Subsequent backend-main migrations add organisation onboarding evidence (`1795500000000-CreateOrganizationOnboardingEvidence`), application channel, Marketplace consent history, geographic references, role catalogues and governance controls. The current source migration inventory contains 37 files; this document records the initial onboarding slice, not the complete current schema. The older asset-evidence PR #16 is a separate Phase 2 asset-registry concern and must not be confused with Phase 1 organisation-application evidence.

## Rollback behavior and data safety

Migration `1794700000000-CreateOrganizationFirstOnboarding` makes `organizations.created_by_user_id` nullable because organisation-first records are created before a personal account is linked.

Its rollback is deliberately guarded:

1. It first counts rows in `organization_onboarding_applications`. If any applications exist, rollback aborts before dropping the table, preserving pending, verified and claimed application history.
2. It then counts organisations whose `created_by_user_id` is NULL. If any exist, rollback aborts with a clear error rather than orphaning organisation identity from its establishing workflow.
3. Only when both checks are clear does it drop `organization_onboarding_applications` and restore `created_by_user_id` to `NOT NULL`.

The preceding onboarding-session migration must be reverted first. The migration CI job applies the full sequence, reverts `179480`, then reverts `179470`, reapplies both migrations and confirms the final migration state.

A failed guarded rollback requires an explicit data-retention/reconciliation plan. Do not delete or fabricate creator identities merely to make a migration rollback succeed.

## Evidence review and Global Administrator approval authority

The Global Administrator is the single final decision-maker for organisation registration. The required `representative_authority` evidence (and any other category required by the submitted organisation type/status) remains mandatory, but its review is part of the same Global Administrator organisation-approval workflow. It must not be gated by a second person's approval of a purpose-bound evidence-access request.

Global Administrator access to organisation onboarding evidence is granted by the current Global Administrator appointment and is audited on each access. Evidence review records the reviewer, decision, timestamp and note; rejection requires a reason. The subsequent organisation approval still checks that every required evidence category has been accepted. The approval transaction records the organisation decision and associated membership/Founding Owner changes. There is no second reviewer or second approval stage.

Non-Global-Administrator platform reviewers continue to require the existing purpose-bound, independently approved and time-limited sensitive-access grant. This exception is scoped only to organisation onboarding evidence needed for Global Administrator registration review; it does not grant general access to other private records or change other sensitive-access policies.

## Outstanding scope

RFI responses, editable application amendments, session recovery, multiple-representative authority and a complete browser-driven submit → verify → evidence review → approve/reject → claim journey remain outside this implementation slice. The evidence-storage architecture is provider-neutral; object storage is separate from the Neon PostgreSQL production relational database.


## Rollback verification

The migration unit tests cover all three outcomes: refusal when application rows remain, refusal when creator-less organisations remain, and successful rollback when both data checks are clear. PostgreSQL migration CI additionally verifies the real migration sequence can be reverted in dependency order and reapplied on a clean disposable database.

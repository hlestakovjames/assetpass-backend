# Asset Sale Delegation and Seller Authority Contract

**Work item:** MP-05-01  
**Implementation branch:** `feat/asset-sale-delegation-lifecycle`  
**Status:** Draft implementation; depends on Backend PR #65. Positive listing eligibility remains fail-closed pending authoritative restriction services.

## Authority boundaries

- Canonical asset identity and current ownership remain in the Asset domain.
- Current ownership is read from `asset_ownership` joined to `asset_parties`; `assets.organization_id` is not ownership proof.
- Organisation sale delegation is explicit, asset-specific and action-scoped to `list_for_sale`.
- Delegation management requires `organization.assets.sale-delegation.manage`.
- The Founding Owner grant ceiling for assigning that permission is implemented separately in PR #65.
- An active delegate must have an active, approved account and active membership in the owning organisation.
- At seller-authority evaluation time, the delegation's original grantor must still have an active, approved account, active membership in the same organisation, and the dedicated sale-delegation management permission. Loss of that authority makes the prior delegation ineffective; a new authorised delegation is required.
- Individual and organisation Marketplace entitlements are required at seller-authority evaluation time.
- Marketplace representation is not used as sale authority.

## Delegation API

Under `/organizations/:organizationId/assets/:assetId`:

- `POST /sale-delegations` — create a delegation with `delegateUserId`, `effectiveAt`, `expiresAt` and a reason.
- `GET /sale-delegations` — list delegation history for an asset.
- `PATCH /sale-delegations/:delegationId` — amend validity with a mandatory reason.
- `POST /sale-delegations/:delegationId/revoke` — revoke with a mandatory reason.

The API does not accept client-supplied evidence object references. The evidence column remains nullable until the purpose-bound evidence service can validate access and ownership. Grant, amend and revoke mutations and their audit records share a database transaction.

Validity intervals must be explicit and bounded by an expiry. Overlapping active intervals for the same asset, owner principal, delegate and action are rejected. Revocation is terminal.

### Mutation idempotency

Grant, amend and revoke require an `Idempotency-Key` request header containing 8–128 characters. The Backend stores only a SHA-256 digest of the key and a SHA-256 hash of the normalized request payload. The idempotency scope includes actor, organisation, asset, operation and target (the grant target is the asset's new-delegation slot).

- A repeated key in the same scope with the same normalized payload replays the original JSON response and does not repeat the mutation or audit event.
- Reusing a key in the same scope with a different payload returns a conflict.
- PostgreSQL transaction-scoped advisory locking serializes concurrent requests in the same scope. The idempotency record, delegation write and audit event commit or roll back together.
- Keys are not shared across actors, organisations, assets, operations or delegation targets. Clients should generate a fresh key for each distinct intended mutation and retain it across retries.
- This is a slice-specific mechanism; it is not a claim that the platform has a general idempotency framework.


## Marketplace seller APIs

- `GET /assets/marketplace/seller-assets` — returns the authenticated individual's owned assets and assets for which the user has a current organisation sale delegation, subject to Marketplace entitlement and account/membership state.
- `GET /assets/marketplace/seller-authority/:assetId` — performs a purpose-specific authority preflight.

The seller projection excludes serial identifiers, acquisition cost, free-text asset description, private evidence and precise location. It returns canonical references needed by the Marketplace consumer.

Marketplace consequential commands must call `AssetSaleDelegationsService.evaluateSellerAuthorityInTransaction(manager, ...)` from their own transaction. The standalone HTTP evaluator is a preflight only and must not be used as a substitute for re-evaluation in a listing mutation transaction.

## Fail-closed restriction policy

The reviewed Backend baseline has no authoritative pending-transfer, custody-change, dispute, claim or lien/encumbrance service. Until these checks are available, the evaluator returns `RESTRICTION_CHECK_UNAVAILABLE` even when ownership or delegation is otherwise established. It never infers unrestricted status from missing models.

Other stable denial codes include `ASSET_NOT_FOUND`, `NO_CURRENT_OWNER`, `ASSET_INELIGIBLE`, `MARKETPLACE_PARTICIPATION_REQUIRED` and `SELLER_AUTHORITY_DENIED`.

The evaluator records a decision reference, evaluation time, asset update version, ownership version and policy version in the response and an audit record. Positive eligibility and Marketplace listing integration remain blocked until the authoritative restriction checks and shared contract are complete.

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { OrganizationStatus } from '../organizations/entities/organization.entity';
import { OrganizationMembershipStatus } from '../organizations/entities/organization-membership.entity';
import { AssetParty, AssetPartyType } from './entities/asset-party.entity';
import { AssetStatus } from './entities/asset.entity';
import { AssetSaleDelegation, AssetSaleDelegationAction } from './entities/asset-sale-delegation.entity';

const SALE_DELEGATION_PERMISSION = 'organization.assets.sale-delegation.manage';
const SELLER_AUTHORITY_POLICY_VERSION = 'mp-seller-authority-v1';

export type CreateAssetSaleDelegationInput = {
  delegateUserId?: unknown;
  effectiveAt?: unknown;
  expiresAt?: unknown;
  reason?: unknown;
};

export type AmendAssetSaleDelegationInput = {
  effectiveAt?: unknown;
  expiresAt?: unknown;
  reason?: unknown;
};

@Injectable()
export class AssetSaleDelegationsService {
  constructor(private readonly dataSource: DataSource) {}

  async create(
    actorUserId: string,
    organizationId: string,
    assetId: string,
    input: CreateAssetSaleDelegationInput,
    idempotencyKey: unknown,
  ) {
    const data = this.validateGrantInput(input);
    const requestHash = this.hashPayload({ delegateUserId: data.delegateUserId, effectiveAt: data.effectiveAt.toISOString(), expiresAt: data.expiresAt.toISOString(), reason: data.reason });
    return this.dataSource.transaction(async (manager) => {
      // Revalidate current authority before looking up or returning a stored response.
      // Idempotency must never become a way to replay data after permission revocation.
      await this.assertManagePermission(manager, actorUserId, organizationId);
      const replay = await this.beginIdempotentMutation(manager, actorUserId, organizationId, assetId, 'grant', 'new', idempotencyKey, requestHash);
      if (replay.replayed) return replay.response;
      const asset = await this.lockOrganizationOwnedAsset(manager, organizationId, assetId);
      const delegateMembership = await manager.query(
        `SELECT id FROM organization_memberships
         WHERE organization_id = $1 AND user_id = $2 AND status = $3
           AND EXISTS (SELECT 1 FROM users WHERE users.id = organization_memberships.user_id AND users.status = 'active' AND users.approval_status = 'approved' AND users.deactivated_at IS NULL)
         FOR UPDATE`,
        [organizationId, data.delegateUserId, OrganizationMembershipStatus.ACTIVE],
      );
      if (!delegateMembership.length) {
        throw new ForbiddenException('The named delegate must be an active member of this organization.');
      }
      if (data.delegateUserId === actorUserId) {
        throw new BadRequestException('A member cannot create a sale delegation to themselves.');
      }

      const partyRepo = manager.getRepository(AssetParty);
      let delegateParty = await partyRepo.findOneBy({
        partyType: AssetPartyType.INDIVIDUAL,
        userId: data.delegateUserId,
      });
      if (!delegateParty) {
        await manager.query(
          `INSERT INTO asset_parties
             (party_type, user_id, organization_id, is_assetpass_platform_party)
           VALUES ($1, $2, NULL, FALSE)
           ON CONFLICT (user_id) WHERE user_id IS NOT NULL DO NOTHING`,
          [AssetPartyType.INDIVIDUAL, data.delegateUserId],
        );
        delegateParty = await partyRepo.findOneBy({
          partyType: AssetPartyType.INDIVIDUAL,
          userId: data.delegateUserId,
        });
        if (!delegateParty) throw new ConflictException('The delegate identity could not be resolved to a canonical Asset Party.');
      }

      await this.assertNoOverlappingDelegation(
        manager, assetId, asset.owner_party_id, delegateParty.id, data.effectiveAt, data.expiresAt,
      );

      const repository = manager.getRepository(AssetSaleDelegation);
      const delegation = await repository.save(repository.create({
        organizationId,
        assetId,
        organizationPartyId: asset.owner_party_id,
        delegatePartyId: delegateParty.id,
        action: AssetSaleDelegationAction.LIST_FOR_SALE,
        effectiveAt: data.effectiveAt,
        expiresAt: data.expiresAt,
        grantedByUserId: actorUserId,
        reason: data.reason,
        evidenceReference: null,
        revokedAt: null,
        revokedByUserId: null,
        revocationReason: null,
      }));
      await this.audit(manager, actorUserId, 'organization.asset.sale_delegation.created',
        'asset_sale_delegation', delegation.id, data.reason, {
          organizationId, assetId, delegatePartyId: delegateParty.id,
          action: delegation.action, effectiveAt: delegation.effectiveAt.toISOString(),
          expiresAt: delegation.expiresAt.toISOString(),
        });
      const response = this.toSafeDelegation(delegation, data.delegateUserId);
      await this.completeIdempotentMutation(manager, replay.recordId, response);
      return response;
    });
  }

  async amend(
    actorUserId: string,
    organizationId: string,
    assetId: string,
    delegationId: string,
    input: AmendAssetSaleDelegationInput,
    idempotencyKey: unknown,
  ) {
    const data = this.validateAmendInput(input);
    const requestHash = this.hashPayload({ effectiveAt: data.effectiveAt?.toISOString() ?? null, expiresAt: data.expiresAt?.toISOString() ?? null, reason: data.reason });
    return this.dataSource.transaction(async (manager) => {
      // Revalidate current authority before looking up or returning a stored response.
      await this.assertManagePermission(manager, actorUserId, organizationId);
      const replay = await this.beginIdempotentMutation(manager, actorUserId, organizationId, assetId, 'amend', delegationId, idempotencyKey, requestHash);
      if (replay.replayed) return replay.response;
      await this.lockOrganizationOwnedAsset(manager, organizationId, assetId);
      const repository = manager.getRepository(AssetSaleDelegation);
      const delegation = await repository.findOne({
        where: { id: delegationId, organizationId, assetId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!delegation) throw new NotFoundException('Sale delegation not found.');
      if (delegation.revokedAt) throw new ConflictException('A revoked sale delegation cannot be amended.');
      const before = {
        effectiveAt: delegation.effectiveAt.toISOString(),
        expiresAt: delegation.expiresAt.toISOString(),
        reason: delegation.reason,
      };
      const effectiveAt = data.effectiveAt ?? delegation.effectiveAt;
      const expiresAt = data.expiresAt ?? delegation.expiresAt;
      if (expiresAt <= effectiveAt || expiresAt <= new Date()) {
        throw new BadRequestException('The delegation expiry must be after its effective time and in the future.');
      }
      await this.assertNoOverlappingDelegation(
        manager, assetId, delegation.organizationPartyId, delegation.delegatePartyId, effectiveAt, expiresAt, delegation.id,
      );
      delegation.effectiveAt = effectiveAt;
      delegation.expiresAt = expiresAt;
      delegation.reason = data.reason;
      const saved = await repository.save(delegation);
      await this.audit(manager, actorUserId, 'organization.asset.sale_delegation.amended',
        'asset_sale_delegation', saved.id, data.reason, {
          organizationId, assetId, before,
          after: {
            effectiveAt: saved.effectiveAt.toISOString(),
            expiresAt: saved.expiresAt.toISOString(),
            reason: saved.reason,
          },
        });
      const response = this.toSafeDelegation(saved);
      await this.completeIdempotentMutation(manager, replay.recordId, response);
      return response;
    });
  }

  async revoke(
    actorUserId: string,
    organizationId: string,
    assetId: string,
    delegationId: string,
    reason: unknown,
    idempotencyKey: unknown,
  ) {
    const normalizedReason = this.validateReason(reason, 'A revocation reason of 5 to 1000 characters is required.');
    const requestHash = this.hashPayload({ reason: normalizedReason });
    return this.dataSource.transaction(async (manager) => {
      // Revalidate current authority before looking up or returning a stored response.
      await this.assertManagePermission(manager, actorUserId, organizationId);
      const replay = await this.beginIdempotentMutation(manager, actorUserId, organizationId, assetId, 'revoke', delegationId, idempotencyKey, requestHash);
      if (replay.replayed) return replay.response;
      const repository = manager.getRepository(AssetSaleDelegation);
      const delegation = await repository.findOne({
        where: { id: delegationId, organizationId, assetId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!delegation) throw new NotFoundException('Sale delegation not found.');
      if (delegation.revokedAt) throw new ConflictException('Sale delegation has already been revoked.');
      const now = new Date();
      delegation.revokedAt = now;
      delegation.revokedByUserId = actorUserId;
      delegation.revocationReason = normalizedReason;
      const saved = await repository.save(delegation);
      await this.audit(manager, actorUserId, 'organization.asset.sale_delegation.revoked',
        'asset_sale_delegation', saved.id, normalizedReason, {
          organizationId, assetId, delegatePartyId: saved.delegatePartyId,
          action: saved.action, revokedAt: now.toISOString(),
        });
      const response = { id: saved.id, status: 'revoked', revokedAt: now };
      await this.completeIdempotentMutation(manager, replay.recordId, response);
      return response;
    });
  }

  async list(actorUserId: string, organizationId: string, assetId: string) {
    await this.assertManagePermission(this.dataSource.manager, actorUserId, organizationId);
    await this.assertOrganizationAssetExists(this.dataSource.manager, organizationId, assetId);
    const rows = await this.dataSource.getRepository(AssetSaleDelegation).createQueryBuilder('delegation')
      .innerJoin(AssetParty, 'delegate', 'delegate.id = delegation.delegate_party_id')
      .where('delegation.organization_id = :organizationId', { organizationId })
      .andWhere('delegation.asset_id = :assetId', { assetId })
      .select([
        'delegation.id AS id',
        'delegation.action AS action',
        'delegation.effective_at AS effective_at',
        'delegation.expires_at AS expires_at',
        'delegation.granted_by_user_id AS granted_by_user_id',
        'delegation.reason AS reason',
        'delegation.revoked_at AS revoked_at',
        'delegation.revoked_by_user_id AS revoked_by_user_id',
        'delegation.revocation_reason AS revocation_reason',
        'delegate.user_id AS delegate_user_id',
        'delegation.created_at AS created_at',
        'delegation.updated_at AS updated_at',
      ])
      .orderBy('delegation.created_at', 'DESC')
      .getRawMany();
    return rows;
  }

  async listSellerAssets(actorUserId: string, organizationId?: string) {
    if (organizationId && !this.isUuid(organizationId)) throw new BadRequestException('A valid organization context is required.');
    const rows = await this.dataSource.query(
      `SELECT
         a.id AS "assetId",
         a.assetpass_id AS "assetpassId",
         a.name,
         a.manufacturer,
         a.model,
         a.status,
         a.condition_label AS "condition",
         a.deactivated_at AS "deactivatedAt",
         owner_party.id AS "sellerPartyId",
         owner_party.party_type AS "sellerPartyType",
         owner_party.organization_id AS "organizationId",
         ownership.id AS "ownershipReference",
         CASE
           WHEN owner_party.party_type = 'individual' THEN 'direct_owner'
           ELSE 'active_sale_delegation'
         END AS "sellerAuthorityBasis"
       FROM assets a
       INNER JOIN asset_ownership ownership
         ON ownership.asset_id = a.id AND ownership.valid_to IS NULL
       INNER JOIN asset_parties owner_party ON owner_party.id = ownership.owner_party_id
       WHERE (
         ($2::uuid IS NULL AND owner_party.party_type = 'individual' AND owner_party.user_id = $1
           AND EXISTS (SELECT 1 FROM user_application_entitlements user_entitlement WHERE user_entitlement.user_id = owner_party.user_id AND user_entitlement.application_key = 'marketplace' AND user_entitlement.revoked_at IS NULL)
           AND EXISTS (SELECT 1 FROM users owner_user WHERE owner_user.id = owner_party.user_id AND owner_user.status = 'active' AND owner_user.approval_status = 'approved' AND owner_user.deactivated_at IS NULL))
         OR (
           owner_party.party_type = 'organization'
           AND ($2::uuid IS NULL OR owner_party.organization_id = $2)
           AND EXISTS (
             SELECT 1
             FROM organization_memberships membership
             INNER JOIN organizations seller_organization ON seller_organization.id = membership.organization_id AND seller_organization.status = 'active'
             INNER JOIN asset_parties delegate_party
               ON delegate_party.party_type = 'individual'
              AND delegate_party.user_id = membership.user_id
             INNER JOIN asset_sale_delegations delegation
               ON delegation.organization_id = membership.organization_id
              AND delegation.asset_id = a.id
              AND delegation.organization_party_id = owner_party.id
              AND delegation.delegate_party_id = delegate_party.id
              AND delegation.action = 'list_for_sale'
              AND delegation.revoked_at IS NULL
              AND delegation.effective_at <= now()
              AND delegation.expires_at > now()
              AND EXISTS (
                SELECT 1
                FROM organization_memberships grantor_membership
                INNER JOIN users grantor_user
                  ON grantor_user.id = grantor_membership.user_id
                 AND grantor_user.status = 'active'
                 AND grantor_user.approval_status = 'approved'
                 AND grantor_user.deactivated_at IS NULL
                INNER JOIN organization_membership_roles grantor_assignment
                  ON grantor_assignment.membership_id = grantor_membership.id
                 AND grantor_assignment.revoked_at IS NULL
                INNER JOIN organization_roles grantor_role
                  ON grantor_role.id = grantor_assignment.role_id
                 AND grantor_role.is_active = true
                 AND (grantor_role.organization_id IS NULL OR grantor_role.organization_id = delegation.organization_id)
                INNER JOIN organization_role_permissions grantor_role_permission
                  ON grantor_role_permission.role_id = grantor_role.id
                INNER JOIN permissions grantor_permission
                  ON grantor_permission.id = grantor_role_permission.permission_id
                 AND grantor_permission.scope = 'organization'
                 AND grantor_permission.key = 'organization.assets.sale-delegation.manage'
                WHERE grantor_membership.organization_id = delegation.organization_id
                  AND grantor_membership.user_id = delegation.granted_by_user_id
                  AND grantor_membership.status = 'active'
              )
             WHERE membership.organization_id = owner_party.organization_id
               AND membership.user_id = $1
               AND membership.status = 'active'
               AND EXISTS (SELECT 1 FROM users WHERE users.id = membership.user_id AND users.status = 'active' AND users.approval_status = 'approved' AND users.deactivated_at IS NULL)
               AND EXISTS (SELECT 1 FROM organization_application_entitlements org_entitlement WHERE org_entitlement.organization_id = owner_party.organization_id AND org_entitlement.application_key = 'marketplace' AND org_entitlement.revoked_at IS NULL)
           )
         )
       )
       ORDER BY a.updated_at DESC`,
      [actorUserId, organizationId ?? null],
    );
    return rows.map((row: Record<string, unknown>) => ({
      ...row,
      sellerEligibility: {
        decision: 'deny',
        reasonCode: row.status !== AssetStatus.ACTIVE || row.deactivatedAt
          ? 'ASSET_INELIGIBLE' : 'RESTRICTION_CHECK_UNAVAILABLE',
        policyVersion: SELLER_AUTHORITY_POLICY_VERSION,
      },
    }));
  }

  async evaluateSellerAuthority(actorUserId: string, assetId: string, organizationId?: string, requestId?: string) {
    if (!this.isUuid(assetId) || (organizationId && !this.isUuid(organizationId))) {
      throw new BadRequestException('A valid asset and optional organization identifier are required.');
    }
    return this.dataSource.transaction((manager) =>
      this.evaluateSellerAuthorityInTransaction(manager, actorUserId, assetId, organizationId, requestId));
  }

  /**
   * Call from the Marketplace listing command's own transaction so current ownership,
   * participation, delegation, restriction checks and the listing write share one boundary.
   */
  async evaluateSellerAuthorityInTransaction(
    manager: EntityManager,
    actorUserId: string,
    assetId: string,
    organizationId?: string,
    requestId?: string,
  ) {
    if (!this.isUuid(assetId) || (organizationId && !this.isUuid(organizationId))) {
      throw new BadRequestException('A valid asset and optional organization identifier are required.');
    }
    const rows = await manager.query(
      `SELECT
         a.id AS asset_id, a.status, a.deactivated_at, a.updated_at,
         ownership.id AS ownership_id, ownership.owner_party_id, ownership.valid_from AS ownership_version,
         owner_party.party_type, owner_party.user_id, owner_party.organization_id
       FROM assets a
       LEFT JOIN asset_ownership ownership
         ON ownership.asset_id = a.id AND ownership.valid_to IS NULL
       LEFT JOIN asset_parties owner_party ON owner_party.id = ownership.owner_party_id
       WHERE a.id = $1`,
      [assetId],
    );
    const decisionReference = randomUUID();
    let reasonCode = 'SELLER_AUTHORITY_DENIED';
    let ownerPartyId: string | null = null;
    let ownershipId: string | null = null;
    let authorityEstablished = false;

    if (!rows.length) {
      reasonCode = 'ASSET_NOT_FOUND';
    } else {
      const asset = rows[0];
      ownerPartyId = asset.owner_party_id ?? null;
      ownershipId = asset.ownership_id ?? null;
      if (!ownershipId || !ownerPartyId || !asset.party_type) {
        reasonCode = 'NO_CURRENT_OWNER';
      } else if (asset.status !== AssetStatus.ACTIVE || asset.deactivated_at) {
        reasonCode = 'ASSET_INELIGIBLE';
      } else if (!organizationId && asset.party_type === AssetPartyType.INDIVIDUAL && asset.user_id === actorUserId) {
        const entitlement = await manager.query(
          `SELECT 1 FROM user_application_entitlements entitlement
           INNER JOIN users owner_user ON owner_user.id = entitlement.user_id
             AND owner_user.status = 'active' AND owner_user.approval_status = 'approved'
             AND owner_user.deactivated_at IS NULL
           WHERE entitlement.user_id = $1 AND entitlement.application_key = 'marketplace'
             AND entitlement.revoked_at IS NULL LIMIT 1`,
          [actorUserId],
        );
        if (!entitlement.length) reasonCode = 'MARKETPLACE_PARTICIPATION_REQUIRED';
        else authorityEstablished = true;
      } else if (asset.party_type === AssetPartyType.ORGANIZATION && asset.organization_id
        && (!organizationId || organizationId === asset.organization_id)) {
        const participation = await manager.query(
          `SELECT 1 FROM organization_application_entitlements
           WHERE organization_id = $1 AND application_key = 'marketplace'
             AND revoked_at IS NULL LIMIT 1`,
          [asset.organization_id],
        );
        if (!participation.length) reasonCode = 'MARKETPLACE_PARTICIPATION_REQUIRED';
        const grants = participation.length ? await manager.query(
          `SELECT delegation.id
           FROM asset_sale_delegations delegation
           INNER JOIN asset_parties delegate_party ON delegate_party.id = delegation.delegate_party_id
           INNER JOIN organization_memberships membership
             ON membership.organization_id = delegation.organization_id
            AND membership.user_id = delegate_party.user_id
            AND membership.status = $2
           INNER JOIN users delegate_user ON delegate_user.id = membership.user_id AND delegate_user.status = 'active' AND delegate_user.approval_status = 'approved' AND delegate_user.deactivated_at IS NULL
           INNER JOIN organizations organization
             ON organization.id = delegation.organization_id AND organization.status = $3
           WHERE delegation.asset_id = $1
             AND delegation.organization_party_id = $4
             AND delegation.action = $5
             AND delegation.revoked_at IS NULL
             AND delegation.effective_at <= now()
             AND delegation.expires_at > now()
             AND EXISTS (
               SELECT 1
               FROM organization_memberships grantor_membership
               INNER JOIN users grantor_user
                 ON grantor_user.id = grantor_membership.user_id
                AND grantor_user.status = 'active'
                AND grantor_user.approval_status = 'approved'
                AND grantor_user.deactivated_at IS NULL
               INNER JOIN organization_membership_roles grantor_assignment
                 ON grantor_assignment.membership_id = grantor_membership.id
                AND grantor_assignment.revoked_at IS NULL
               INNER JOIN organization_roles grantor_role
                 ON grantor_role.id = grantor_assignment.role_id
                AND grantor_role.is_active = true
                AND (grantor_role.organization_id IS NULL OR grantor_role.organization_id = delegation.organization_id)
               INNER JOIN organization_role_permissions grantor_role_permission
                 ON grantor_role_permission.role_id = grantor_role.id
               INNER JOIN permissions grantor_permission
                 ON grantor_permission.id = grantor_role_permission.permission_id
                AND grantor_permission.scope = 'organization'
                AND grantor_permission.key = 'organization.assets.sale-delegation.manage'
               WHERE grantor_membership.organization_id = delegation.organization_id
                 AND grantor_membership.user_id = delegation.granted_by_user_id
                 AND grantor_membership.status = 'active'
             )
             AND delegate_party.party_type = 'individual'
             AND delegate_party.user_id = $6
           LIMIT 1`,
          [assetId, OrganizationMembershipStatus.ACTIVE, OrganizationStatus.ACTIVE,
            ownerPartyId, AssetSaleDelegationAction.LIST_FOR_SALE, actorUserId],
        ) : [];
        authorityEstablished = grants.length > 0;
      }
      if (authorityEstablished) reasonCode = 'RESTRICTION_CHECK_UNAVAILABLE';
    }

    const result = {
      decision: 'deny',
      reasonCode,
      decisionReference,
      evaluatedAt: new Date().toISOString(),
      assetVersion: rows[0]?.updated_at ?? null,
      ownershipVersion: rows[0]?.ownership_version ?? null,
      ownershipReference: ownershipId,
      policyVersion: SELLER_AUTHORITY_POLICY_VERSION,
    };
    await manager.getRepository(PlatformAuditLog).save({
      actorUserId,
      action: 'asset.sale_authority.evaluated',
      entityType: 'asset',
      entityId: rows[0]?.asset_id ?? assetId,
      outcome: 'denied',
      reason: reasonCode,
      requestId: requestId ?? null,
      metadata: {
        decisionReference,
        action: AssetSaleDelegationAction.LIST_FOR_SALE,
        organizationId: organizationId ?? null,
        ownerPartyId,
        ownershipId,
        policyVersion: SELLER_AUTHORITY_POLICY_VERSION,
      },
    });
    return result;

  }

  private hashPayload(value: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }

  private async beginIdempotentMutation(
    manager: EntityManager,
    actorUserId: string,
    organizationId: string,
    assetId: string,
    operation: 'grant' | 'amend' | 'revoke',
    targetId: string,
    rawKey: unknown,
    requestHash: string,
  ): Promise<{ replayed: true; response: any } | { replayed: false; recordId: string }> {
    if (typeof rawKey !== 'string' || rawKey.trim().length < 8 || rawKey.trim().length > 128 || /[\\r\\n\\u0000-\\u001f]/.test(rawKey)) {
      throw new BadRequestException('A valid Idempotency-Key header of 8 to 128 characters is required.');
    }
    const keyHash = createHash('sha256').update(rawKey.trim()).digest('hex');
    const scope = [actorUserId, organizationId, assetId, operation, targetId, keyHash].join(':');
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [scope]);
    const existing = await manager.query(
      `SELECT id, request_hash, response_body
       FROM asset_sale_delegation_idempotency
       WHERE actor_user_id = $1 AND organization_id = $2 AND asset_id = $3
         AND operation = $4 AND target_id = $5 AND key_hash = $6
       FOR UPDATE`,
      [actorUserId, organizationId, assetId, operation, targetId, keyHash],
    );
    if (existing.length) {
      if (existing[0].request_hash !== requestHash) {
        throw new ConflictException('This Idempotency-Key was already used with a different request payload.');
      }
      if (!existing[0].response_body) {
        throw new ConflictException('The prior idempotent request has no completed response; retry with a new key.');
      }
      const response = typeof existing[0].response_body === 'string'
        ? JSON.parse(existing[0].response_body) : existing[0].response_body;
      return { replayed: true, response };
    }
    const inserted = await manager.query(
      `INSERT INTO asset_sale_delegation_idempotency
         (actor_user_id, organization_id, asset_id, operation, target_id, key_hash, request_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [actorUserId, organizationId, assetId, operation, targetId, keyHash, requestHash],
    );
    return { replayed: false, recordId: inserted[0].id };
  }

  private async completeIdempotentMutation(manager: EntityManager, recordId: string, response: unknown) {
    await manager.query(
      `UPDATE asset_sale_delegation_idempotency
       SET response_body = $2::jsonb, completed_at = now()
       WHERE id = $1`,
      [recordId, JSON.stringify(response)],
    );
  }

  private validateGrantInput(input: CreateAssetSaleDelegationInput) {
    if (!input || typeof input !== 'object' || typeof input.delegateUserId !== 'string'
      || !this.isUuid(input.delegateUserId)) {
      throw new BadRequestException('A valid active organization delegate user is required.');
    }
    const effectiveAt = this.parseDate(input.effectiveAt, 'A valid delegation effective time is required.');
    const expiresAt = this.parseDate(input.expiresAt, 'A valid delegation expiry time is required.');
    if (effectiveAt < new Date(Date.now() - 60_000) || expiresAt <= effectiveAt || expiresAt <= new Date()) {
      throw new BadRequestException('The delegation must have a future expiry after its effective time.');
    }
    return {
      delegateUserId: input.delegateUserId,
      effectiveAt,
      expiresAt,
      reason: this.validateReason(input.reason, 'A delegation reason of 5 to 1000 characters is required.'),
    };
  }

  private validateAmendInput(input: AmendAssetSaleDelegationInput) {
    if (!input || typeof input !== 'object') throw new BadRequestException('Delegation changes are required.');
    const effectiveAt = input.effectiveAt === undefined ? undefined
      : this.parseDate(input.effectiveAt, 'A valid delegation effective time is required.');
    const expiresAt = input.expiresAt === undefined ? undefined
      : this.parseDate(input.expiresAt, 'A valid delegation expiry time is required.');
    if (effectiveAt && effectiveAt < new Date(Date.now() - 60_000)) {
      throw new BadRequestException('A delegation cannot be amended to begin in the past.');
    }
    if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.trim().length < 5 || input.reason.trim().length > 1000)) {
      throw new BadRequestException('A delegation reason of 5 to 1000 characters is required.');
    }
    return {
      effectiveAt,
      expiresAt,
      reason: this.validateReason(input.reason, 'An amendment reason of 5 to 1000 characters is required.'),
    };
  }

  private validateReason(value: unknown, message: string) {
    if (typeof value !== 'string' || value.trim().length < 5 || value.trim().length > 1000) {
      throw new BadRequestException(message);
    }
    return value.trim();
  }

  private parseDate(value: unknown, message: string): Date {
    if (typeof value !== 'string' || !value.trim()) throw new BadRequestException(message);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new BadRequestException(message);
    return date;
  }

  private isUuid(value: string) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  }

  private async assertManagePermission(manager: EntityManager, actorUserId: string, organizationId: string) {
    const rows = await manager.query(
      `SELECT 1
       FROM organizations organization
       INNER JOIN organization_memberships membership
         ON membership.organization_id = organization.id
        AND membership.user_id = $2
        AND membership.status = $3
       INNER JOIN organization_membership_roles assignment
         ON assignment.membership_id = membership.id
        AND assignment.revoked_at IS NULL
       INNER JOIN organization_roles role
         ON role.id = assignment.role_id
        AND role.is_active = true
        AND (role.organization_id IS NULL OR role.organization_id = organization.id)
       INNER JOIN organization_role_permissions role_permission ON role_permission.role_id = role.id
       INNER JOIN permissions permission
         ON permission.id = role_permission.permission_id
        AND permission.scope = 'organization'
        AND permission.key = $4
       WHERE organization.id = $1 AND organization.status = $5
         AND EXISTS (SELECT 1 FROM users actor_user WHERE actor_user.id = membership.user_id AND actor_user.status = 'active' AND actor_user.approval_status = 'approved' AND actor_user.deactivated_at IS NULL)
       LIMIT 1`,
      [organizationId, actorUserId, OrganizationMembershipStatus.ACTIVE,
        SALE_DELEGATION_PERMISSION, OrganizationStatus.ACTIVE],
    );
    if (!rows.length) throw new ForbiddenException('The active organization sale-delegation management permission is required.');
  }

  private async lockOrganizationOwnedAsset(manager: EntityManager, organizationId: string, assetId: string) {
    const rows = await manager.query(
      `SELECT a.id, ownership.owner_party_id
       FROM assets a
       INNER JOIN asset_ownership ownership
         ON ownership.asset_id = a.id AND ownership.valid_to IS NULL
       INNER JOIN asset_parties owner_party
         ON owner_party.id = ownership.owner_party_id
        AND owner_party.party_type = 'organization'
        AND owner_party.organization_id = $2
       INNER JOIN organizations organization
         ON organization.id = $2 AND organization.status = $3
       WHERE a.id = $1 AND a.status = 'active' AND a.deactivated_at IS NULL
       FOR UPDATE OF a, ownership`,
      [assetId, organizationId, OrganizationStatus.ACTIVE],
    );
    if (!rows.length) throw new NotFoundException('The asset is not currently owned by this active organization.');
    return rows[0];
  }

  private async assertOrganizationAssetExists(manager: EntityManager, organizationId: string, assetId: string) {
    const rows = await manager.query(
      `SELECT 1 FROM assets a
       INNER JOIN asset_ownership ownership ON ownership.asset_id = a.id AND ownership.valid_to IS NULL
       INNER JOIN asset_parties owner_party ON owner_party.id = ownership.owner_party_id
         AND owner_party.party_type = 'organization' AND owner_party.organization_id = $2
       WHERE a.id = $1 LIMIT 1`,
      [assetId, organizationId],
    );
    if (!rows.length) throw new NotFoundException('The asset is not currently owned by this organization.');
  }

  private async assertNoOverlappingDelegation(
    manager: EntityManager,
    assetId: string,
    organizationPartyId: string,
    delegatePartyId: string,
    effectiveAt: Date,
    expiresAt: Date,
    excludeId?: string,
  ) {
    const rows = await manager.query(
      `SELECT id FROM asset_sale_delegations
       WHERE asset_id = $1
         AND organization_party_id = $2
         AND delegate_party_id = $3
         AND action = $4
         AND revoked_at IS NULL
         AND effective_at < $6
         AND expires_at > $5
         AND ($7::uuid IS NULL OR id <> $7)
       LIMIT 1`,
      [assetId, organizationPartyId, delegatePartyId, AssetSaleDelegationAction.LIST_FOR_SALE,
        effectiveAt, expiresAt, excludeId ?? null],
    );
    if (rows.length) throw new ConflictException('An overlapping active sale delegation already exists for this delegate and asset.');
  }

  private async audit(
    manager: EntityManager,
    actorUserId: string,
    action: string,
    entityType: string,
    entityId: string,
    reason: string,
    metadata: Record<string, unknown>,
  ) {
    await manager.getRepository(PlatformAuditLog).save({
      actorUserId, action, entityType, entityId, outcome: 'success', reason, metadata,
    });
  }

  private toSafeDelegation(delegation: AssetSaleDelegation, delegateUserId?: string) {
    return {
      id: delegation.id,
      organizationId: delegation.organizationId,
      assetId: delegation.assetId,
      delegateUserId: delegateUserId ?? undefined,
      action: delegation.action,
      effectiveAt: delegation.effectiveAt,
      expiresAt: delegation.expiresAt,
      grantedByUserId: delegation.grantedByUserId,
      reason: delegation.reason,
      status: delegation.revokedAt ? 'revoked'
        : delegation.effectiveAt > new Date() ? 'scheduled'
          : delegation.expiresAt <= new Date() ? 'expired' : 'active',
      revokedAt: delegation.revokedAt,
      revokedByUserId: delegation.revokedByUserId,
      revocationReason: delegation.revocationReason,
      createdAt: delegation.createdAt,
      updatedAt: delegation.updatedAt,
    };
  }
}

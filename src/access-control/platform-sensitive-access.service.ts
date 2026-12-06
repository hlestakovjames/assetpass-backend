import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, In, IsNull, MoreThan } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { PlatformRoleName } from '../platform-governance/entities/platform-role.entity';
import { Organization, OrganizationStatus } from '../organizations/entities/organization.entity';
import { User, UserApprovalStatus, UserStatus } from '../identity/entities/user.entity';
import { PlatformSensitiveAccessGrant, PlatformSensitiveAccessStatus } from './entities/platform-sensitive-access-grant.entity';

export const PLATFORM_USER_DIRECTORY_RESOURCE_ID = '00000000-0000-4000-8000-000000000001';
export const PLATFORM_ORGANIZATION_DIRECTORY_RESOURCE_ID = '00000000-0000-4000-8000-000000000002';

const PURPOSES = [
  'security_incident',
  'fraud_investigation',
  'legal_compliance',
  'dispute_resolution',
  'user_support',
  'data_subject_request',
] as const;

@Injectable()
export class PlatformSensitiveAccessService {
  constructor(private readonly dataSource: DataSource) {}

  async requestAccess(actorUserId: string, input: {
    resourceType?: unknown;
    resourceId?: unknown;
    organizationId?: unknown;
    purpose?: unknown;
    caseReference?: unknown;
    reason?: unknown;
    durationMinutes?: unknown;
  }) {
    const isOrganizationEvidence = input?.resourceType === 'organization_evidence'
      && typeof input.resourceId === 'string'
      && typeof input.organizationId === 'string'
      && input.resourceId === input.organizationId;
    const isPlatformUserDirectory = input?.resourceType === 'platform_user_directory'
      && input.resourceId === PLATFORM_USER_DIRECTORY_RESOURCE_ID
      && (input.organizationId === null || input.organizationId === undefined);
    const isPlatformOrganizationDirectory = input?.resourceType === 'platform_organization_directory'
      && input.resourceId === PLATFORM_ORGANIZATION_DIRECTORY_RESOURCE_ID
      && (input.organizationId === null || input.organizationId === undefined);
    if (!input || (!isOrganizationEvidence && !isPlatformUserDirectory && !isPlatformOrganizationDirectory)
      || typeof input.purpose !== 'string' || !PURPOSES.includes(input.purpose as (typeof PURPOSES)[number])
      || typeof input.caseReference !== 'string' || input.caseReference.trim().length < 3 || input.caseReference.trim().length > 150
      || typeof input.reason !== 'string' || input.reason.trim().length < 5 || input.reason.trim().length > 2000
      || typeof input.durationMinutes !== 'number' || !Number.isInteger(input.durationMinutes)
      || input.durationMinutes < 5 || input.durationMinutes > 30) {
      throw new BadRequestException('Provide a supported private resource, approved purpose, case reference, reason and a duration between 5 and 30 minutes.');
    }
    const actor = await this.dataSource.getRepository(User).findOne({
      where: { id: actorUserId, status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED, deactivatedAt: IsNull() },
      select: { id: true, status: true, approvalStatus: true, deactivatedAt: true },
    });
    if (!actor) throw new ForbiddenException('An approved active account is required.');
    const platformRoles = await this.dataSource.query<{ role: string }[]>(
      'SELECT role FROM platform_roles WHERE user_id = $1 AND revoked_at IS NULL',
      [actorUserId],
    );
    if (!platformRoles.length) throw new ForbiddenException('A current platform appointment is required to request platform sensitive access.');
    if (isOrganizationEvidence && platformRoles.some((row) => row.role === PlatformRoleName.GLOBAL_ADMINISTRATOR)) {
      throw new ForbiddenException(
        'Global Administrator organisation evidence review is part of the organisation approval workflow; a separate sensitive-access request is not required.',
      );
    }
    if (isOrganizationEvidence) {
      const organization = await this.dataSource.getRepository(Organization).findOneBy({
        id: input.organizationId as string,
        status: In([OrganizationStatus.PENDING_REVIEW, OrganizationStatus.ACTIVE]),
      });
      if (!organization) throw new NotFoundException('Organization evidence is available only for an organization under review or active.');
    }
    const repository = this.dataSource.getRepository(PlatformSensitiveAccessGrant);
    const resourceType = input.resourceType as 'organization_evidence' | 'platform_user_directory' | 'platform_organization_directory';
    const resourceId = input.resourceId as string;
    const pending = await repository.findOneBy({
      requesterUserId: actorUserId,
      resourceType,
      resourceId,
      status: PlatformSensitiveAccessStatus.PENDING,
    });
    if (pending) throw new ConflictException('A pending sensitive access request already exists for this resource.');
    const activeGrant = await repository.findOne({
      where: {
        requesterUserId: actorUserId,
        resourceType,
        resourceId,
        status: PlatformSensitiveAccessStatus.APPROVED,
        expiresAt: MoreThan(new Date()),
      },
    });
    if (activeGrant) throw new ConflictException('An active sensitive access grant already exists for this resource.');
    const grant = await repository.save(repository.create({
      requesterUserId: actorUserId,
      approverUserId: null,
      resourceType,
      resourceId,
      organizationId: isOrganizationEvidence ? input.organizationId as string : null,
      purpose: input.purpose,
      caseReference: input.caseReference.trim(),
      reason: input.reason.trim(),
      status: PlatformSensitiveAccessStatus.PENDING,
      requestedDurationMinutes: input.durationMinutes as number,
      approvedAt: null,
      expiresAt: null,
      deniedAt: null,
      denialReason: null,
      revokedAt: null,
      revocationReason: null,
    }));
    await this.dataSource.getRepository(PlatformAuditLog).save({
      actorUserId,
      action: 'platform.sensitive_access.requested',
      entityType: 'platform_sensitive_access_grant',
      entityId: grant.id,
      outcome: 'success',
      reason: grant.reason,
      metadata: {
        resourceType: grant.resourceType,
        resourceId: grant.resourceId,
        organizationId: grant.organizationId,
        purpose: grant.purpose,
        caseReference: grant.caseReference,
        requestedDurationMinutes: grant.requestedDurationMinutes,
      },
    });
    return grant;
  }

  async listMyRequests(actorUserId: string) {
    return this.dataSource.getRepository(PlatformSensitiveAccessGrant).find({
      where: { requesterUserId: actorUserId },
      order: { requestedAt: 'DESC' },
      take: 100,
    });
  }

  async listRequests() {
    return this.dataSource.getRepository(PlatformSensitiveAccessGrant).find({
      order: { requestedAt: 'DESC' },
      take: 200,
    });
  }

  async approve(actorUserId: string, grantId: string, reason: string) {
    return this.decide(actorUserId, grantId, reason, true);
  }

  async deny(actorUserId: string, grantId: string, reason: string) {
    return this.decide(actorUserId, grantId, reason, false);
  }

  private async decide(actorUserId: string, grantId: string, reason: string, approve: boolean) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 2000) {
      throw new BadRequestException('A decision reason of 5 to 2000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PlatformSensitiveAccessGrant);
      const grant = await repository.findOne({
        where: { id: grantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!grant) throw new NotFoundException('Sensitive access request not found.');
      if (grant.status !== PlatformSensitiveAccessStatus.PENDING) {
        throw new ConflictException('This sensitive access request has already received a decision.');
      }
      if (grant.requesterUserId === actorUserId) {
        throw new ForbiddenException('The requester cannot approve or deny their own sensitive access request.');
      }
      const approver = await manager.getRepository(User).findOne({
        where: { id: actorUserId, status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED, deactivatedAt: IsNull() },
        select: { id: true, status: true, approvalStatus: true, deactivatedAt: true },
      });
      if (!approver) throw new ForbiddenException('An approved active account is required to decide a sensitive access request.');
      const isGlobalAdministrator = await this.isGlobalAdministrator(manager, actorUserId);
      const hasExplicitApprovalPermission = await this.hasExplicitPermission(manager, actorUserId, 'platform.sensitive_access.approve');
      const requesterIsGlobalAdministrator = await this.isGlobalAdministrator(manager, grant.requesterUserId);
      if (!isGlobalAdministrator && !hasExplicitApprovalPermission) {
        throw new ForbiddenException('An authorized independent sensitive-access approver is required.');
      }
      if (requesterIsGlobalAdministrator && (isGlobalAdministrator || !hasExplicitApprovalPermission)) {
        throw new ForbiddenException('A Global Administrator sensitive-access request requires approval from a different, non-Global-Administrator security approver.');
      }
      const now = new Date();
      grant.approverUserId = actorUserId;
      if (approve) {
        grant.status = PlatformSensitiveAccessStatus.APPROVED;
        grant.approvedAt = now;
        grant.expiresAt = new Date(now.getTime() + grant.requestedDurationMinutes * 60_000);
      } else {
        grant.status = PlatformSensitiveAccessStatus.DENIED;
        grant.deniedAt = now;
        grant.denialReason = reason.trim();
      }
      await repository.save(grant);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: approve ? 'platform.sensitive_access.approved' : 'platform.sensitive_access.denied',
        entityType: 'platform_sensitive_access_grant',
        entityId: grant.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: {
          requesterUserId: grant.requesterUserId,
          resourceType: grant.resourceType,
          resourceId: grant.resourceId,
          organizationId: grant.organizationId,
          purpose: grant.purpose,
          caseReference: grant.caseReference,
          expiresAt: grant.expiresAt?.toISOString() ?? null,
        },
      });
      return grant;
    });
  }

  async revoke(actorUserId: string, grantId: string, reason: string) {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 2000) {
      throw new BadRequestException('A revocation reason of 5 to 2000 characters is required.');
    }
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PlatformSensitiveAccessGrant);
      const grant = await repository.findOne({ where: { id: grantId }, lock: { mode: 'pessimistic_write' } });
      if (!grant) throw new NotFoundException('Sensitive access request not found.');
      if (grant.status !== PlatformSensitiveAccessStatus.APPROVED) {
        throw new ConflictException('Only an approved sensitive access grant can be revoked.');
      }
      const isGlobalAdministrator = await this.isGlobalAdministrator(manager, actorUserId);
      const hasExplicitApprovalPermission = await this.hasExplicitPermission(manager, actorUserId, 'platform.sensitive_access.approve');
      if (actorUserId !== grant.requesterUserId && actorUserId !== grant.approverUserId && !isGlobalAdministrator && !hasExplicitApprovalPermission) {
        throw new ForbiddenException('Only the requester, approver or authorized security administrator may revoke this grant.');
      }
      grant.status = PlatformSensitiveAccessStatus.REVOKED;
      grant.revokedAt = new Date();
      grant.revocationReason = reason.trim();
      await repository.save(grant);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'platform.sensitive_access.revoked',
        entityType: 'platform_sensitive_access_grant',
        entityId: grant.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: { requesterUserId: grant.requesterUserId, organizationId: grant.organizationId },
      });
      return grant;
    });
  }

  async assertActiveGrant(actorUserId: string, resourceType: 'organization_evidence', resourceId: string, organizationId: string): Promise<PlatformSensitiveAccessGrant | null>;
  async assertActiveGrant(actorUserId: string, resourceType: 'platform_user_directory' | 'platform_organization_directory', resourceId: string, organizationId: null): Promise<PlatformSensitiveAccessGrant | null>;
  async assertActiveGrant(actorUserId: string, resourceType: 'organization_evidence' | 'platform_user_directory' | 'platform_organization_directory', resourceId: string, organizationId: string | null) {
    // Global Administrator standing authority includes organisation registration
    // evidence review. This is part of the single organisation-approval authority,
    // not a separate sensitive-access approval that would require a second person.
    // Every access is still recorded; private objects remain server-side and are
    // exposed only through the short-lived, audited download URL.
    const globalAdministrator = typeof this.dataSource.query === 'function'
      ? await this.dataSource.query(
        'SELECT 1 FROM platform_roles WHERE user_id = $1 AND role = $2 AND revoked_at IS NULL LIMIT 1',
        [actorUserId, PlatformRoleName.GLOBAL_ADMINISTRATOR],
      )
      : [];
    if (globalAdministrator.length > 0) {
      if (resourceType === 'organization_evidence') {
        await this.dataSource.getRepository(PlatformAuditLog).save({
          actorUserId,
          action: 'platform.organization_evidence.global_admin_accessed',
          entityType: 'organization',
          entityId: organizationId ?? resourceId,
          outcome: 'success',
          reason: 'Global Administrator organisation approval and evidence-review authority.',
          metadata: { resourceType, resourceId, organizationId, authority: 'global_administrator' },
        });
      }
      return null;
    }
    const now = new Date();
    const grant = await this.dataSource.getRepository(PlatformSensitiveAccessGrant).findOne({
      where: {
        requesterUserId: actorUserId,
        resourceType,
        resourceId,
        organizationId: organizationId === null ? IsNull() : organizationId,
        status: PlatformSensitiveAccessStatus.APPROVED,
        expiresAt: MoreThan(now),
      },
    });
    if (!grant) {
      await this.dataSource.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'platform.sensitive_access.denied',
        entityType: resourceType,
        entityId: resourceId,
        outcome: 'denied',
        reason: 'No active purpose-bound sensitive access grant.',
        metadata: { organizationId, resourceType },
      });
      throw new ForbiddenException('A separately approved, active purpose-bound access grant is required for this private evidence.');
    }
    await this.dataSource.getRepository(PlatformAuditLog).save({
      actorUserId,
      action: 'platform.sensitive_access.used',
      entityType: resourceType,
      entityId: resourceId,
      outcome: 'success',
      reason: grant.reason,
      metadata: {
        grantId: grant.id,
        organizationId,
        purpose: grant.purpose,
        caseReference: grant.caseReference,
        expiresAt: grant.expiresAt?.toISOString() ?? null,
      },
    });
    return grant;
  }

  private async isGlobalAdministrator(manager: { query: (sql: string, parameters?: unknown[]) => Promise<unknown[]> }, userId: string) {
    const rows = await manager.query(
      'SELECT 1 FROM platform_roles WHERE user_id = $1 AND role = $2 AND revoked_at IS NULL LIMIT 1',
      [userId, PlatformRoleName.GLOBAL_ADMINISTRATOR],
    );
    return rows.length > 0;
  }

  private async hasExplicitPermission(
    manager: { query: (sql: string, parameters?: unknown[]) => Promise<unknown[]> },
    userId: string,
    permissionKey: string,
  ) {
    const rows = await manager.query(`
      SELECT 1
      FROM platform_roles role
      JOIN platform_role_permissions role_permission ON role_permission.platform_role_id = role.id
      JOIN permissions permission ON permission.id = role_permission.permission_id
      WHERE role.user_id = $1
        AND role.revoked_at IS NULL
        AND role.role <> $2
        AND permission.key = $3
        AND permission.scope = 'platform'
      LIMIT 1
    `, [userId, PlatformRoleName.GLOBAL_ADMINISTRATOR, permissionKey]);
    return rows.length > 0;
  }
}

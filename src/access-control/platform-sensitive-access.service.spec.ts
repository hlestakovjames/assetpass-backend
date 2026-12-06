import { ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { Organization, OrganizationStatus } from '../organizations/entities/organization.entity';
import { User, UserApprovalStatus, UserStatus } from '../identity/entities/user.entity';
import { PlatformSensitiveAccessGrant, PlatformSensitiveAccessStatus } from './entities/platform-sensitive-access-grant.entity';
import { PlatformSensitiveAccessService } from './platform-sensitive-access.service';

describe('PlatformSensitiveAccessService', () => {
  const actorId = '11111111-1111-4111-8111-111111111111';
  const organizationId = '22222222-2222-4222-8222-222222222222';

  it('allows the Global Administrator to access platform directories without a temporary grant', async () => {
    const auditSave = jest.fn().mockResolvedValue({});
    const query = jest.fn().mockResolvedValue([{ id: 'global-role' }]);
    const grantRepository = { findOne: jest.fn() };
    const dataSource = {
      query,
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.assertActiveGrant(
      actorId, 'platform_user_directory', '00000000-0000-4000-8000-000000000001', null,
    )).resolves.toBeNull();
    await expect(service.assertActiveGrant(
      actorId, 'platform_organization_directory', '00000000-0000-4000-8000-000000000002', null,
    )).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
    expect(grantRepository.findOne).not.toHaveBeenCalled();
    expect(auditSave).not.toHaveBeenCalled();
  });

  it('prevents the Global Administrator from creating a redundant organization-evidence access request', async () => {
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = {
      findOneBy: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((value) => value),
      save: jest.fn(),
    };
    const userRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: actorId, status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED, deactivatedAt: null,
      }),
    };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === User ? userRepository
        : entity === PlatformSensitiveAccessGrant ? grantRepository : { save: auditSave }),
      query: jest.fn().mockResolvedValue([{ role: 'Global Administrator' }]),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.requestAccess(actorId, {
      resourceType: 'organization_evidence',
      resourceId: organizationId,
      organizationId,
      purpose: 'legal_compliance',
      caseReference: 'COMPLIANCE-2026-001',
      reason: 'Review submitted organization authority evidence.',
      durationMinutes: 15,
    })).rejects.toThrow('Global Administrator organisation evidence review is part of the organisation approval workflow');

    expect(grantRepository.save).not.toHaveBeenCalled();
    expect(auditSave).not.toHaveBeenCalled();
  });

  it('allows a platform reviewer to request time-limited evidence access while an organization is pending review', async () => {
    const savedAudit = jest.fn().mockResolvedValue({});
    const savedGrant = {
      id: 'grant-1',
      requesterUserId: actorId,
      resourceType: 'organization_evidence',
      resourceId: organizationId,
      organizationId,
      purpose: 'legal_compliance',
      caseReference: 'CASE-2026-0042',
      reason: 'Review evidence for the documented compliance case.',
      status: PlatformSensitiveAccessStatus.PENDING,
      requestedDurationMinutes: 15,
    };
    const grantRepository = {
      findOneBy: jest.fn().mockResolvedValue(null),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value) => value),
      save: jest.fn().mockResolvedValue(savedGrant),
    };
    const userRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: actorId, status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED, deactivatedAt: null,
      }),
    };
    const organizationRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: organizationId, status: OrganizationStatus.PENDING_REVIEW }),
    };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === User) return userRepository;
        if (entity === Organization) return organizationRepository;
        if (entity === PlatformSensitiveAccessGrant) return grantRepository;
        return { save: savedAudit };
      }),
      query: jest.fn().mockResolvedValue([{ id: 'platform-role-1' }]),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    const result = await service.requestAccess(actorId, {
      resourceType: 'organization_evidence',
      resourceId: organizationId,
      organizationId,
      purpose: 'legal_compliance',
      caseReference: 'CASE-2026-0042',
      reason: 'Review evidence for the documented compliance case.',
      durationMinutes: 15,
    });

    expect(result).toMatchObject({ id: 'grant-1', status: PlatformSensitiveAccessStatus.PENDING });
    expect(organizationRepository.findOneBy).toHaveBeenCalledWith({
      id: organizationId,
      status: expect.anything(),
    });
    expect(savedAudit).toHaveBeenCalledWith(expect.objectContaining({
      action: 'platform.sensitive_access.requested',
      actorUserId: actorId,
    }));
  });

  it('supports a separate global user-directory grant without an organization scope', async () => {
    const directoryId = '00000000-0000-4000-8000-000000000001';
    const auditSave = jest.fn().mockResolvedValue({});
    const grant = { id: 'directory-grant-1', resourceType: 'platform_user_directory', resourceId: directoryId, organizationId: null, status: PlatformSensitiveAccessStatus.PENDING };
    const grantRepository = {
      findOneBy: jest.fn().mockResolvedValue(null),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value) => value),
      save: jest.fn().mockResolvedValue(grant),
    };
    const userRepository = {
      findOne: jest.fn().mockResolvedValue({ id: actorId, status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED, deactivatedAt: null }),
    };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === User ? userRepository
        : entity === PlatformSensitiveAccessGrant ? grantRepository : { save: auditSave }),
      query: jest.fn().mockResolvedValue([{ id: 'platform-role-1' }]),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    const result = await service.requestAccess(actorId, {
      resourceType: 'platform_user_directory',
      resourceId: directoryId,
      organizationId: null,
      purpose: 'security_incident',
      caseReference: 'SEC-2026-0042',
      reason: 'Investigate the documented platform security incident.',
      durationMinutes: 10,
    });

    expect(result).toMatchObject({ id: 'directory-grant-1', organizationId: null, status: PlatformSensitiveAccessStatus.PENDING });
    expect(grantRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      resourceType: 'platform_user_directory',
      resourceId: directoryId,
      organizationId: null,
    }));
  });

  it('denies private evidence access without an active approved grant and audits the denial', async () => {
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = { findOne: jest.fn().mockResolvedValue(null) };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository
        : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.assertActiveGrant(actorId, 'organization_evidence', organizationId, organizationId))
      .rejects.toBeInstanceOf(ForbiddenException);

    expect(grantRepository.findOne).toHaveBeenCalled();
    expect(auditSave).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: actorId,
      action: 'platform.sensitive_access.denied',
      outcome: 'denied',
    }));
  });

  it('checks a separate approved grant for the global user directory', async () => {
    const directoryId = '00000000-0000-4000-8000-000000000001';
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: 'directory-grant-1',
        requesterUserId: actorId,
        resourceType: 'platform_user_directory',
        resourceId: directoryId,
        organizationId: null,
        purpose: 'security_incident',
        caseReference: 'SEC-2026-0042',
        reason: 'Investigate the documented platform security incident.',
        status: PlatformSensitiveAccessStatus.APPROVED,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      }),
    };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    const grant = await service.assertActiveGrant(actorId, 'platform_user_directory', directoryId, null);

    expect(grant.id).toBe('directory-grant-1');
    expect(grantRepository.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: expect.anything(), resourceType: 'platform_user_directory' }),
    }));
  });

  it('denies an expired user-directory grant before any protected record can be exposed', async () => {
    const directoryId = '00000000-0000-4000-8000-000000000001';
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = { findOne: jest.fn().mockResolvedValue(null) };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.assertActiveGrant(actorId, 'platform_user_directory', directoryId, null))
      .rejects.toBeInstanceOf(ForbiddenException);

    const lookup = grantRepository.findOne.mock.calls[0][0];
    expect(lookup.where).toEqual(expect.objectContaining({
      requesterUserId: actorId,
      resourceType: 'platform_user_directory',
      resourceId: directoryId,
      organizationId: expect.anything(),
      status: PlatformSensitiveAccessStatus.APPROVED,
      expiresAt: expect.anything(),
    }));
    expect(auditSave).toHaveBeenCalledWith(expect.objectContaining({
      action: 'platform.sensitive_access.denied',
      outcome: 'denied',
    }));
  });

  it('denies a user-directory grant that belongs to a different requester', async () => {
    const directoryId = '00000000-0000-4000-8000-000000000001';
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = { findOne: jest.fn().mockResolvedValue(null) };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.assertActiveGrant(actorId, 'platform_user_directory', directoryId, null))
      .rejects.toBeInstanceOf(ForbiddenException);

    expect(grantRepository.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        requesterUserId: actorId,
        resourceType: 'platform_user_directory',
        resourceId: directoryId,
        status: PlatformSensitiveAccessStatus.APPROVED,
      }),
    }));
    expect(auditSave).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: actorId,
      action: 'platform.sensitive_access.denied',
    }));
  });

  it('checks a separate approved grant for the platform organization directory', async () => {
    const directoryId = '00000000-0000-4000-8000-000000000002';
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: 'organization-directory-grant-1',
        requesterUserId: actorId,
        resourceType: 'platform_organization_directory',
        resourceId: directoryId,
        organizationId: null,
        purpose: 'legal_compliance',
        caseReference: 'REG-2026-0042',
        reason: 'Review the documented organization registration case.',
        status: PlatformSensitiveAccessStatus.APPROVED,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      }),
    };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    const grant = await service.assertActiveGrant(
      actorId, 'platform_organization_directory', directoryId, null,
    );

    expect(grant.id).toBe('organization-directory-grant-1');
  });

  it('audits each use of an active, approved, purpose-bound grant', async () => {
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: 'grant-1',
        requesterUserId: actorId,
        resourceType: 'organization_evidence',
        resourceId: organizationId,
        organizationId,
        purpose: 'legal_compliance',
        caseReference: 'CASE-2026-0042',
        reason: 'Review evidence for the documented compliance case.',
        status: PlatformSensitiveAccessStatus.APPROVED,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      }),
    };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository
        : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    const grant = await service.assertActiveGrant(actorId, 'organization_evidence', organizationId, organizationId);

    expect(grant.id).toBe('grant-1');
    expect(auditSave).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: actorId,
      action: 'platform.sensitive_access.used',
      reason: 'Review evidence for the documented compliance case.',
      metadata: expect.objectContaining({ grantId: 'grant-1', purpose: 'legal_compliance', caseReference: 'CASE-2026-0042' }),
    }));
  });

  it('requires a grant scoped to the exact organization and resource', async () => {
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = { findOne: jest.fn().mockResolvedValue(null) };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.assertActiveGrant(
      actorId, 'organization_evidence', organizationId, '33333333-3333-4333-8333-333333333333',
    )).rejects.toBeInstanceOf(ForbiddenException);

    expect(grantRepository.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        requesterUserId: actorId,
        resourceType: 'organization_evidence',
        resourceId: organizationId,
        organizationId: '33333333-3333-4333-8333-333333333333',
        status: PlatformSensitiveAccessStatus.APPROVED,
      }),
    }));
  });

  it('allows the Global Administrator to review organisation evidence without a second-person grant and audits each access', async () => {
    const globalAdministratorId = '44444444-4444-4444-8444-444444444444';
    const auditSave = jest.fn().mockResolvedValue({});
    const grantRepository = { findOne: jest.fn() };
    const query = jest.fn().mockResolvedValue([{ id: 'global-admin-role' }]);
    const dataSource = {
      query,
      getRepository: jest.fn((entity: unknown) => entity === PlatformSensitiveAccessGrant
        ? grantRepository : { save: auditSave }),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.assertActiveGrant(
      globalAdministratorId, 'organization_evidence', organizationId, organizationId,
    )).resolves.toBeNull();

    expect(query).toHaveBeenCalledWith(expect.stringContaining('platform_roles'), [
      globalAdministratorId, 'Global Administrator',
    ]);
    expect(grantRepository.findOne).not.toHaveBeenCalled();
    expect(auditSave).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: globalAdministratorId,
      action: 'platform.organization_evidence.global_admin_accessed',
      entityType: 'organization',
      entityId: organizationId,
      outcome: 'success',
      metadata: expect.objectContaining({ authority: 'global_administrator' }),
    }));
  });

  it('allows a separately authorized non-Global-Administrator to approve a Global Administrator request', async () => {
    const requesterId = '55555555-5555-4555-8555-555555555555';
    const grant = {
      id: 'grant-global-request',
      requesterUserId: requesterId,
      status: PlatformSensitiveAccessStatus.PENDING,
      requestedDurationMinutes: 10,
      resourceType: 'platform_user_directory',
      resourceId: '00000000-0000-4000-8000-000000000001',
      organizationId: null,
      purpose: 'security_incident',
      caseReference: 'SEC-2026-0099',
      reason: 'Investigate the documented security incident.',
    };
    const grantRepository = {
      findOne: jest.fn().mockResolvedValue(grant),
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const userRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: actorId, status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED, deactivatedAt: null,
      }),
    };
    const auditSave = jest.fn().mockResolvedValue({});
    const query = jest.fn(async (_sql: string, parameters?: unknown[]) => {
      if (parameters?.[0] === requesterId && parameters?.[1] === 'Global Administrator') return [{ id: 'global-role' }];
      if (parameters?.[0] === actorId && parameters?.[2] === 'platform.sensitive_access.approve') return [{ id: 'approval-permission' }];
      if (parameters?.[0] === actorId && parameters?.[1] === 'Global Administrator') return [];
      return [];
    });
    const dataSource = {
      transaction: jest.fn(async (callback: (manager: unknown) => Promise<unknown>) => callback({
        getRepository: (entity: unknown) => entity === PlatformSensitiveAccessGrant
          ? grantRepository : entity === User ? userRepository : { save: auditSave },
        query,
      })),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    const result = await service.approve(actorId, grant.id, 'Independent security approval.');

    expect(result.status).toBe(PlatformSensitiveAccessStatus.APPROVED);
    expect(result.approverUserId).toBe(actorId);
    expect(result.expiresAt).toBeInstanceOf(Date);
    expect(auditSave).toHaveBeenCalledWith(expect.objectContaining({
      action: 'platform.sensitive_access.approved',
      actorUserId: actorId,
    }));
  });

  it('allows the original requester to revoke their own approved sensitive access grant', async () => {
    const grant = {
      id: 'grant-1',
      requesterUserId: actorId,
      approverUserId: '33333333-3333-4333-8333-333333333333',
      resourceType: 'organization_evidence',
      resourceId: organizationId,
      organizationId,
      status: PlatformSensitiveAccessStatus.APPROVED,
      expiresAt: new Date(Date.now() + 10 * 60_000),
    };
    const grantRepository = {
      findOne: jest.fn().mockResolvedValue(grant),
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const auditSave = jest.fn().mockResolvedValue({});
    const query = jest.fn().mockResolvedValue([]);
    const dataSource = {
      transaction: jest.fn(async (callback: (manager: unknown) => Promise<unknown>) => callback({
        getRepository: (entity: unknown) => entity === PlatformSensitiveAccessGrant
          ? grantRepository : { save: auditSave },
        query,
      })),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    const result = await service.revoke(actorId, 'grant-1', 'The requested review is complete.');

    expect(result.status).toBe(PlatformSensitiveAccessStatus.REVOKED);
    expect(grantRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      revokedAt: expect.any(Date),
      revocationReason: 'The requested review is complete.',
    }));
    expect(auditSave).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: actorId,
      action: 'platform.sensitive_access.revoked',
      reason: 'The requested review is complete.',
    }));
  });

  it('denies revocation by a third party without requester or approval authority', async () => {
    const grant = {
      id: 'grant-1',
      requesterUserId: '33333333-3333-4333-8333-333333333333',
      approverUserId: '44444444-4444-4444-8444-444444444444',
      status: PlatformSensitiveAccessStatus.APPROVED,
    };
    const grantRepository = {
      findOne: jest.fn().mockResolvedValue(grant),
      save: jest.fn(),
    };
    const query = jest.fn().mockResolvedValue([]);
    const dataSource = {
      transaction: jest.fn(async (callback: (manager: unknown) => Promise<unknown>) => callback({
        getRepository: (entity: unknown) => entity === PlatformSensitiveAccessGrant ? grantRepository : {},
        query,
      })),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.revoke(actorId, 'grant-1', 'Unauthorized third-party attempt.'))
      .rejects.toBeInstanceOf(ForbiddenException);

    expect(grantRepository.save).not.toHaveBeenCalled();
  });

  it('rejects self-approval of a sensitive access request', async () => {
    const grantRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: 'grant-1',
        requesterUserId: actorId,
        status: PlatformSensitiveAccessStatus.PENDING,
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (callback: (manager: unknown) => Promise<unknown>) => callback({
        getRepository: (entity: unknown) => entity === PlatformSensitiveAccessGrant ? grantRepository : {},
        query: jest.fn(),
      })),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.approve(actorId, 'grant-1', 'Self approval attempt.'))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires a non-Global-Administrator approver for a Global Administrator request', async () => {
    const grantRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: 'grant-1',
        requesterUserId: '33333333-3333-4333-8333-333333333333',
        status: PlatformSensitiveAccessStatus.PENDING,
      }),
    };
    const userRepository = {
      findOne: jest.fn().mockResolvedValue({ id: actorId }),
    };
    const query = jest.fn(async (_sql: string, parameters?: unknown[]) => {
      if (parameters?.[0] === actorId && parameters?.[1] === 'Global Administrator') return [];
      if (parameters?.[0] === actorId && parameters?.[1] === 'Global Administrator' && parameters?.[2]) return [];
      if (parameters?.[0] === '33333333-3333-4333-8333-333333333333') return [{ id: 'role-global' }];
      return [];
    });
    const dataSource = {
      transaction: jest.fn(async (callback: (manager: unknown) => Promise<unknown>) => callback({
        getRepository: (entity: unknown) => entity === PlatformSensitiveAccessGrant ? grantRepository : userRepository,
        query,
      })),
    } as unknown as DataSource;
    const service = new PlatformSensitiveAccessService(dataSource);

    await expect(service.approve(actorId, 'grant-1', 'Independent review decision.'))
      .rejects.toBeInstanceOf(ForbiddenException);
  });
});

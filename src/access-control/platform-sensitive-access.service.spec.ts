import { ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { PlatformSensitiveAccessGrant, PlatformSensitiveAccessStatus } from './entities/platform-sensitive-access-grant.entity';
import { PlatformSensitiveAccessService } from './platform-sensitive-access.service';

describe('PlatformSensitiveAccessService', () => {
  const actorId = '11111111-1111-4111-8111-111111111111';
  const organizationId = '22222222-2222-4222-8222-222222222222';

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

import { DataSource, EntityManager } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { User } from '../identity/entities/user.entity';
import { Organization } from './entities/organization.entity';
import { OrganizationMembership } from './entities/organization-membership.entity';
import {
  OrganizationGovernanceAppointment,
  OrganizationGovernanceAppointmentStatus,
  OrganizationGovernanceAppointmentType,
} from './entities/organization-governance-appointment.entity';
import {
  OrganizationGovernanceSuccession,
  OrganizationGovernanceSuccessionStatus,
} from './entities/organization-governance-succession.entity';
import { OrganizationsService } from './organizations.service';

describe('Founding Owner succession operational-role separation', () => {
  it('accepts governance succession without granting the successor an Asset Manager role', async () => {
    const outgoing = {
      id: 'outgoing-appointment',
      organizationId: 'organization-1',
      userId: 'outgoing-user',
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      revokedAt: null,
      reason: 'Initial Founding Owner',
    };
    const succession = {
      id: 'succession-1',
      organizationId: 'organization-1',
      successionType: 'routine',
      status: OrganizationGovernanceSuccessionStatus.PENDING_ACCEPTANCE,
      outgoingOwnerUserId: 'outgoing-user',
      proposedSuccessorUserId: 'successor-user',
      approvedByUserId: 'independent-asset-manager',
      reason: 'Planned governance transition',
    };
    const appointmentRepo = {
      findOne: jest.fn().mockResolvedValue(outgoing),
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ ...value, id: value.id ?? 'incoming-appointment' })),
    };
    const successionRepo = {
      findOne: jest.fn().mockResolvedValue(succession),
      save: jest.fn(async (value) => value),
    };
    const userRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 'successor-user', status: 'active', emailVerifiedAt: new Date(), deactivatedAt: null,
      }),
    };
    const membershipRepo = {
      findOneBy: jest.fn().mockResolvedValue({
        id: 'successor-membership', organizationId: 'organization-1',
        userId: 'successor-user', status: 'active',
      }),
    };
    const auditRepo = { save: jest.fn(async (value) => value) };
    const repositories = new Map<unknown, unknown>([
      [OrganizationGovernanceAppointment, appointmentRepo],
      [OrganizationGovernanceSuccession, successionRepo],
      [User, userRepo],
      [OrganizationMembership, membershipRepo],
      [PlatformAuditLog, auditRepo],
    ]);
    const manager = {
      query: jest.fn().mockResolvedValue([{ id: 'organization-1' }]),
      getRepository: jest.fn((entity: unknown) => repositories.get(entity)),
    };
    const dataSource = {
      transaction: jest.fn(async (callback: (value: EntityManager) => unknown) =>
        callback(manager as unknown as EntityManager)),
    };
    const service = new OrganizationsService(
      dataSource as unknown as DataSource,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.acceptFoundingOwnerSuccession(
      'successor-user', 'organization-1', 'succession-1',
    );

    expect(result).toEqual(expect.objectContaining({
      successionId: 'succession-1',
      status: OrganizationGovernanceSuccessionStatus.COMPLETED,
      foundingOwnerUserId: 'successor-user',
    }));
    expect(outgoing.status).toBe(OrganizationGovernanceAppointmentStatus.SUPERSEDED);
    expect(appointmentRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: 'organization-1',
      userId: 'successor-user',
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
    }));
    expect(appointmentRepo.save).toHaveBeenCalledTimes(2);
    expect(succession.status).toBe(OrganizationGovernanceSuccessionStatus.COMPLETED);
    expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: 'successor-user',
      action: 'organization.founding_owner.succession.completed',
    }));
    expect(manager.query).toHaveBeenCalledTimes(1);
    expect(manager.query.mock.calls[0][0]).toContain('FOR UPDATE');
    expect([...repositories.keys()]).not.toContain('organization_membership_roles');
  });
});

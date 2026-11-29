import { BadRequestException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { Permission } from '../access-control/entities/permission.entity';
import { OrganizationMembershipRole } from '../access-control/entities/organization-membership-role.entity';
import { OrganizationRole } from '../access-control/entities/organization-role.entity';
import { OrganizationRolePermission } from '../access-control/entities/organization-role-permission.entity';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { User } from '../identity/entities/user.entity';
import { LocationsService } from '../locations/locations.service';
import { OrganizationDepartment, OrganizationDepartmentStatus } from './entities/organization-department.entity';
import { OrganizationMembershipDepartment } from './entities/organization-membership-department.entity';
import { OrganizationMembership, OrganizationMembershipStatus } from './entities/organization-membership.entity';
import { Organization, OrganizationStatus } from './entities/organization.entity';
import { OrganizationsService } from './organizations.service';

describe('Organization department administration', () => {
  const organizationId = '44444444-4444-4444-8444-444444444444';
  const actorUserId = '11111111-1111-4111-8111-111111111111';
  const membershipId = '22222222-2222-4222-8222-222222222222';
  const departmentId = '33333333-3333-4333-8333-333333333333';

  function createHarness(options: {
    parentDepartment?: Record<string, unknown> | null;
    membership?: Record<string, unknown> | null;
    assignment?: Record<string, unknown> | null;
  } = {}) {
    const permissionBuilder = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(1),
    };
    const organizationRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: organizationId, status: OrganizationStatus.ACTIVE }),
    };
    const membershipRepository = {
      findOneBy: jest.fn().mockResolvedValue(options.membership === undefined ? {
        id: membershipId, organizationId, userId: '55555555-5555-4555-8555-555555555555',
        status: OrganizationMembershipStatus.ACTIVE,
      } : options.membership),
      createQueryBuilder: jest.fn().mockReturnValue(permissionBuilder),
    };
    const departmentRepository = {
      create: jest.fn((value) => value),
      findOneBy: jest.fn(async (where: Record<string, unknown>) => {
        if ('parentDepartmentId' in where) return null;
        if ('id' in where) return options.parentDepartment ?? {
          id: departmentId, organizationId, code: 'FIN', name: 'Finance',
          status: OrganizationDepartmentStatus.ACTIVE,
        };
        return null;
      }),
      save: jest.fn(async (value) => ({ id: departmentId, ...value })),
    };
    const assignmentRepository = {
      create: jest.fn((value) => value),
      findOneBy: jest.fn().mockResolvedValue(null),
      findOne: jest.fn().mockResolvedValue(options.assignment ?? {
        id: 'assignment-1', organizationId, departmentId, membershipId, revokedAt: null,
      }),
      save: jest.fn(async (value) => ({ id: 'assignment-1', ...value })),
    };
    const auditRepository = { save: jest.fn().mockResolvedValue({}) };
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: jest.fn((entity: unknown) => {
        if (entity === Organization) return organizationRepository;
        if (entity === OrganizationMembership) return membershipRepository;
        if (entity === OrganizationDepartment) return departmentRepository;
        if (entity === OrganizationMembershipDepartment) return assignmentRepository;
        if (entity === PlatformAuditLog) return auditRepository;
        return {};
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (callback: (manager: unknown) => Promise<unknown>) => callback(manager)),
      getRepository: jest.fn((entity: unknown) => entity === OrganizationGovernanceAppointment ? {} : {}),
    } as unknown as DataSource;
    const service = new OrganizationsService(
      dataSource,
      organizationRepository as unknown as Repository<Organization>,
      membershipRepository as unknown as Repository<OrganizationMembership>,
      {} as Repository<OrganizationRole>,
      {} as Repository<OrganizationMembershipRole>,
      {} as Repository<OrganizationRolePermission>,
      {} as Repository<Permission>,
      {} as Repository<User>,
      {} as LocationsService,
    );
    return { service, departmentRepository, assignmentRepository, auditRepository, manager };
  }

  it('creates an organization-scoped department and records its creation audit', async () => {
    const { service, departmentRepository, auditRepository } = createHarness();

    const result = await service.createDepartment(actorUserId, organizationId, {
      code: 'fin', name: 'Finance', description: 'Finance operations',
    });

    expect(result).toMatchObject({ id: departmentId, organizationId, code: 'FIN', name: 'Finance' });
    expect(departmentRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      organizationId, code: 'FIN', name: 'Finance', status: OrganizationDepartmentStatus.ACTIVE,
    }));
    expect(auditRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'organization.department.created', actorUserId,
    }));
  });

  it('rejects a parent department that is not active in the same organization', async () => {
    const { service, departmentRepository } = createHarness({ parentDepartment: null });

    await expect(service.createDepartment(actorUserId, organizationId, {
      code: 'FIN-OPS', name: 'Finance Operations', parentDepartmentId: '99999999-9999-4999-8999-999999999999',
    })).rejects.toBeInstanceOf(BadRequestException);

    expect(departmentRepository.save).not.toHaveBeenCalled();
  });

  it('assigns an active member to an active department with a reason and audit event', async () => {
    const { service, assignmentRepository, auditRepository } = createHarness();

    const result = await service.assignMemberToDepartment(
      actorUserId, organizationId, departmentId, membershipId, 'Assign for finance duties.',
    );

    expect(result).toMatchObject({
      id: 'assignment-1', organizationId, departmentId, membershipId, reason: 'Assign for finance duties.',
    });
    expect(assignmentRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      organizationId, departmentId, membershipId, assignedByUserId: actorUserId,
    }));
    expect(auditRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'organization.department.member.assigned', reason: 'Assign for finance duties.',
    }));
  });

  it('revokes an active department assignment with a reason and audit event', async () => {
    const { service, assignmentRepository, auditRepository } = createHarness();

    const result = await service.revokeMemberFromDepartment(
      actorUserId, organizationId, departmentId, membershipId, 'Department responsibilities ended.',
    );

    expect(result).toEqual({ id: 'assignment-1', revoked: true });
    expect(assignmentRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      revokedAt: expect.any(Date), revokedByUserId: actorUserId,
      reason: 'Department responsibilities ended.',
    }));
    expect(auditRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'organization.department.member.assignment_revoked',
      reason: 'Department responsibilities ended.',
    }));
  });

  it('requires a reason for department assignment and revocation', async () => {
    const { service, manager } = createHarness();

    await expect(service.assignMemberToDepartment(actorUserId, organizationId, departmentId, membershipId, ''))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.revokeMemberFromDepartment(actorUserId, organizationId, departmentId, membershipId, ''))
      .rejects.toBeInstanceOf(BadRequestException);

    expect(manager.getRepository).not.toHaveBeenCalled();
  });
});

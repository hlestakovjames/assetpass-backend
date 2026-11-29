import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { Permission } from '../access-control/entities/permission.entity';
import { OrganizationMembershipRole } from '../access-control/entities/organization-membership-role.entity';
import { OrganizationRole } from '../access-control/entities/organization-role.entity';
import { OrganizationRolePermission } from '../access-control/entities/organization-role-permission.entity';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { User } from '../identity/entities/user.entity';
import { OrganizationDepartment, OrganizationDepartmentStatus } from './entities/organization-department.entity';
import { OrganizationGovernanceAppointment } from './entities/organization-governance-appointment.entity';
import { OrganizationMembershipDepartment } from './entities/organization-membership-department.entity';
import { OrganizationMembership, OrganizationMembershipStatus } from './entities/organization-membership.entity';
import { Organization, OrganizationStatus } from './entities/organization.entity';
import { OrganizationsService } from './organizations.service';
import { LocationsService } from '../locations/locations.service';

describe('Organization department resource scope', () => {
  const organizationId = '44444444-4444-4444-8444-444444444444';
  const userId = '11111111-1111-4111-8111-111111111111';
  const membershipId = '22222222-2222-4222-8222-222222222222';
  const departmentId = '33333333-3333-4333-8333-333333333333';

  function createService() {
    const permissionBuilder = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(1),
    };
    const organizations = {
      findOneBy: jest.fn().mockResolvedValue({ id: organizationId, status: OrganizationStatus.ACTIVE }),
    };
    const memberships = {
      createQueryBuilder: jest.fn().mockReturnValue(permissionBuilder),
      findOneBy: jest.fn().mockResolvedValue({
        id: membershipId, organizationId, userId, status: OrganizationMembershipStatus.ACTIVE,
      }),
      find: jest.fn().mockResolvedValue([]),
    };
    const departments = {
      find: jest.fn().mockResolvedValue([{
        id: departmentId, organizationId, code: 'FIN', name: 'Finance',
        status: OrganizationDepartmentStatus.ACTIVE,
      }]),
      findOneBy: jest.fn().mockResolvedValue({
        id: departmentId, organizationId, code: 'FIN', name: 'Finance',
        status: OrganizationDepartmentStatus.ACTIVE,
      }),
    };
    const membershipDepartments = {
      find: jest.fn().mockResolvedValue([{ id: 'assignment-1', departmentId, membershipId }]),
      findOneBy: jest.fn().mockResolvedValue({ id: 'assignment-1', departmentId, membershipId }),
    };
    const governanceAppointments = {
      findOneBy: jest.fn().mockResolvedValue(null),
    };
    const dataSource = {
      manager: { query: jest.fn().mockResolvedValue([]) },
      getRepository: jest.fn((entity: unknown) => {
        if (entity === OrganizationDepartment) return departments;
        if (entity === OrganizationMembershipDepartment) return membershipDepartments;
        if (entity === OrganizationGovernanceAppointment) return governanceAppointments;
        return {};
      }),
    } as unknown as DataSource;
    const service = new OrganizationsService(
      dataSource,
      organizations as unknown as Repository<Organization>,
      memberships as unknown as Repository<OrganizationMembership>,
      {} as Repository<OrganizationRole>,
      {} as Repository<OrganizationMembershipRole>,
      {} as Repository<OrganizationRolePermission>,
      {} as Repository<Permission>,
      {} as Repository<User>,
      {} as LocationsService,
    );
    return { service, dataSource, departments, memberships, membershipDepartments, permissionBuilder };
  }

  it('returns only departments assigned to a Department Manager', async () => {
    const { service, departments, membershipDepartments } = createService();

    const result = await service.listDepartments(userId, organizationId);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(departmentId);
    expect(membershipDepartments.find).toHaveBeenCalledWith({
      where: { organizationId, membershipId, revokedAt: expect.anything() },
    });
    expect(departments.find).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId, id: expect.anything(), status: OrganizationDepartmentStatus.ACTIVE }),
    }));
  });

  it('denies a Department Manager access to members of an unassigned department', async () => {
    const { service, membershipDepartments } = createService();
    membershipDepartments.findOneBy.mockResolvedValue(null);

    await expect(service.listDepartmentMembers(userId, organizationId, departmentId))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not return department members when the department is inactive, even for an Asset Manager', async () => {
    const { service, departments } = createService();
    departments.findOneBy.mockResolvedValue(null);

    await expect(service.listDepartmentMembers(userId, organizationId, departmentId))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not return department members when a Department Manager assignment points to an inactive department', async () => {
    const { service, departments, permissionBuilder } = createService();
    permissionBuilder.getCount
      .mockResolvedValueOnce(1) // organization.departments.read
      .mockResolvedValueOnce(0); // not an organization-wide Asset Manager
    departments.findOneBy.mockResolvedValue(null);

    await expect(service.listDepartmentMembers(userId, organizationId, departmentId))
      .rejects.toBeInstanceOf(NotFoundException);
  });
});

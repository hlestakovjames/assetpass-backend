import { DataSource, Repository } from 'typeorm';
import { OrganizationMembership } from './entities/organization-membership.entity';
import { OrganizationMembershipRole } from '../access-control/entities/organization-membership-role.entity';
import { OrganizationRole } from '../access-control/entities/organization-role.entity';
import { OrganizationsService } from './organizations.service';
import { Organization } from './entities/organization.entity';
import { LocationsService } from '../locations/locations.service';
import { OrganizationRolePermission } from '../access-control/entities/organization-role-permission.entity';
import { Permission } from '../access-control/entities/permission.entity';
import { User } from '../identity/entities/user.entity';

describe('OrganizationsService Asset Manager capacity query', () => {
  const organizationId = '4f4b2c6d-0a32-4b5c-8f6c-b8e4c7b0a111';

  function setup(count = 0) {
    const query = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(count),
    };
    const membershipRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(query),
    };
    const service = new OrganizationsService(
      {} as DataSource,
      {} as Repository<Organization>,
      membershipRepository as unknown as Repository<OrganizationMembership>,
      {} as Repository<OrganizationRole>,
      {} as Repository<OrganizationMembershipRole>,
      {} as Repository<OrganizationRolePermission>,
      {} as Repository<Permission>,
      {} as Repository<User>,
      {} as LocationsService,
    );
    return { service, query, membershipRepository };
  }

  it('counts only active Asset Manager assignments by default', async () => {
    const { service, query } = setup(2);
    await expect((service as any).countActiveAssetManagers(organizationId)).resolves.toBe(2);
    expect(query.innerJoin).toHaveBeenCalledWith(
      OrganizationMembershipRole,
      'assignment',
      'assignment.membership_id = membership.id AND assignment.revoked_at IS NULL',
    );
    expect(query.innerJoin).toHaveBeenCalledWith(
      OrganizationRole,
      'role',
      expect.stringContaining("role.key = :roleKey"),
      { roleKey: 'asset_manager' },
    );
    expect(query.where).toHaveBeenCalledWith('membership.organization_id = :organizationId', { organizationId });
    expect(query.andWhere).toHaveBeenCalledWith(
      'membership.status = :activeStatus',
      { activeStatus: 'active' },
    );
  });

  it('includes pending Asset Manager appointments when reserving the three-manager capacity', async () => {
    const { service, query } = setup(3);
    await expect((service as any).countActiveAssetManagers(organizationId, undefined, true)).resolves.toBe(3);
    expect(query.andWhere).toHaveBeenCalledWith(
      'membership.status IN (:...statuses)',
      { statuses: ['active', 'pending'] },
    );
  });

  it('counts only non-revoked assignments and active system or same-organization roles', async () => {
    const { service, query } = setup(1);
    await service['countActiveAssetManagers'](organizationId);
    const assignmentJoin = query.innerJoin.mock.calls.find(([entity]) => entity === OrganizationMembershipRole)?.[2] as string;
    const roleJoin = query.innerJoin.mock.calls.find(([entity]) => entity === OrganizationRole)?.[2] as string;
    expect(assignmentJoin).toContain('assignment.revoked_at IS NULL');
    expect(roleJoin).toContain('role.is_active = true');
    expect(roleJoin).toContain('role.key = :roleKey');
    expect(roleJoin).toContain('role.organization_id IS NULL OR role.organization_id = membership.organization_id');
  });
});

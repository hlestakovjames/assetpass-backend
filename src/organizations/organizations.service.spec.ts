import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { Permission } from '../access-control/entities/permission.entity';
import { OrganizationMembershipRole } from '../access-control/entities/organization-membership-role.entity';
import { OrganizationRole } from '../access-control/entities/organization-role.entity';
import { OrganizationRolePermission } from '../access-control/entities/organization-role-permission.entity';
import { User, UserStatus } from '../identity/entities/user.entity';
import { Organization, OrganizationStatus } from './entities/organization.entity';
import { OrganizationMembership, OrganizationMembershipStatus } from './entities/organization-membership.entity';
import { OrganizationMembershipEvent, OrganizationMembershipEventType } from './entities/organization-membership-event.entity';
import { OrganizationGovernanceAppointment } from './entities/organization-governance-appointment.entity';
import { OrganizationsService } from './organizations.service';
import { LocationsService } from '../locations/locations.service';

describe('OrganizationsService organization authorization and membership history', () => {
  const organizationId = '4f4b2c6d-0a32-4b5c-8f6c-b8e4c7b0a111';
  const userId = '7d0f9c52-5e6f-4c91-9d4d-1a0a3b2c4d55';

  function createService(permissionCount = 0) {
    const queryBuilder = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(permissionCount),
    };
    const organizations = {
      findOneBy: jest.fn().mockResolvedValue({
        id: organizationId,
        status: OrganizationStatus.ACTIVE,
      }),
    };
    const memberships = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      findOneBy: jest.fn().mockResolvedValue(null),
    };
    const users = { findOne: jest.fn(), find: jest.fn().mockResolvedValue([]) };
    const roles = { find: jest.fn().mockResolvedValue([]) };
    const membershipRoles = { find: jest.fn().mockResolvedValue([]) };
    const rolePermissions = { find: jest.fn().mockResolvedValue([]) };
    const permissions = { find: jest.fn().mockResolvedValue([]) };
    const dataSource = {
      getRepository: jest.fn().mockReturnValue({
        findOneBy: jest.fn().mockResolvedValue(null),
        find: jest.fn().mockResolvedValue([]),
      }),
    } as unknown as DataSource;
    const service = new OrganizationsService(
      dataSource,
      organizations as unknown as Repository<Organization>,
      memberships as unknown as Repository<OrganizationMembership>,
      roles as unknown as Repository<OrganizationRole>,
      membershipRoles as unknown as Repository<OrganizationMembershipRole>,
      rolePermissions as unknown as Repository<OrganizationRolePermission>,
      permissions as unknown as Repository<Permission>,
      users as unknown as Repository<User>,
      { resolveSelection: jest.fn() } as unknown as LocationsService,
    );
    return { service, queryBuilder, users, organizations, memberships, roles, membershipRoles, rolePermissions, permissions, dataSource };
  }

  it('returns only ordinary profile fields after the dedicated profile permission check', async () => {
    const { service, organizations, queryBuilder } = createService(1);
    organizations.findOneBy.mockResolvedValue({
      id: organizationId,
      status: OrganizationStatus.ACTIVE,
      displayName: 'Example Organization',
      category: 'company',
      contactEmail: 'contact@example.test',
      contactPhone: '+254700000000',
      website: 'https://example.test',
      description: 'Example description',
      countryCode: 'KE',
      county: 'Nairobi',
      city: 'Nairobi',
      physicalAddress: 'Example Road',
      postalAddress: 'P.O. Box 100',
      postalCode: '00100',
      legalName: 'Private Legal Name',
      registrationNumber: 'PRIVATE-REG',
      taxIdentifier: 'PRIVATE-TAX',
      status: OrganizationStatus.ACTIVE,
      updatedAt: new Date('2026-11-29T00:00:00.000Z'),
    } as never);
    const profile = await service.getOrganizationProfile(userId, organizationId);
    expect(queryBuilder.getCount).toHaveBeenCalledTimes(1);
    expect(profile).toHaveProperty('contactEmail', 'contact@example.test');
    expect(profile).not.toHaveProperty('legalName');
    expect(profile).not.toHaveProperty('registrationNumber');
    expect(profile).not.toHaveProperty('taxIdentifier');
    expect(profile).not.toHaveProperty('status');
  });

  it('rejects empty organization profile updates before opening a transaction', async () => {
    const { service, dataSource } = createService();
    await expect(service.updateOrganizationProfile(userId, organizationId, {}))
      .rejects.toBeInstanceOf(BadRequestException);
    expect((dataSource as unknown as { transaction?: jest.Mock }).transaction).toBeUndefined();
  });

  it('rejects invalid organization contact details before opening a transaction', async () => {
    const { service, dataSource } = createService();
    await expect(service.updateOrganizationProfile(userId, organizationId, {
      contactEmail: 'not-an-email',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect((dataSource as unknown as { transaction?: jest.Mock }).transaction).toBeUndefined();
  });

  it('denies workspace access when the user has no active organization permission', async () => {
    const { service, queryBuilder } = createService();

    await expect(service.getWorkspace(userId, organizationId)).rejects.toBeInstanceOf(ForbiddenException);

    expect(queryBuilder.getCount).toHaveBeenCalledTimes(1);
    expect(queryBuilder.innerJoin).toHaveBeenCalledWith(
      OrganizationMembershipRole,
      'assignment',
      expect.stringContaining('assignment.revoked_at IS NULL'),
    );
    expect(queryBuilder.innerJoin).toHaveBeenCalledWith(
      OrganizationRole,
      'role',
      expect.stringContaining('role.organization_id = membership.organization_id'),
    );
  });

  it('does not resolve a workspace when the actor has no membership in the requested organization', async () => {
    const { service, queryBuilder, memberships, organizations } = createService(1);
    queryBuilder.getCount.mockResolvedValue(1);
    memberships.findOneBy.mockResolvedValue(null);
    organizations.findOneBy.mockResolvedValue({
      id: organizationId,
      status: OrganizationStatus.ACTIVE,
    } as never);

    await expect(service.getWorkspace(userId, organizationId)).rejects.toBeInstanceOf(NotFoundException);

    expect(memberships.findOneBy).toHaveBeenCalledWith({
      organizationId,
      userId,
      status: OrganizationMembershipStatus.ACTIVE,
    });
  });

  it('returns only a minimal organization summary to ordinary active workspace members', async () => {
    const { service, queryBuilder, memberships, organizations, membershipRoles } = createService(1);
    queryBuilder.getCount.mockResolvedValue(1);
    memberships.findOneBy.mockResolvedValue({
      id: 'active-membership',
      status: OrganizationMembershipStatus.ACTIVE,
    } as never);
    organizations.findOneBy.mockResolvedValue({
      id: organizationId,
      displayName: 'Example Organization',
      category: 'company',
      city: 'Nairobi',
      county: 'Nairobi',
      status: OrganizationStatus.ACTIVE,
      legalName: 'Example Organization Holdings Limited',
      registrationNumber: 'REG-PRIVATE-001',
      contactEmail: 'private-contact@example.test',
      contactPhone: '+254700000000',
      taxIdentifier: 'TAX-PRIVATE-001',
      physicalAddress: 'Private street address',
    } as never);

    const workspace = await service.getWorkspace(userId, organizationId);

    expect(workspace.organization).toEqual({
      id: organizationId,
      displayName: 'Example Organization',
      category: 'company',
      city: 'Nairobi',
      county: 'Nairobi',
      status: OrganizationStatus.ACTIVE,
    });
    expect(workspace.organization).not.toHaveProperty('legalName');
    expect(workspace.organization).not.toHaveProperty('registrationNumber');
    expect(workspace.organization).not.toHaveProperty('contactEmail');
    expect(workspace.organization).not.toHaveProperty('taxIdentifier');
    expect(workspace.organization).not.toHaveProperty('physicalAddress');
    expect(membershipRoles.find).toHaveBeenCalledWith({
      where: { membershipId: 'active-membership', revokedAt: expect.anything() },
    });
  });

  it('queries organization members only inside the requested organization boundary', async () => {
    const { service, queryBuilder, memberships, users } = createService(1);
    queryBuilder.getCount.mockResolvedValue(1);
    memberships.find = jest.fn().mockResolvedValue([{
      id: 'membership-in-requested-organization',
      organizationId,
      userId: 'member-user-id',
      status: OrganizationMembershipStatus.ACTIVE,
      joinedAt: new Date('2026-01-01T00:00:00.000Z'),
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    }]);
    users.find.mockResolvedValue([{
      id: 'member-user-id',
      fullName: 'Organization Member',
      email: 'member@example.test',
      status: UserStatus.ACTIVE,
    }]);

    const result = await service.listMembers(userId, organizationId);

    expect(memberships.find).toHaveBeenCalledWith({
      where: { organizationId },
      order: { createdAt: 'ASC' },
    });
    expect(users.find).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: expect.anything() },
    }));
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('membership-in-requested-organization');
  });

  it('lists only shared system roles and roles owned by the requested organization', async () => {
    const { service, queryBuilder, roles } = createService(1);
    queryBuilder.getCount.mockResolvedValue(1);

    await expect(service.listRoles(userId, organizationId)).resolves.toEqual([]);

    expect(roles.find).toHaveBeenCalledWith({
      where: [
        { organizationId: expect.anything(), isActive: true },
        { organizationId, isActive: true },
      ],
      order: { name: 'ASC' },
    });
  });

  it('does not expose membership history when the membership belongs to another organization', async () => {
    const { service, memberships, dataSource } = createService(1);
    memberships.findOneBy.mockResolvedValue(null);

    await expect(service.getMembershipHistory(
      userId,
      organizationId,
      'membership-from-another-organization',
    )).rejects.toBeInstanceOf(NotFoundException);

    expect(memberships.findOneBy).toHaveBeenCalledWith({
      id: 'membership-from-another-organization',
      organizationId,
    });
    expect(dataSource.getRepository).not.toHaveBeenCalled();
  });

  it('grants Founding Owner membership administration and operational role appointment without asset-operation permissions', async () => {
    const { service, queryBuilder, memberships, dataSource } = createService();
    queryBuilder.getCount.mockResolvedValue(0);
    memberships.findOneBy.mockResolvedValue({ id: 'active-membership' } as never);
    const appointmentRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: 'founding-owner-appointment' }),
    };
    (dataSource.getRepository as unknown as jest.Mock).mockReturnValue(appointmentRepository);

    for (const permissionKey of [
      'organization.overview.read',
      'organization.members.read',
      'organization.members.manage',
      'organization.roles.read',
      'organization.roles.manage',
      'organization.governance.read',
      'organization.governance.manage',
      'organization.marketplace.participation.manage',
      'organization.marketplace.representatives.manage',
    ]) {
      await expect(service.assertPermission(userId, organizationId, permissionKey)).resolves.toBeUndefined();
    }

    await expect(service.assertPermission(userId, organizationId, 'organization.roles.permissions.manage'))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.assertPermission(userId, organizationId, 'organization.assets.read'))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.assertPermission(
      userId, organizationId, 'organization.assets.sale-delegation.manage',
    )).rejects.toBeInstanceOf(ForbiddenException);

    const workspace = await service.getWorkspace(userId, organizationId);
    expect(workspace.governancePosition).toBe('founding_owner');
    expect(workspace.permissions).toEqual(expect.arrayContaining([
      'organization.members.read',
      'organization.members.manage',
      'organization.roles.read',
      'organization.roles.manage',
      'organization.marketplace.representatives.manage',
    ]));
    expect(workspace.permissions).not.toContain('organization.assets.sale-delegation.manage');
  });


  function createSaleDelegationPermissionService(options: {
    organizationActive?: boolean;
    membershipActive?: boolean;
    foundingOwnerActive?: boolean;
    existingPermissions?: Array<{ id: string; key: string }>;
    requestedPermissions?: Array<{ id: string; key: string }>;
  } = {}) {
    const existingPermissions = options.existingPermissions ?? [];
    const requestedPermissions = options.requestedPermissions ?? [];
    const roles = {
      findOne: jest.fn().mockResolvedValue({
        id: 'custom-role-id',
        organizationId,
        key: 'sales_delegate',
        isActive: true,
        isSystem: false,
      }),
    };
    const grants = {
      find: jest.fn().mockResolvedValue(existingPermissions.map((permission) => ({
        roleId: 'custom-role-id',
        permissionId: permission.id,
      }))),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      create: jest.fn((value) => value),
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const permissions = {
      find: jest.fn()
        .mockResolvedValueOnce(existingPermissions)
        .mockResolvedValueOnce(requestedPermissions),
    };
    const memberships = {
      findOneBy: jest.fn().mockResolvedValue(options.membershipActive === false ? null : {
        id: 'active-membership',
        organizationId,
        userId,
        status: OrganizationMembershipStatus.ACTIVE,
      }),
    };
    const appointments = {
      findOneBy: jest.fn().mockResolvedValue(options.foundingOwnerActive === false ? null : {
        id: 'active-founding-owner',
        organizationId,
        userId,
      }),
    };
    const audit = {
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const manager = {
      query: jest.fn().mockResolvedValue(options.organizationActive === false ? [] : [{ id: organizationId }]),
      getRepository: jest.fn((entity: unknown) => {
        if (entity === OrganizationRole) return roles;
        if (entity === OrganizationRolePermission) return grants;
        if (entity === Permission) return permissions;
        if (entity === OrganizationMembership) return memberships;
        if (entity === OrganizationGovernanceAppointment) return appointments;
        if (entity === PlatformAuditLog) return audit;
        throw new Error('Unexpected repository requested.');
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (callback) => callback(manager)),
    } as unknown as DataSource;
    const service = new OrganizationsService(
      dataSource,
      {} as Repository<Organization>,
      {} as Repository<OrganizationMembership>,
      roles as unknown as Repository<OrganizationRole>,
      {} as Repository<OrganizationMembershipRole>,
      grants as unknown as Repository<OrganizationRolePermission>,
      permissions as unknown as Repository<Permission>,
      {} as Repository<User>,
      {} as LocationsService,
    );
    return { service, roles, grants, permissions, memberships, appointments, audit, manager };
  }

  it('allows the active Founding Owner to grant only sale-delegation management while preserving other role permissions', async () => {
    const readPermission = { id: 'permission-read', key: 'organization.assets.read' };
    const salePermission = { id: 'permission-sale', key: 'organization.assets.sale-delegation.manage' };
    const { service, grants, audit, memberships, appointments } = createSaleDelegationPermissionService({
      existingPermissions: [readPermission],
      requestedPermissions: [readPermission, salePermission],
    });

    await expect(service.replaceCustomRolePermissions(
      userId,
      organizationId,
      'custom-role-id',
      ['organization.assets.read', 'organization.assets.sale-delegation.manage'],
      'Authorize the designated sales representative.',
    )).resolves.toEqual({
      roleId: 'custom-role-id',
      permissionKeys: ['organization.assets.read', 'organization.assets.sale-delegation.manage'],
    });

    expect(memberships.findOneBy).toHaveBeenCalledWith({
      organizationId, userId, status: OrganizationMembershipStatus.ACTIVE,
    });
    expect(appointments.findOneBy).toHaveBeenCalledWith(expect.objectContaining({
      organizationId, userId,
    }));
    expect(grants.delete).toHaveBeenCalledWith({ roleId: 'custom-role-id' });
    expect(grants.save).toHaveBeenCalledWith([
      { roleId: 'custom-role-id', permissionId: 'permission-read' },
      { roleId: 'custom-role-id', permissionId: 'permission-sale' },
    ]);
    expect(audit.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'organization.role.permissions.replaced',
      entityId: 'custom-role-id',
      outcome: 'success',
    }));
  });

  it('rejects sale-delegation permission changes when the organization is inactive', async () => {
    const { service, roles, manager } = createSaleDelegationPermissionService({
      organizationActive: false,
      requestedPermissions: [{ id: 'permission-sale', key: 'organization.assets.sale-delegation.manage' }],
    });

    await expect(service.replaceCustomRolePermissions(
      userId,
      organizationId,
      'custom-role-id',
      ['organization.assets.sale-delegation.manage'],
      'Attempt to grant sale-delegation authority.',
    )).rejects.toBeInstanceOf(NotFoundException);

    expect(manager.getRepository).not.toHaveBeenCalled();
    expect(roles.findOne).not.toHaveBeenCalled();
  });

  it('rejects sale-delegation permission changes by a member without the active Founding Owner appointment', async () => {
    const { service, grants } = createSaleDelegationPermissionService({
      foundingOwnerActive: false,
      requestedPermissions: [{ id: 'permission-sale', key: 'organization.assets.sale-delegation.manage' }],
    });

    await expect(service.replaceCustomRolePermissions(
      userId,
      organizationId,
      'custom-role-id',
      ['organization.assets.sale-delegation.manage'],
      'Attempt to grant sale-delegation authority.',
    )).rejects.toBeInstanceOf(ForbiddenException);

    expect(grants.delete).not.toHaveBeenCalled();
  });

  it('rejects sale-delegation permission changes when the Founding Owner has no active membership in the organisation', async () => {
    const { service, grants, memberships } = createSaleDelegationPermissionService({
      membershipActive: false,
      requestedPermissions: [{ id: 'permission-sale', key: 'organization.assets.sale-delegation.manage' }],
    });

    await expect(service.replaceCustomRolePermissions(
      userId,
      organizationId,
      'custom-role-id',
      ['organization.assets.sale-delegation.manage'],
      'Attempt to grant sale-delegation authority without active membership.',
    )).rejects.toBeInstanceOf(ForbiddenException);

    expect(memberships.findOneBy).toHaveBeenCalledWith({
      organizationId, userId, status: OrganizationMembershipStatus.ACTIVE,
    });
    expect(grants.delete).not.toHaveBeenCalled();
  });

  it('allows the active Founding Owner to revoke only sale-delegation management while preserving other role permissions', async () => {
    const readPermission = { id: 'permission-read', key: 'organization.assets.read' };
    const salePermission = { id: 'permission-sale', key: 'organization.assets.sale-delegation.manage' };
    const { service, grants } = createSaleDelegationPermissionService({
      existingPermissions: [readPermission, salePermission],
      requestedPermissions: [readPermission],
    });

    await expect(service.replaceCustomRolePermissions(
      userId,
      organizationId,
      'custom-role-id',
      ['organization.assets.read'],
      'Revoke the designated sales representative authority.',
    )).resolves.toEqual({
      roleId: 'custom-role-id',
      permissionKeys: ['organization.assets.read'],
    });

    expect(grants.delete).toHaveBeenCalledWith({ roleId: 'custom-role-id' });
    expect(grants.save).toHaveBeenCalledWith([
      { roleId: 'custom-role-id', permissionId: 'permission-read' },
    ]);
  });

  it('prevents a sale-delegation permission holder from using that permission to grant or retain it on a role', async () => {
    const salePermission = { id: 'permission-sale', key: 'organization.assets.sale-delegation.manage' };
    const { service, grants } = createSaleDelegationPermissionService({
      existingPermissions: [salePermission],
      requestedPermissions: [salePermission],
      foundingOwnerActive: false,
    });

    await expect(service.replaceCustomRolePermissions(
      userId,
      organizationId,
      'custom-role-id',
      ['organization.assets.sale-delegation.manage'],
      'Attempt to use held delegation authority to reassign itself.',
    )).rejects.toBeInstanceOf(ForbiddenException);

    expect(grants.delete).not.toHaveBeenCalled();
  });

  it('rejects a protected sale-delegation change that also changes unrelated role permissions', async () => {
    const readPermission = { id: 'permission-read', key: 'organization.assets.read' };
    const salePermission = { id: 'permission-sale', key: 'organization.assets.sale-delegation.manage' };
    const { service, grants } = createSaleDelegationPermissionService({
      existingPermissions: [readPermission],
      requestedPermissions: [salePermission],
    });

    await expect(service.replaceCustomRolePermissions(
      userId,
      organizationId,
      'custom-role-id',
      ['organization.assets.sale-delegation.manage'],
      'Attempt to combine unrelated permission changes.',
    )).rejects.toBeInstanceOf(ForbiddenException);

    expect(grants.delete).not.toHaveBeenCalled();
  });

  it.each([
    'organization.roles.manage',
    'organization.roles.permissions.manage',
    'organization.assets.review',
    'organization.transfers.complete',
    'organization.inspections.exception.approve',
    'organization.disposal.approve',
    'organization.disposal.confirm',
  ])('prevents custom roles from receiving privileged permission %s', async (permissionKey) => {
    const { service } = createService(1);
    await expect(service.replaceCustomRolePermissions(
      userId, organizationId, 'custom-role-id', [permissionKey], 'Documented least-privilege delegation.',
    )).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each(['organization_owner', 'organization_admin', 'organization_member'])(
    'prevents new invitations from using legacy compatibility role %s',
    async (roleKey) => {
      const { service, users } = createService(1);
      await expect(service.inviteMember(userId, organizationId, {
        email: 'new.member@example.com',
        roleKey,
        reason: 'Attempted use of a retired compatibility role.',
      })).rejects.toBeInstanceOf(BadRequestException);
      expect(users.findOne).not.toHaveBeenCalled();
    },
  );

  it('prevents role changes from assigning legacy organization compatibility roles', async () => {
    const { service } = createService(1);
    await expect(service.changeMemberRole(
      userId, organizationId, 'membership-id', 'organization_admin',
      'Attempted use of a retired compatibility role.',
    )).rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires an active, email-verified organization invitee', async () => {
    const { service, users, organizations } = createService(1);
    users.findOne.mockResolvedValue({
      id: 'approved-unverified-user',
      fullName: 'Approved Unverified User',
      email: 'approved.unverified@example.test',
      status: UserStatus.ACTIVE,
      deactivatedAt: null,
      emailVerifiedAt: new Date(),
    } as never);
    organizations.findOneBy
      .mockResolvedValueOnce({ id: organizationId, status: OrganizationStatus.ACTIVE })
      .mockResolvedValueOnce(null);

    await expect(service.inviteMember(userId, organizationId, {
      email: 'approved.unverified@example.test',
      roleKey: 'asset_manager',
      reason: 'Invite an active, verified member account.',
    })).rejects.toThrow('Active organization not found.');

    expect(users.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        email: 'approved.unverified@example.test',
        status: UserStatus.ACTIVE,
        emailVerifiedAt: expect.anything(),
        deactivatedAt: expect.anything(),
      }),
    }));
    expect(users.findOne.mock.calls[0][0].where).not.toHaveProperty('approvalStatus');
  });

  it('rejects organization invitations when the target account is not active, verified and non-deactivated', async () => {
    const { service, users, organizations } = createService(1);
    users.findOne.mockResolvedValue(null);
    organizations.findOneBy.mockResolvedValue({ id: organizationId, status: OrganizationStatus.ACTIVE });

    await expect(service.inviteMember(userId, organizationId, {
      email: 'unapproved@example.test',
      roleKey: 'asset_manager',
      reason: 'Attempted invitation for an unverified account.',
    })).rejects.toBeInstanceOf(NotFoundException);

    expect(organizations.findOneBy).toHaveBeenCalledTimes(1);
  });

  it('denies member invitations before looking up the invited account when the actor lacks permission', async () => {
    const { service, queryBuilder, users } = createService();

    await expect(service.inviteMember(userId, organizationId, {
      email: 'new.member@example.com',
      roleKey: 'asset_manager',
    })).rejects.toBeInstanceOf(ForbiddenException);

    expect(queryBuilder.getCount).toHaveBeenCalledTimes(1);
    expect(users.findOne).not.toHaveBeenCalled();
  });

  it('revokes active role assignments and appends a removal event atomically', async () => {
    const membership = {
      id: 'membership-id',
      organizationId,
      userId: 'target-user-id',
      status: OrganizationMembershipStatus.ACTIVE,
      joinedAt: new Date('2024-03-01T00:00:00.000Z'),
    };
    const permission = createService(1);
    const lockQueryBuilder = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(membership),
    };
    const permissionBuilder = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(1),
    };
    const membershipRepository = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(permissionBuilder)
        .mockReturnValue(lockQueryBuilder),
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const organizationRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: organizationId, status: OrganizationStatus.ACTIVE }),
    };
    const assignmentRepository = {
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn(),
    };
    const membershipEventRepository = {
      create: jest.fn((value) => value),
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const auditRepository = { save: jest.fn().mockResolvedValue(undefined) };
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: jest.fn((entity) => {
        if (entity === OrganizationMembershipEvent) return membershipEventRepository;
        if (entity === Organization) return organizationRepository;
        if (entity === OrganizationGovernanceAppointment) return { findOneBy: jest.fn().mockResolvedValue(null) };
        if (entity === OrganizationMembership) return membershipRepository;
        if (entity === OrganizationMembershipRole) return assignmentRepository;
        if (entity === PlatformAuditLog) return auditRepository;
        throw new Error('Unexpected repository requested.');
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (callback) => callback(manager)),
    } as unknown as DataSource;
    const service = new OrganizationsService(
      dataSource,
      permission.organizations as unknown as Repository<Organization>,
      permission.memberships as unknown as Repository<OrganizationMembership>,
      {} as Repository<OrganizationRole>,
      {} as Repository<OrganizationMembershipRole>,
      {} as Repository<OrganizationRolePermission>,
      {} as Repository<Permission>,
      permission.users as unknown as Repository<User>,
    );

    const result = await service.changeMemberStatus(
      userId,
      organizationId,
      membership.id,
      OrganizationMembershipStatus.REMOVED,
      'Membership removed after the member left the organization.',
    );

    expect(result).toEqual({
      membershipId: membership.id,
      status: OrganizationMembershipStatus.REMOVED,
    });
    expect(membership.joinedAt).toEqual(new Date('2024-03-01T00:00:00.000Z'));
    expect(assignmentRepository.update).toHaveBeenCalledWith(
      { membershipId: membership.id, revokedAt: expect.anything() },
      expect.objectContaining({
        revokedAt: expect.any(Date),
        revokedByUserId: userId,
        revocationReason: expect.stringContaining('Membership removed'),
      }),
    );
    expect(assignmentRepository.delete).not.toHaveBeenCalled();
    expect(membershipEventRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: membership.id,
        eventType: OrganizationMembershipEventType.MEMBERSHIP_REMOVED,
        previousStatus: OrganizationMembershipStatus.ACTIVE,
        newStatus: OrganizationMembershipStatus.REMOVED,
        actorUserId: userId,
        reason: 'Membership removed after the member left the organization.',
        metadata: { organizationId, targetUserId: membership.userId },
      }),
    );
  });

  it.each([
    OrganizationMembershipStatus.SUSPENDED,
    OrganizationMembershipStatus.REMOVED,
  ])('prevents Founding Owner membership %s until the protected governance succession or recovery is completed', async (status) => {
    const base = createService(1);
    const membership = {
      id: 'founding-owner-membership',
      organizationId,
      userId: 'founding-owner-user',
      status: OrganizationMembershipStatus.ACTIVE,
    };
    const permissionQuery = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(1),
    };
    const membershipQuery = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(membership),
    };
    const membershipRepository = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(permissionQuery)
        .mockReturnValue(membershipQuery),
      save: jest.fn(),
    };
    const organizationRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: organizationId, status: OrganizationStatus.ACTIVE }),
    };
    const appointmentRepository = {
      findOneBy: jest.fn().mockResolvedValue({
        id: 'active-founding-owner-appointment',
        organizationId,
        userId: membership.userId,
      }),
    };
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: jest.fn((entity) => {
        if (entity === Organization) return organizationRepository;
        if (entity === OrganizationMembership) return membershipRepository;
        if (entity === OrganizationGovernanceAppointment) return appointmentRepository;
        throw new Error('Unexpected repository requested.');
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (callback) => callback(manager)),
    } as unknown as DataSource;
    const service = new OrganizationsService(
      dataSource,
      base.organizations as unknown as Repository<Organization>,
      base.memberships as unknown as Repository<OrganizationMembership>,
      {} as Repository<OrganizationRole>,
      {} as Repository<OrganizationMembershipRole>,
      {} as Repository<OrganizationRolePermission>,
      {} as Repository<Permission>,
      base.users as unknown as Repository<User>,
    );

    await expect(service.changeMemberStatus(
      userId,
      organizationId,
      membership.id,
      status,
      'Founding Owner status change must follow governance succession.',
    )).rejects.toBeInstanceOf(ConflictException);

    expect(appointmentRepository.findOneBy).toHaveBeenCalledWith({
      organizationId,
      userId: membership.userId,
      appointmentType: expect.any(String),
      status: expect.any(String),
    });
    expect(membershipRepository.save).not.toHaveBeenCalled();
  });

  it('preserves the first joined_at date when a removed member accepts a fresh invitation', async () => {
    const firstJoinedAt = new Date('2022-08-17T00:00:00.000Z');
    const membership = {
      id: 'membership-id',
      organizationId,
      userId,
      status: OrganizationMembershipStatus.PENDING,
      joinedAt: firstJoinedAt,
    };
    const membershipQueryBuilder = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(membership),
    };
    const membershipRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(membershipQueryBuilder),
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const organizationRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: organizationId, status: OrganizationStatus.ACTIVE }),
    };
    const eventRepository = {
      create: jest.fn((value) => value),
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const auditRepository = { save: jest.fn().mockResolvedValue(undefined) };
    const manager = {
      getRepository: jest.fn((entity) => {
        if (entity === OrganizationMembership) return membershipRepository;
        if (entity === Organization) return organizationRepository;
        if (entity === OrganizationMembershipEvent) return eventRepository;
        if (entity === PlatformAuditLog) return auditRepository;
        throw new Error('Unexpected repository requested.');
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (callback) => callback(manager)),
    } as unknown as DataSource;
    const base = createService();
    const service = new OrganizationsService(
      dataSource,
      base.organizations as unknown as Repository<Organization>,
      base.memberships as unknown as Repository<OrganizationMembership>,
      {} as Repository<OrganizationRole>,
      {} as Repository<OrganizationMembershipRole>,
      {} as Repository<OrganizationRolePermission>,
      {} as Repository<Permission>,
      base.users as unknown as Repository<User>,
    );

    const result = await service.acceptInvitation(userId, organizationId, membership.id);

    expect(result.status).toBe(OrganizationMembershipStatus.ACTIVE);
    expect(result.joinedAt).toEqual(firstJoinedAt);
    expect(membership.joinedAt).toEqual(firstJoinedAt);
    expect(eventRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: membership.id,
        eventType: OrganizationMembershipEventType.MEMBERSHIP_REJOINED,
        previousStatus: OrganizationMembershipStatus.PENDING,
        newStatus: OrganizationMembershipStatus.ACTIVE,
        actorUserId: userId,
      }),
    );
  });

  it('retains the previous role assignment when a member role is changed', async () => {
    const membership = {
      id: 'membership-id',
      organizationId,
      userId: 'target-user-id',
      status: OrganizationMembershipStatus.ACTIVE,
    };
    const permission = createService(1);
    const lockQueryBuilder = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(membership),
    };
    const permissionBuilder = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(1),
    };
    const managerCountBuilder = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(2),
    };
    const membershipRepository = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(permissionBuilder)
        .mockReturnValueOnce(lockQueryBuilder)
        .mockReturnValue(managerCountBuilder),
    };
    const organizationRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: organizationId, status: OrganizationStatus.ACTIVE }),
    };
    const oldAssignment = { id: 'old-assignment-id', membershipId: membership.id, roleId: 'old-role-id', revokedAt: null };
    const assignmentRepository = {
      find: jest.fn().mockResolvedValue([oldAssignment]),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      create: jest.fn((value) => value),
      save: jest.fn().mockImplementation(async (value) => value),
      delete: jest.fn(),
    };
    const oldRole = { id: 'old-role-id', key: 'asset_manager', name: 'Asset Manager', isActive: true, organizationId: null };
    const newRole = { id: 'new-role-id', key: 'technician', name: 'Technician', isActive: true, organizationId: null };
    const roleQueryBuilder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([oldRole]),
    };
    const roleRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(roleQueryBuilder),
      findOne: jest.fn().mockResolvedValue(newRole),
    };
    const auditRepository = { save: jest.fn().mockResolvedValue(undefined) };
    const membershipEventRepository = {
      create: jest.fn((value) => value),
      save: jest.fn().mockImplementation(async (value) => value),
    };
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: jest.fn((entity) => {
        if (entity === OrganizationMembershipEvent) return membershipEventRepository;
        if (entity === Organization) return organizationRepository;
        if (entity === OrganizationMembership) return membershipRepository;
        if (entity === OrganizationMembershipRole) return assignmentRepository;
        if (entity === OrganizationRole) return roleRepository;
        if (entity === PlatformAuditLog) return auditRepository;
        throw new Error('Unexpected repository requested.');
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (callback) => callback(manager)),
    } as unknown as DataSource;
    const service = new OrganizationsService(
      dataSource,
      permission.organizations as unknown as Repository<Organization>,
      permission.memberships as unknown as Repository<OrganizationMembership>,
      roleRepository as unknown as Repository<OrganizationRole>,
      assignmentRepository as unknown as Repository<OrganizationMembershipRole>,
      {} as Repository<OrganizationRolePermission>,
      {} as Repository<Permission>,
      permission.users as unknown as Repository<User>,
    );

    const result = await service.changeMemberRole(userId, organizationId, membership.id, 'technician', 'Documented role reassignment for technical duties.');

    expect(result.role).toEqual({ key: 'technician', name: 'Technician' });
    expect(assignmentRepository.update).toHaveBeenCalledWith(
      { membershipId: membership.id, revokedAt: expect.anything() },
      expect.objectContaining({
        revokedAt: expect.any(Date),
        revokedByUserId: userId,
        revocationReason: expect.stringContaining('Role replaced'),
      }),
    );
    expect(assignmentRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: membership.id,
        roleId: newRole.id,
        assignedByUserId: userId,
      }),
    );
    expect(assignmentRepository.delete).not.toHaveBeenCalled();
    expect(membershipEventRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      membershipId: membership.id,
      eventType: OrganizationMembershipEventType.MEMBERSHIP_ROLE_CHANGED,
      previousStatus: OrganizationMembershipStatus.ACTIVE,
      newStatus: OrganizationMembershipStatus.ACTIVE,
      actorUserId: userId,
      reason: 'Documented role reassignment for technical duties.',
      metadata: expect.objectContaining({
        organizationId,
        targetUserId: membership.userId,
        previousRoleKeys: ['asset_manager'],
        newRoleKey: 'technician',
      }),
    }));
  });
});

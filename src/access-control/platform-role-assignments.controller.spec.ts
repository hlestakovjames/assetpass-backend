import { BadRequestException, NotFoundException } from '@nestjs/common';
import { UserApprovalStatus, UserStatus } from '../identity/entities/user.entity';
import { PlatformRole, PlatformRoleName } from '../platform-governance/entities/platform-role.entity';
import { PlatformRoleAssignmentsController } from './platform-role-assignments.controller';

describe('PlatformRoleAssignmentsController protected Global Administrator', () => {
  const globalAdministratorRole = {
    id: 'role-global-admin',
    userId: 'protected-bootstrap-user',
    role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
    revokedAt: null,
  };

  let controller: PlatformRoleAssignmentsController;
  let roles: {
    findOne: jest.Mock;
    findOneBy: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let grants: { createQueryBuilder: jest.Mock; manager: { transaction: jest.Mock } };
  let permissions: { find: jest.Mock };
  let users: { findOne: jest.Mock };
  let auditLogs: { save: jest.Mock };
  let sensitiveAccess: { assertActiveGrant: jest.Mock };

  beforeEach(() => {
    roles = {
      findOne: jest.fn(),
      findOneBy: jest.fn(),
      create: jest.fn((value) => value),
      save: jest.fn(),
    };
    grants = {
      createQueryBuilder: jest.fn(),
      manager: { transaction: jest.fn() },
    };
    permissions = { find: jest.fn() };
    users = { findOne: jest.fn() };
    auditLogs = { save: jest.fn() };
    sensitiveAccess = { assertActiveGrant: jest.fn() };
    controller = new PlatformRoleAssignmentsController(
      roles as never,
      grants as never,
      permissions as never,
      users as never,
      auditLogs as never,
      sensitiveAccess as never,
    );
  });

  it('assigns delegated platform roles only to active, approved, non-deactivated accounts without requiring email verification', async () => {
    const target = {
      id: 'target-user',
      status: UserStatus.ACTIVE,
      approvalStatus: UserApprovalStatus.APPROVED,
      deactivatedAt: null,
      emailVerifiedAt: null,
    };
    users.findOne.mockResolvedValue(target);
    roles.findOne.mockResolvedValue(null);
    roles.save.mockResolvedValue({
      id: 'delegated-role-1',
      userId: target.id,
      role: PlatformRoleName.PLATFORM_OFFICER_STAFF,
      assignedAt: new Date(),
    });

    const result = await controller.assignRole(
      { user: { id: 'global-admin-1' } } as never,
      {
        userId: target.id,
        role: PlatformRoleName.PLATFORM_OFFICER_STAFF,
        reason: 'Approved platform support responsibility.',
      },
    );

    expect(users.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: target.id,
        status: UserStatus.ACTIVE,
        approvalStatus: UserApprovalStatus.APPROVED,
        deactivatedAt: expect.anything(),
      }),
    }));
    expect(users.findOne.mock.calls[0][0].where).not.toHaveProperty('emailVerifiedAt');
    expect(result).toMatchObject({ id: 'delegated-role-1', userId: target.id });
  });

  it('rejects delegated platform role assignment when the target is not active, approved and non-deactivated', async () => {
    users.findOne.mockResolvedValue(null);

    await expect(controller.assignRole(
      { user: { id: 'global-admin-1' } } as never,
      {
        userId: 'unapproved-user',
        role: PlatformRoleName.PLATFORM_OFFICER_STAFF,
        reason: 'Attempted appointment for an unapproved account.',
      },
    )).rejects.toBeInstanceOf(NotFoundException);

    expect(roles.save).not.toHaveBeenCalled();
    expect(auditLogs.save).not.toHaveBeenCalled();
  });

  it('does not allow Global Administrator to be appointed through ordinary role assignment', async () => {
    await expect(controller.assignRole(
      { user: { id: 'actor-user' } } as never,
      {
        userId: 'target-user',
        role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
        reason: 'Attempted ordinary role assignment.',
      },
    )).rejects.toBeInstanceOf(BadRequestException);

    expect(users.findOne).not.toHaveBeenCalled();
    expect(roles.save).not.toHaveBeenCalled();
  });

  it('does not allow the protected Global Administrator role to be revoked through ordinary role management', async () => {
    roles.findOne.mockResolvedValue(globalAdministratorRole);

    await expect(controller.revokeRole(
      globalAdministratorRole.id,
      { user: { id: 'actor-user' } } as never,
      { reason: 'Attempted ordinary role revocation.' },
    )).rejects.toBeInstanceOf(BadRequestException);

    expect(roles.save).not.toHaveBeenCalled();
    expect(auditLogs.save).not.toHaveBeenCalled();
  });

  it('does not allow delegated permission replacement on the protected Global Administrator role', async () => {
    roles.findOneBy.mockResolvedValue(globalAdministratorRole);

    await expect(controller.replaceAssignmentPermissions(
      globalAdministratorRole.id,
      { user: { id: 'actor-user' } } as never,
      { permissionKeys: [], reason: 'Attempted permission reduction.' },
    )).rejects.toBeInstanceOf(BadRequestException);

    expect(grants.manager.transaction).not.toHaveBeenCalled();
    expect(permissions.find).not.toHaveBeenCalled();
  });
});

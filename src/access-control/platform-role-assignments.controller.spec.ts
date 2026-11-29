import { BadRequestException } from '@nestjs/common';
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

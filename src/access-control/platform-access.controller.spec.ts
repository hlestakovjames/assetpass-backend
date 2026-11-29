import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PlatformAccessController } from './platform-access.controller';

describe('PlatformAccessController legacy administrator routes', () => {
  const actorId = '11111111-1111-4111-8111-111111111111';
  const userDirectoryId = '00000000-0000-4000-8000-000000000001';
  let controller: PlatformAccessController;
  let platformRoles: {
    find: jest.Mock;
    findOne: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
  };
  let users: { find: jest.Mock; findOne: jest.Mock };
  let sensitiveAccess: { assertActiveGrant: jest.Mock };

  beforeEach(() => {
    platformRoles = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
      create: jest.fn((value) => value),
    };
    users = { find: jest.fn(), findOne: jest.fn() };
    sensitiveAccess = { assertActiveGrant: jest.fn() };
    controller = new PlatformAccessController(
      { find: jest.fn() } as never,
      platformRoles as never,
      { find: jest.fn(), createQueryBuilder: jest.fn(), manager: { transaction: jest.fn() } } as never,
      { save: jest.fn() } as never,
      users as never,
      sensitiveAccess as never,
    );
  });

  it('requires the active user-directory grant before exposing administrator permission details', async () => {
    sensitiveAccess.assertActiveGrant.mockRejectedValue(new ForbiddenException('A directory grant is required.'));

    await expect(controller.getAdministratorPermissions(
      'target-user',
      { user: { id: actorId } } as never,
    )).rejects.toBeInstanceOf(ForbiddenException);

    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledWith(
      actorId, 'platform_user_directory', userDirectoryId, null,
    );
    expect(platformRoles.findOne).not.toHaveBeenCalled();
  });

  it('requires an active, internally approved account before legacy administrator assignment', async () => {
    users.findOne.mockResolvedValue(null);

    await expect(controller.assignAdministrator(
      { user: { id: actorId } } as never,
      { userId: 'unapproved-user', reason: 'Approved support appointment.' },
    )).rejects.toBeInstanceOf(NotFoundException);

    expect(platformRoles.save).not.toHaveBeenCalled();
  });

  it('requires a reason before legacy administrator revocation', async () => {
    await expect(controller.revokeAdministrator(
      'target-user',
      { user: { id: actorId } } as never,
      {},
    )).rejects.toBeInstanceOf(BadRequestException);

    expect(platformRoles.findOne).not.toHaveBeenCalled();
    expect(platformRoles.save).not.toHaveBeenCalled();
  });

  it('requires a reason before legacy administrator permission replacement', async () => {
    await expect(controller.replaceAdministratorPermissions(
      'target-user',
      { user: { id: actorId } } as never,
      { permissionKeys: [] },
    )).rejects.toBeInstanceOf(BadRequestException);

    expect(platformRoles.findOne).not.toHaveBeenCalled();
  });
  it('rejects legacy Central Administrator grants outside its approved ceiling', async () => {
    platformRoles.findOne.mockResolvedValue({
      id: 'central-admin-assignment',
      userId: 'target-user',
      role: 'Central Platform Administrator',
      revokedAt: null,
    });
    const permissionRepository = (controller as any).permissions;
    permissionRepository.find.mockResolvedValue([
      { id: 'security-permission', key: 'platform.security.manage', scope: 'platform' },
    ]);

    await expect(controller.replaceAdministratorPermissions(
      'target-user',
      { user: { id: actorId } } as never,
      { permissionKeys: ['platform.security.manage'], reason: 'Attempted sensitive grant.' },
    )).rejects.toBeInstanceOf(BadRequestException);
  });

});

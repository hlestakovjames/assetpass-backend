import { PlatformUsersController } from './platform-users.controller';
import { PlatformSensitiveAccessService, PLATFORM_USER_DIRECTORY_RESOURCE_ID } from './platform-sensitive-access.service';

describe('PlatformUsersController sensitive directory access', () => {
  it('requires a separate active user-directory grant before listing user records', async () => {
    const users = {
      find: jest.fn().mockResolvedValue([{
        id: 'user-1', fullName: 'Example User', email: 'user@example.test', status: 'active',
      }]),
    };
    const platformRoles = {
      find: jest.fn().mockResolvedValue([]),
    };
    const sensitiveAccess = {
      assertActiveGrant: jest.fn().mockResolvedValue({ id: 'grant-1' }),
    };
    const controller = new PlatformUsersController(
      users as never,
      platformRoles as never,
      {} as never,
      sensitiveAccess as never,
    );

    const result = await controller.list({ user: { id: 'global-admin-1' } } as never);

    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledWith(
      'global-admin-1',
      'platform_user_directory',
      PLATFORM_USER_DIRECTORY_RESOURCE_ID,
      null,
    );
    expect(users.find).toHaveBeenCalled();
    expect(result).toHaveLength(1);
  });

  it('requires the same user-directory grant before approving or rejecting a registration', async () => {
    const users = { find: jest.fn(), findOne: jest.fn() };
    const platformRoles = { find: jest.fn() };
    const dataSource = { transaction: jest.fn() };
    const sensitiveAccess = {
      assertActiveGrant: jest.fn().mockRejectedValue(new Error('Sensitive access grant required.')),
    };
    const controller = new PlatformUsersController(
      users as never,
      platformRoles as never,
      dataSource as never,
      sensitiveAccess as never,
    );

    await expect(controller.review(
      'registration-user',
      { user: { id: 'global-admin-1' } } as never,
      { decision: 'approve' },
    )).rejects.toThrow('Sensitive access grant required.');

    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledWith(
      'global-admin-1',
      'platform_user_directory',
      PLATFORM_USER_DIRECTORY_RESOURCE_ID,
      null,
    );
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('does not query user records when sensitive directory access is denied', async () => {
    const users = { find: jest.fn() };
    const platformRoles = { find: jest.fn() };
    const sensitiveAccess = {
      assertActiveGrant: jest.fn().mockRejectedValue(new Error('Sensitive access grant required.')),
    };
    const controller = new PlatformUsersController(
      users as never,
      platformRoles as never,
      {} as never,
      sensitiveAccess as never,
    );

    await expect(controller.list({ user: { id: 'global-admin-1' } } as never))
      .rejects.toThrow('Sensitive access grant required.');
    expect(users.find).not.toHaveBeenCalled();
  });
});

import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformRoleName } from '../platform-governance/entities/platform-role.entity';
import { PermissionScope } from './entities/permission.entity';
import { MarketplacePermissionGuard } from './marketplace-permission.guard';

describe('MarketplacePermissionGuard', () => {
  const handler = {};
  const controller = {};
  let reflector: jest.Mocked<Pick<Reflector, 'getAllAndOverride'>>;
  let platformRoles: { findOne: jest.Mock };
  let permissions: { findOne: jest.Mock };
  let guard: MarketplacePermissionGuard;

  const context = (userId?: string) => ({
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({ user: userId ? { id: userId } : undefined }),
    }),
  }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    platformRoles = {
      findOne: jest.fn().mockResolvedValue({
        id: 'global-admin-assignment',
        role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
      }),
    };
    permissions = {
      findOne: jest.fn().mockResolvedValue({
        id: 'marketplace-permission',
        key: 'marketplace.overview.view',
        scope: PermissionScope.MARKETPLACE,
      }),
    };
    guard = new MarketplacePermissionGuard(
      reflector as unknown as Reflector,
      platformRoles as never,
      permissions as never,
    );
  });

  it('allows the active Global Administrator to access a registered Marketplace permission', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.overview.view');

    await expect(guard.canActivate(context('global-admin'))).resolves.toBe(true);
    expect(platformRoles.findOne).toHaveBeenCalledWith({
      where: {
        userId: 'global-admin',
        role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
        revokedAt: expect.anything(),
      },
    });
    expect(permissions.findOne).toHaveBeenCalledWith({
      where: {
        key: 'marketplace.overview.view',
        scope: PermissionScope.MARKETPLACE,
      },
    });
  });

  it('does not treat a delegated platform Moderator as a Marketplace Administrator', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.listings.moderate');
    platformRoles.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('moderator'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissions.findOne).not.toHaveBeenCalled();
  });

  it('does not treat a Central Platform Administrator with platform grants as Marketplace authority', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.trust.review');
    platformRoles.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('central-admin'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissions.findOne).not.toHaveBeenCalled();
  });

  it('rejects revoked Global Administrator appointments', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.overview.view');
    platformRoles.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('former-global-admin'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an unregistered or incorrectly scoped Marketplace permission', async () => {
    reflector.getAllAndOverride.mockReturnValue('platform.marketplace.moderate');
    permissions.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('global-admin'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissions.findOne).toHaveBeenCalledWith({
      where: {
        key: 'platform.marketplace.moderate',
        scope: PermissionScope.MARKETPLACE,
      },
    });
  });

  it('rejects requests without an authenticated identity', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.overview.view');

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
    expect(platformRoles.findOne).not.toHaveBeenCalled();
  });

  it('allows routes without Marketplace permission metadata to continue', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    await expect(guard.canActivate(context('ordinary-user'))).resolves.toBe(true);
    expect(platformRoles.findOne).not.toHaveBeenCalled();
    expect(permissions.findOne).not.toHaveBeenCalled();
  });
});

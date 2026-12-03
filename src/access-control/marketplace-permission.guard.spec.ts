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
  let appointments: { findOne: jest.Mock };
  let grants: { findOne: jest.Mock };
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
    platformRoles = { findOne: jest.fn().mockResolvedValue(null) };
    permissions = {
      findOne: jest.fn().mockResolvedValue({
        id: 'marketplace-permission',
        key: 'marketplace.overview.view',
        scope: PermissionScope.MARKETPLACE,
      }),
    };
    appointments = {
      findOne: jest.fn().mockResolvedValue({
        id: 'marketplace-admin-appointment',
        userId: 'marketplace-admin',
        revokedAt: null,
      }),
    };
    grants = {
      findOne: jest.fn().mockResolvedValue({
        id: 'marketplace-admin-grant',
        appointmentId: 'marketplace-admin-appointment',
        permissionId: 'marketplace-permission',
      }),
    };
    guard = new MarketplacePermissionGuard(
      reflector as unknown as Reflector,
      platformRoles as never,
      permissions as never,
      appointments as never,
      grants as never,
    );
  });

  it('allows the active Global Administrator to access any registered Marketplace permission', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.overview.view');
    platformRoles.findOne.mockResolvedValue({
      id: 'global-admin-assignment',
      role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
    });

    await expect(guard.canActivate(context('global-admin'))).resolves.toBe(true);
    expect(platformRoles.findOne).toHaveBeenCalledWith({
      where: {
        userId: 'global-admin',
        role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
        revokedAt: expect.anything(),
      },
    });
    expect(appointments.findOne).not.toHaveBeenCalled();
  });

  it('allows a Marketplace Administrator only when the exact permission is granted', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.overview.view');

    await expect(guard.canActivate(context('marketplace-admin'))).resolves.toBe(true);
    expect(appointments.findOne).toHaveBeenCalledWith({
      where: { userId: 'marketplace-admin', revokedAt: expect.anything() },
    });
    expect(grants.findOne).toHaveBeenCalledWith({
      where: {
        appointmentId: 'marketplace-admin-appointment',
        permissionId: 'marketplace-permission',
        revokedAt: expect.anything(),
      },
    });
  });

  it('denies a Marketplace Administrator whose appointment lacks the requested permission', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.disputes.manage');
    grants.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('marketplace-admin'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not treat a delegated platform Moderator as a Marketplace Administrator', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.listings.moderate');
    appointments.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('moderator'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(grants.findOne).not.toHaveBeenCalled();
  });

  it('does not treat a Central Platform Administrator with platform grants as Marketplace authority', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.trust.review');
    appointments.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('central-admin'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects revoked Global Administrator and Marketplace Administrator appointments', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.overview.view');
    appointments.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('former-admin'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an unregistered or incorrectly scoped Marketplace permission', async () => {
    reflector.getAllAndOverride.mockReturnValue('platform.marketplace.moderate');
    permissions.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context('global-admin'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(appointments.findOne).not.toHaveBeenCalled();
  });

  it('rejects requests without an authenticated identity', async () => {
    reflector.getAllAndOverride.mockReturnValue('marketplace.overview.view');

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissions.findOne).not.toHaveBeenCalled();
  });

  it('allows routes without Marketplace permission metadata to continue', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    await expect(guard.canActivate(context('ordinary-user'))).resolves.toBe(true);
    expect(platformRoles.findOne).not.toHaveBeenCalled();
    expect(permissions.findOne).not.toHaveBeenCalled();
  });
});

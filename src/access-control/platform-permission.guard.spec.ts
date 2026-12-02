import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformPermissionGuard } from './platform-permission.guard';
import { PlatformRoleName } from '../platform-governance/entities/platform-role.entity';
import { PermissionScope } from './entities/permission.entity';

describe('PlatformPermissionGuard', () => {
  const handler = {};
  const controller = {};
  let reflector: jest.Mocked<Pick<Reflector, 'getAllAndOverride'>>;
  let platformRoles: { find: jest.Mock };
  let grants: { findOne: jest.Mock };
  let permissions: { find: jest.Mock };
  let guard: PlatformPermissionGuard;

  const context = (userId = 'user-1') => ({
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user: { id: userId } }) }),
  }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    platformRoles = { find: jest.fn().mockResolvedValue([]) };
    grants = { findOne: jest.fn().mockResolvedValue(null) };
    permissions = { find: jest.fn().mockResolvedValue([
      { id: 'permission-1', key: 'platform.marketplace.moderate', scope: PermissionScope.PLATFORM },
    ]) };
    guard = new PlatformPermissionGuard(
      reflector as unknown as Reflector,
      platformRoles as never,
      grants as never,
      permissions as never,
    );
  });

  it('allows Global Administrator platform operational access without delegated grants', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_permission' ? 'platform.marketplace.moderate' : false,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'ga-assignment', role: PlatformRoleName.GLOBAL_ADMINISTRATOR },
    ]);

    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(grants.findOne).not.toHaveBeenCalled();
  });

  it('allows a non-central platform role only when its own assignment has the permission', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_permission' ? 'platform.marketplace.moderate' : false,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'moderator-assignment', role: PlatformRoleName.MODERATOR },
    ]);
    grants.findOne.mockResolvedValue({ id: 'grant-1' });

    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(grants.findOne).toHaveBeenCalledTimes(1);
    const grantQuery = grants.findOne.mock.calls[0][0];
    expect(grantQuery.where.permissionId._value).toEqual(['permission-1']);
    expect(grantQuery.where.platformRoleId).toBe('moderator-assignment');
  });

  it('denies a delegated platform role without the requested permission', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_permission' ? 'platform.marketplace.moderate' : false,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'staff-assignment', role: PlatformRoleName.PLATFORM_OFFICER_STAFF },
    ]);

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not allow delegated roles to perform Global Administrator-only actions', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_global_admin_only' ? true : undefined,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'admin-assignment', role: PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR },
    ]);

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies delegated staff access to sensitive-access approval and audit permissions outside their role ceiling', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_any_permissions'
        ? ['platform.sensitive_access.audit', 'platform.sensitive_access.approve']
        : undefined,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'staff-assignment', role: PlatformRoleName.PLATFORM_OFFICER_STAFF },
    ]);
    permissions.find.mockResolvedValue([
      { id: 'audit-permission', key: 'platform.sensitive_access.audit', scope: PermissionScope.PLATFORM },
      { id: 'approve-permission', key: 'platform.sensitive_access.approve', scope: PermissionScope.PLATFORM },
    ]);

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissions.find).toHaveBeenCalled();
    expect(grants.findOne).not.toHaveBeenCalled();
  });

  it('denies a delegated role when it has neither permission in an any-of requirement', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_any_permissions'
        ? ['platform.sensitive_access.audit', 'platform.sensitive_access.approve']
        : undefined,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'staff-assignment', role: PlatformRoleName.PLATFORM_OFFICER_STAFF },
    ]);
    permissions.find.mockResolvedValue([
      { id: 'audit-permission', key: 'platform.sensitive_access.audit', scope: PermissionScope.PLATFORM },
      { id: 'approve-permission', key: 'platform.sensitive_access.approve', scope: PermissionScope.PLATFORM },
    ]);
    grants.findOne.mockResolvedValue(null);

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('queries only active platform role appointments so revoked grants cannot authorize requests', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_permission' ? 'platform.marketplace.moderate' : false,
    );
    platformRoles.find.mockResolvedValue([]);

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);

    const query = platformRoles.find.mock.calls[0][0];
    expect(query.where.userId).toBe('user-1');
    expect(query.where.revokedAt).toBeDefined();
    expect(grants.findOne).not.toHaveBeenCalled();
  });

  it('does not allow a Marketplace-scoped permission through the platform permission guard', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_permission' ? 'marketplace.overview.view' : false,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'staff-assignment', role: PlatformRoleName.PLATFORM_OFFICER_STAFF },
    ]);
    permissions.find.mockResolvedValue([]);

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissions.find).toHaveBeenCalled();
    const permissionQuery = permissions.find.mock.calls[0][0];
    expect(permissionQuery.where.key._value).toEqual(['marketplace.overview.view']);
    expect(permissionQuery.where.scope).toBe(PermissionScope.PLATFORM);
    expect(grants.findOne).not.toHaveBeenCalled();
  });

  it('rejects a permission that is not platform-scoped', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_permission' ? 'platform.users.read' : false,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'admin-assignment', role: PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR },
    ]);
    permissions.find.mockResolvedValue([]);

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
    const permissionQuery = permissions.find.mock.calls[0][0];
    expect(permissionQuery.where.key._value).toEqual(['platform.users.read']);
    expect(permissionQuery.where.scope).toBe(PermissionScope.PLATFORM);
  });
  it('only authorizes an any-of permission granted within the assigned role ceiling', async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === 'platform_any_permissions'
        ? ['platform.marketplace.moderate', 'platform.organizations.review']
        : undefined,
    );
    platformRoles.find.mockResolvedValue([
      { id: 'moderator-assignment', role: PlatformRoleName.MODERATOR },
      { id: 'central-assignment', role: PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR },
    ]);
    permissions.find.mockResolvedValue([
      { id: 'moderate-permission', key: 'platform.marketplace.moderate', scope: PermissionScope.PLATFORM },
      { id: 'review-permission', key: 'platform.organizations.review', scope: PermissionScope.PLATFORM },
    ]);
    grants.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'central-review-grant' });

    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(grants.findOne).toHaveBeenCalledTimes(2);
    expect(grants.findOne).toHaveBeenNthCalledWith(1, {
      where: {
        platformRoleId: 'moderator-assignment',
        permissionId: expect.objectContaining({ _value: ['moderate-permission'] }),
      },
    });
    expect(grants.findOne).toHaveBeenNthCalledWith(2, {
      where: {
        platformRoleId: 'central-assignment',
        permissionId: expect.objectContaining({ _value: ['review-permission'] }),
      },
    });
  });

});

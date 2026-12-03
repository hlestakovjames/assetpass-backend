import { DataSource, Repository } from 'typeorm';
import { UserProfile } from '../identity/entities/user-profile.entity';
import { UserStatus } from '../identity/entities/user.entity';
import { AuthenticatedIdentity } from './auth.service';
import { IdentityResolutionService } from './identity-resolution.service';

describe('IdentityResolutionService', () => {
  let service: IdentityResolutionService;
  let query: jest.Mock;
  let profileRepository: jest.Mocked<Pick<Repository<UserProfile>, 'findOneBy'>>;

  const user = {
    id: '9fed3a07-5a17-4b94-8437-552edeebf5a6',
    fullName: 'Test User',
    email: 'test@example.com',
    status: UserStatus.ACTIVE,
  } as AuthenticatedIdentity;

  beforeEach(() => {
    query = jest.fn();
    profileRepository = { findOneBy: jest.fn().mockResolvedValue(null) };
    const dataSource = {
      query,
      getRepository: jest.fn().mockReturnValue(profileRepository),
    };
    service = new IdentityResolutionService(dataSource as unknown as DataSource);
  });

  it('resolves an active organization and an activated Individual Workspace', async () => {
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          membership_id: 'membership-1',
          membership_status: 'active',
          membership_created_at: new Date('2026-01-01T00:00:00.000Z'),
          joined_at: new Date('2026-01-02T00:00:00.000Z'),
          organization_id: 'organization-1',
          display_name: 'Example Organization',
          category: 'Business',
          organization_status: 'active',
          role_key: 'organization_owner',
          role_name: 'Organization Owner',
          permission_key: 'organization.assets.read',
        },
        {
          membership_id: 'membership-1',
          membership_status: 'active',
          membership_created_at: new Date('2026-01-01T00:00:00.000Z'),
          joined_at: new Date('2026-01-02T00:00:00.000Z'),
          organization_id: 'organization-1',
          display_name: 'Example Organization',
          category: 'Business',
          organization_status: 'active',
          role_key: 'organization_owner',
          role_name: 'Organization Owner',
          permission_key: 'organization.members.read',
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'individual-1', status: 'active' }]);

    const result = await service.resolve(user);

    expect(result.platformRoles).toEqual([]);
    expect(result.platformPermissions).toEqual([]);
    expect(result.organizations).toHaveLength(1);
    expect(result.organizations[0]).toMatchObject({
      id: 'organization-1',
      status: 'active',
      membership: { id: 'membership-1', status: 'active' },
      roles: [{ key: 'organization_owner', name: 'Organization Owner' }],
      permissions: ['organization.assets.read', 'organization.members.read'],
    });
    expect(result.defaultWorkspace).toEqual({
      type: 'organization',
      label: 'Your organizations',
      href: '/organization/overview',
    });
    expect(result.availableWorkspaces.map((workspace) => workspace.type)).toEqual([
      'individual',
      'organization',
    ]);
  });

  it('gives the Global Administrator the platform landing route and all registered platform permissions', async () => {
    query
      .mockResolvedValueOnce([{ role: 'Global Administrator' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { key: 'platform.users.view', scope: 'platform', role: null, appointment_id: null },
        { key: 'platform.organizations.review', scope: 'platform', role: null, appointment_id: null },
        { key: 'marketplace.overview.view', scope: 'marketplace', role: null, appointment_id: null },
      ])
      .mockResolvedValueOnce([{ id: 'individual-1', status: 'active' }]);

    const result = await service.resolve(user);

    expect(result.platformRoles).toEqual(['Global Administrator']);
    expect(result.platformPermissions).toEqual([
      'platform.users.view',
      'platform.organizations.review',
    ]);
    expect(result.defaultWorkspace).toEqual({
      type: 'platform',
      label: 'Platform administration',
      href: '/platform/overview',
    });
    expect(result.availableWorkspaces.map((workspace) => workspace.type)).toEqual([
      'platform',
      'individual',
    ]);
  });

  it('limits Central Platform Administrator permissions to its existing explicit grants', async () => {
    query
      .mockResolvedValueOnce([{ role: 'Central Platform Administrator' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ role: 'Central Platform Administrator', key: 'platform.users.read', scope: 'platform', appointment_id: null }])
      .mockResolvedValueOnce([]);

    const result = await service.resolve(user);

    expect(result.platformRoles).toEqual(['Central Platform Administrator']);
    expect(result.platformPermissions).toEqual(['platform.users.read']);
    expect(query.mock.calls[4][0]).toContain('INNER JOIN platform_role_permissions');
    expect(query.mock.calls[4][0]).toContain('SELECT DISTINCT pr.role, p.key');
    expect(query.mock.calls[4][0]).toContain('pr.revoked_at IS NULL');
    expect(query.mock.calls[4][0]).not.toContain("pr.role = 'Central Platform Administrator'");
    expect(query.mock.calls[4][1]).toEqual([user.id]);
  });

  it('resolves explicit grants for every active platform role within each role permission ceiling', async () => {
    query
      .mockResolvedValueOnce([
        { role: 'Executive/Corporate Management' },
        { role: 'Moderator' },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { role: 'Executive/Corporate Management', key: 'platform.overview.view', scope: 'platform', appointment_id: null },
        { role: 'Executive/Corporate Management', key: 'platform.analytics.assets.view', scope: 'platform', appointment_id: null },
        { role: 'Executive/Corporate Management', key: 'platform.users.read', scope: 'platform', appointment_id: null },
        { role: 'Moderator', key: 'platform.marketplace.moderate', scope: 'platform', appointment_id: null },
        { role: 'Moderator', key: 'platform.organizations.read', scope: 'platform', appointment_id: null },
      ])
      .mockResolvedValueOnce([]);

    const result = await service.resolve(user);

    expect(result.platformRoles).toEqual([
      'Executive/Corporate Management',
      'Moderator',
    ]);
    expect(result.platformPermissions).toEqual([
      'platform.overview.view',
      'platform.analytics.assets.view',
      'platform.marketplace.moderate',
    ]);
    expect(query.mock.calls[4][0]).toContain('INNER JOIN platform_role_permissions');
    expect(query.mock.calls[4][0]).toContain("p.scope = 'platform'");
    expect(query.mock.calls[4][1]).toEqual([user.id]);
  });

  it('resolves Marketplace Administrator permissions as a separate scoped appointment', async () => {
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          role: null,
          key: 'marketplace.overview.view',
          scope: 'marketplace',
          appointment_id: 'marketplace-appointment-1',
        },
        {
          role: null,
          key: 'marketplace.listings.review',
          scope: 'marketplace',
          appointment_id: 'marketplace-appointment-1',
        },
      ])
      .mockResolvedValueOnce([]);

    const result = await service.resolve(user);

    expect(result.marketplaceAdministrator).toEqual({
      active: true,
      appointmentId: 'marketplace-appointment-1',
      permissions: ['marketplace.overview.view', 'marketplace.listings.review'],
    });
    expect(result.marketplaceAdministration).toEqual({
      globalAdministrator: false,
      active: true,
      appointmentId: 'marketplace-appointment-1',
      permissions: ['marketplace.overview.view', 'marketplace.listings.review'],
    });
    expect(result.platformPermissions).toEqual([]);
  });

  it('keeps a pending organization visible without granting an active organization workspace', async () => {
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          membership_id: 'membership-pending',
          membership_status: 'pending',
          membership_created_at: new Date('2026-11-09T00:00:00.000Z'),
          joined_at: null,
          organization_id: 'organization-pending',
          display_name: 'Pending Organization',
          category: 'Non-profit',
          organization_status: 'pending_review',
          role_key: null,
          role_name: null,
          permission_key: null,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.resolve(user);

    expect(result.organizations[0]).toMatchObject({
      status: 'pending_review',
      membership: { status: 'pending' },
      roles: [],
      permissions: [],
    });
    expect(result.defaultWorkspace).toBeNull();
    expect(result.availableWorkspaces).toEqual([]);
  });

  it('does not invent an Individual Workspace for an account without an activated workspace', async () => {
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.resolve(user);

    expect(result.availableWorkspaces).toEqual([]);
    expect(result.defaultWorkspace).toBeNull();
  });
  it('returns complete contact address fields from the central profile', async () => {
    profileRepository.findOneBy.mockResolvedValueOnce({
      firstName: 'Test',
      middleName: null,
      lastName: 'User',
      phoneNumber: '+254712345678',
      alternativePhone: null,
      countryCode: 'KE',
      county: 'Nairobi',
      city: 'Nairobi',
      physicalAddress: 'Central Business District',
      postalAddress: '00100',
      occupation: 'Manager',
      preferredContactMethod: 'email',
      profilePhotoUrl: null,
    } as UserProfile);
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.resolve(user);

    expect(result.profile).toMatchObject({
      physicalAddress: 'Central Business District',
      postalAddress: '00100',
    });
  });

  it('restores a saved session context only when it remains currently available', async () => {
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'individual-1', status: 'active' }])
      .mockResolvedValueOnce([{ context_type: 'individual', context_id: 'individual-1' }]);

    const result = await service.resolve(user, 'session-1');

    expect(result.selectedWorkspace).toEqual({
      type: 'individual',
      id: 'individual-1',
      label: 'Individual workspace',
      href: '/individual/overview',
    });
    expect(result.defaultWorkspace).toEqual(result.selectedWorkspace);
    expect(result).not.toHaveProperty('sessionId');
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining('FROM auth_session_contexts'),
      ['session-1'],
    );
  });

  it('ignores a saved context after its workspace is no longer available', async () => {
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ context_type: 'individual', context_id: 'inactive-workspace' }]);

    const result = await service.resolve(user, 'session-1');

    expect(result.selectedWorkspace).toBeNull();
    expect(result.defaultWorkspace).toBeNull();
  });

});

import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UserProfile } from '../identity/entities/user-profile.entity';
import { AuthenticatedIdentity } from './auth.service';
import { PlatformRoleName } from '../platform-governance/entities/platform-role.entity';
import { isPermissionWithinPlatformRoleCeiling } from '../access-control/platform-role-permission-ceilings';

type PlatformRoleRow = { role: string };
type PermissionRow = { key: string };
type PlatformPermissionGrantRow = { role: string; key: string };
type ApplicationEntitlementRow = { application_key: 'assetpass_app' | 'marketplace'; granted_at: Date | string };
type MarketplaceRepresentationRow = {
  grant_id: string;
  organization_id: string;
  display_name: string;
  effective_at: Date | string;
  expires_at: Date | string | null;
  authority_basis: string;
};
type IndividualWorkspaceRow = { id: string; status: string };
type OrganizationRow = {
  membership_id: string;
  membership_status: string;
  membership_created_at: Date | string;
  joined_at: Date | string | null;
  organization_id: string;
  display_name: string;
  category: string;
  organization_status: string;
  role_key: string | null;
  role_name: string | null;
  permission_key: string | null;
};

export type ResolvedOrganizationIdentity = {
  id: string;
  displayName: string;
  category: string;
  status: string;
  membership: {
    id: string;
    status: string;
    createdAt: Date | string;
    joinedAt: Date | string | null;
  };
  roles: Array<{ key: string; name: string }>;
  permissions: string[];
};

export type ResolvedWorkspace = {
  type: 'platform' | 'individual' | 'organization';
  id?: string;
  label: string;
  href: string;
};

@Injectable()
export class IdentityResolutionService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async resolve(user: AuthenticatedIdentity, sessionId?: string) {
    const resolvedSessionId = sessionId ?? user.sessionId;
    const identity = {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      status: user.status,
    };
    const [profile, platformRoleRows, organizationRows, entitlementRows, marketplaceRepresentationRows] = await Promise.all([
      this.dataSource.getRepository(UserProfile).findOneBy({ userId: user.id }),
      this.dataSource.query<PlatformRoleRow[]>(
        `SELECT role FROM platform_roles
         WHERE user_id = $1 AND revoked_at IS NULL
         ORDER BY assigned_at ASC`,
        [user.id],
      ),
      this.dataSource.query<OrganizationRow[]>(
        `SELECT
           m.id AS membership_id,
           m.status AS membership_status,
           m.created_at AS membership_created_at,
           m.joined_at AS joined_at,
           o.id AS organization_id,
           o.display_name AS display_name,
           o.category AS category,
           o.status AS organization_status,
           r.key AS role_key,
           r.name AS role_name,
           p.key AS permission_key
         FROM organization_memberships m
         INNER JOIN organizations o ON o.id = m.organization_id
         LEFT JOIN organization_membership_roles mr
           ON mr.membership_id = m.id
           AND mr.revoked_at IS NULL
           AND m.status = 'active'
           AND o.status = 'active'
         LEFT JOIN organization_roles r
           ON r.id = mr.role_id AND r.is_active = TRUE
           AND (r.organization_id IS NULL OR r.organization_id = o.id)
         LEFT JOIN organization_role_permissions rp ON rp.role_id = r.id
         LEFT JOIN permissions p
           ON p.id = rp.permission_id AND p.scope = 'organization'
         WHERE m.user_id = $1 AND m.status <> 'removed'
         ORDER BY m.created_at DESC, r.name ASC, p.key ASC`,
        [user.id],
      ),
      this.dataSource.query<ApplicationEntitlementRow[]>(
        `SELECT application_key, granted_at
         FROM user_application_entitlements
         WHERE user_id = $1 AND revoked_at IS NULL
         ORDER BY application_key ASC`,
        [user.id],
      ),
      this.dataSource.query<MarketplaceRepresentationRow[]>(
        `SELECT
           representative.id AS grant_id,
           organization.id AS organization_id,
           organization.display_name,
           representative.effective_at,
           representative.expires_at,
           representative.authority_basis
         FROM organization_marketplace_representatives representative
         INNER JOIN organizations organization
           ON organization.id = representative.organization_id
         INNER JOIN organization_application_entitlements entitlement
           ON entitlement.organization_id = organization.id
           AND entitlement.application_key = 'marketplace'
           AND entitlement.revoked_at IS NULL
         INNER JOIN organization_memberships membership
           ON membership.id = representative.membership_id
           AND membership.organization_id = organization.id
           AND membership.user_id = representative.user_id
           AND membership.status = 'active'
         INNER JOIN users user_account
           ON user_account.id = representative.user_id
           AND user_account.status = 'active'
           AND user_account.approval_status = 'approved'
           AND user_account.deactivated_at IS NULL
         WHERE representative.user_id = $1
           AND representative.revoked_at IS NULL
           AND representative.effective_at <= NOW()
           AND (representative.expires_at IS NULL OR representative.expires_at > NOW())
           AND organization.status = 'active'
         ORDER BY organization.display_name ASC`,
        [user.id],
      ),
    ]);

    const activeEntitlements = new Map<string, Date | string>(
      entitlementRows.map((row): [string, Date | string] => [row.application_key, row.granted_at]),
    );
    const applicationEntitlements = {
      assetpassApp: {
        active: activeEntitlements.has('assetpass_app'),
        grantedAt: activeEntitlements.get('assetpass_app') ?? null,
      },
      marketplace: {
        active: activeEntitlements.has('marketplace'),
        grantedAt: activeEntitlements.get('marketplace') ?? null,
      },
    };
    const platformRoles = platformRoleRows.map((row) => row.role);
    const isGlobalAdministrator = platformRoles.includes('Global Administrator');

    const marketplaceOrganizationRepresentations = marketplaceRepresentationRows.map((row) => ({
      grantId: row.grant_id,
      organizationId: row.organization_id,
      displayName: row.display_name,
      effectiveAt: row.effective_at,
      expiresAt: row.expires_at,
      authorityBasis: row.authority_basis,
    }));

    const marketplaceAdministratorRows = await this.dataSource.query<
      Array<{ appointment_id: string; permission_key: string | null }>
    >(
      `SELECT appointment.id AS appointment_id, permission.key AS permission_key
       FROM marketplace_administrator_appointments appointment
       LEFT JOIN marketplace_administrator_permissions grant_row
         ON grant_row.appointment_id = appointment.id
         AND grant_row.revoked_at IS NULL
       LEFT JOIN permissions permission
         ON permission.id = grant_row.permission_id
         AND permission.scope = 'marketplace'
       WHERE appointment.user_id = $1
         AND appointment.revoked_at IS NULL
       ORDER BY permission.key ASC`,
      [user.id],
    );
    const marketplaceAdministrator = marketplaceAdministratorRows.length
      ? {
          active: true,
          appointmentId: marketplaceAdministratorRows[0].appointment_id,
          permissions: marketplaceAdministratorRows
            .map((row) => row.permission_key)
            .filter((key): key is string => Boolean(key)),
        }
      : { active: false, appointmentId: null, permissions: [] as string[] };

    const marketplaceAdministrationPermissions = isGlobalAdministrator
      ? await this.dataSource.query<PermissionRow[]>(
          `SELECT key FROM permissions WHERE scope = 'marketplace' ORDER BY key ASC`,
        )
      : marketplaceAdministratorRows
          .map((row) => row.permission_key)
          .filter((key): key is string => Boolean(key));
    const marketplaceAdministration = {
      globalAdministrator: isGlobalAdministrator,
      active: isGlobalAdministrator || marketplaceAdministrator.active,
      appointmentId: marketplaceAdministrator.appointmentId,
      permissions: isGlobalAdministrator
        ? marketplaceAdministrationPermissions.map((row) => row.key)
        : marketplaceAdministrator.permissions,
    };

    let platformPermissions: string[];
    if (isGlobalAdministrator) {
      const permissionRows = await this.dataSource.query<PermissionRow[]>(
        `SELECT key FROM permissions WHERE scope = 'platform' ORDER BY key ASC`,
      );
      platformPermissions = permissionRows.map((row) => row.key);
    } else {
      // Resolve grants across every active platform role, then apply the same
      // per-role permission ceiling used by PlatformPermissionGuard. Do not
      // infer permissions from role names or combine grants across roles.
      const permissionRows = await this.dataSource.query<PlatformPermissionGrantRow[]>(
        `SELECT DISTINCT pr.role, p.key
         FROM platform_roles pr
         INNER JOIN platform_role_permissions prp ON prp.platform_role_id = pr.id
         INNER JOIN permissions p ON p.id = prp.permission_id
         WHERE pr.user_id = $1
           AND pr.revoked_at IS NULL
           AND p.scope = 'platform'
         ORDER BY p.key ASC, pr.role ASC`,
        [user.id],
      );
      platformPermissions = [...new Set(
        permissionRows
          .filter((row) =>
            isPermissionWithinPlatformRoleCeiling(
              row.role as PlatformRoleName,
              row.key,
            ),
          )
          .map((row) => row.key),
      )];
    }

    const individualWorkspaceRows = await this.dataSource.query<IndividualWorkspaceRow[]>(
      `SELECT id, status
       FROM individual_workspaces
       WHERE user_id = $1 AND status = 'active'
       LIMIT 1`,
      [user.id],
    );
    const individualWorkspace = individualWorkspaceRows[0] ?? null;

    const organizationsById = new Map<string, ResolvedOrganizationIdentity>();
    for (const row of organizationRows) {
      let organization = organizationsById.get(row.organization_id);
      if (!organization) {
        organization = {
          id: row.organization_id,
          displayName: row.display_name,
          category: row.category,
          status: row.organization_status,
          membership: {
            id: row.membership_id,
            status: row.membership_status,
            createdAt: row.membership_created_at,
            joinedAt: row.joined_at,
          },
          roles: [],
          permissions: [],
        };
        organizationsById.set(row.organization_id, organization);
      }
      if (row.role_key && row.role_name &&
          !organization.roles.some((role) => role.key === row.role_key)) {
        organization.roles.push({ key: row.role_key, name: row.role_name });
      }
      if (row.permission_key &&
          !organization.permissions.includes(row.permission_key)) {
        organization.permissions.push(row.permission_key);
      }
    }

    const organizations = [...organizationsById.values()];
    const availableWorkspaces: ResolvedWorkspace[] = [];

    if (individualWorkspace) {
      availableWorkspaces.push({
        type: 'individual',
        id: individualWorkspace.id,
        label: 'Individual workspace',
        href: '/individual/overview',
      });
    }

    if (platformRoles.length) {
      availableWorkspaces.unshift({
        type: 'platform',
        label: 'Platform administration',
        href: '/platform/overview',
      });
    }

    for (const organization of organizations) {
      if (organization.status === 'active' &&
          organization.membership.status === 'active') {
        availableWorkspaces.push({
          type: 'organization',
          id: organization.id,
          label: organization.displayName,
          href: `/organization/${organization.id}`,
        });
      }
    }

    const activeOrganization = organizations.find((organization) =>
      organization.status === 'active' &&
      organization.membership.status === 'active',
    );

    const defaultWorkspace = platformRoles.length
      ? availableWorkspaces.find((workspace) => workspace.type === 'platform')!
      : activeOrganization
        ? {
            type: 'organization' as const,
            label: 'Your organizations',
            href: '/organization/overview',
          }
        : individualWorkspace
          ? availableWorkspaces.find((workspace) => workspace.type === 'individual')!
          : null;

    const selectedRows = resolvedSessionId
      ? await this.dataSource.query<Array<{ context_type: string; context_id: string | null }>>(
          `SELECT context_type, context_id FROM auth_session_contexts WHERE session_id = $1 LIMIT 1`,
          [resolvedSessionId],
        )
      : [];
    const savedSelection = selectedRows[0];
    const selectedWorkspace = savedSelection
      ? availableWorkspaces.find((workspace) =>
          workspace.type === savedSelection.context_type &&
          (workspace.type === 'platform' || workspace.id === savedSelection.context_id),
        ) ?? null
      : null;

    return {
      ...identity,
      applicationEntitlements,
      marketplaceOrganizationRepresentations,
      marketplaceAdministrator,
      marketplaceAdministration,
      profile: profile ? {
        firstName: profile.firstName,
        middleName: profile.middleName,
        lastName: profile.lastName,
        phoneNumber: profile.phoneNumber,
        alternativePhone: profile.alternativePhone,
        countryCode: profile.countryCode,
        regionId: profile.regionId,
        cityId: profile.cityId,
        county: profile.county,
        city: profile.city,
        physicalAddress: profile.physicalAddress,
        postalAddress: profile.postalAddress,
        occupation: profile.occupation,
        preferredContactMethod: profile.preferredContactMethod,
        profilePhotoUrl: profile.profilePhotoUrl,
      } : null,
      platformRoles,
      platformPermissions,
      organizations,
      availableWorkspaces,
      defaultWorkspace: selectedWorkspace ?? defaultWorkspace,
      selectedWorkspace: selectedWorkspace ?? null,
    };
  }
}

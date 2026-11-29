import { PlatformRoleName } from '../platform-governance/entities/platform-role.entity';

/**
 * Hard permission ceilings for delegated platform appointments.
 *
 * These are ceilings, not role bundles: no permission is granted by assigning
 * a role. The Global Administrator must still explicitly grant each permission.
 * Add a permission here only after its scope and backend enforcement are ready.
 */
export const PLATFORM_ROLE_PERMISSION_CEILINGS: Readonly<Record<PlatformRoleName, readonly string[]>> = {
  [PlatformRoleName.GLOBAL_ADMINISTRATOR]: [],
  [PlatformRoleName.CENTRAL_PLATFORM_ADMINISTRATOR]: [
    'platform.users.read',
    'platform.users.approve',
    'platform.users.manage',
    'platform.organizations.read',
    'platform.organizations.review',
    'platform.localization.manage',
    'platform.communications.manage',
    'platform.support.manage',
    'platform.disputes.manage',
  ],
  [PlatformRoleName.EXECUTIVE_CORPORATE_MANAGEMENT]: [
    'platform.overview.view',
    'platform.analytics.assets.view',
  ],
  [PlatformRoleName.DEPARTMENT_BUSINESS_UNIT_MANAGER]: [
    'platform.overview.view',
    'platform.analytics.assets.view',
  ],
  // No application-specific permission namespace exists yet. Do not expose
  // global product, integration, settings or operations controls as a proxy.
  [PlatformRoleName.APPLICATION_ADMINISTRATOR]: [],
  // Functional ownership has no enforced functional-resource boundary yet.
  [PlatformRoleName.FUNCTIONAL_MANAGER]: [
    'platform.overview.view',
    'platform.analytics.assets.view',
  ],
  [PlatformRoleName.PLATFORM_OFFICER_STAFF]: [
    'platform.users.read',
    'platform.users.approve',
    'platform.organizations.read',
    'platform.organizations.review',
    'platform.assets.review',
    'platform.marketplace.moderate',
    'platform.support.manage',
    'platform.disputes.manage',
  ],
  [PlatformRoleName.MODERATOR]: [
    'platform.marketplace.moderate',
    'platform.disputes.manage',
  ],
};

export function isPermissionWithinPlatformRoleCeiling(
  role: PlatformRoleName,
  permissionKey: string,
): boolean {
  return role === PlatformRoleName.GLOBAL_ADMINISTRATOR
    || PLATFORM_ROLE_PERMISSION_CEILINGS[role]?.includes(permissionKey) === true;
}

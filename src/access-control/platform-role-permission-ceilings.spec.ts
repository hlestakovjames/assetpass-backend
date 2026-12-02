import { PlatformRoleName } from '../platform-governance/entities/platform-role.entity';
import {
  isPermissionWithinPlatformRoleCeiling,
  PLATFORM_ROLE_PERMISSION_CEILINGS,
} from './platform-role-permission-ceilings';

describe('Phase 1 delegated platform permission ceilings', () => {
  it('keeps every non-owner role explicitly grant-driven rather than automatically bundled', () => {
    for (const role of Object.values(PlatformRoleName)) {
      if (role === PlatformRoleName.GLOBAL_ADMINISTRATOR) continue;
      expect(Array.isArray(PLATFORM_ROLE_PERMISSION_CEILINGS[role])).toBe(true);
    }
  });

  it('limits moderators to Marketplace moderation and dispute handling', () => {
    expect(PLATFORM_ROLE_PERMISSION_CEILINGS[PlatformRoleName.MODERATOR]).toEqual([
      'platform.marketplace.moderate',
      'platform.disputes.manage',
    ]);
    expect(isPermissionWithinPlatformRoleCeiling(
      PlatformRoleName.MODERATOR,
      'platform.security.manage',
    )).toBe(false);
  });

  it('withholds global application configuration until application-scoped permissions exist', () => {
    expect(PLATFORM_ROLE_PERMISSION_CEILINGS[PlatformRoleName.APPLICATION_ADMINISTRATOR]).toEqual([]);
    expect(isPermissionWithinPlatformRoleCeiling(
      PlatformRoleName.APPLICATION_ADMINISTRATOR,
      'platform.settings.manage',
    )).toBe(false);
  });

  it('withholds sensitive security, audit export, compliance and private-record access from delegated ceilings', () => {
    const restricted = [
      'platform.security.read',
      'platform.security.manage',
      'platform.audit.export',
      'platform.compliance.manage',
      'platform.sensitive_access.approve',
      'platform.sensitive_access.audit',
    ];
    for (const role of Object.values(PlatformRoleName)) {
      if (role === PlatformRoleName.GLOBAL_ADMINISTRATOR) continue;
      for (const permission of restricted) {
        expect(isPermissionWithinPlatformRoleCeiling(role, permission)).toBe(false);
      }
    }
  });

  it('limits executive, department and functional oversight to aggregate visibility', () => {
    const oversightRoles = [
      PlatformRoleName.EXECUTIVE_CORPORATE_MANAGEMENT,
      PlatformRoleName.DEPARTMENT_BUSINESS_UNIT_MANAGER,
      PlatformRoleName.FUNCTIONAL_MANAGER,
    ];
    for (const role of oversightRoles) {
      expect(PLATFORM_ROLE_PERMISSION_CEILINGS[role]).toEqual([
        'platform.overview.view',
        'platform.analytics.assets.view',
      ]);
      expect(isPermissionWithinPlatformRoleCeiling(
        role,
        'platform.analytics.export',
      )).toBe(false);
    }
  });

  it('does not allow delegated platform roles to inherit Marketplace-scoped permissions', () => {
    const marketplacePermissions = [
      'marketplace.overview.view',
      'marketplace.listings.review',
      'marketplace.listings.moderate',
      'marketplace.participants.manage',
      'marketplace.trust.review',
      'marketplace.disputes.manage',
      'marketplace.policies.manage',
      'marketplace.analytics.view',
      'marketplace.settings.manage',
    ];
    for (const role of Object.values(PlatformRoleName)) {
      if (role === PlatformRoleName.GLOBAL_ADMINISTRATOR) continue;
      for (const permission of marketplacePermissions) {
        expect(isPermissionWithinPlatformRoleCeiling(role, permission)).toBe(false);
      }
    }
  });

  it('keeps Global Administrator succession and full authority outside delegated grants', () => {
    expect(PLATFORM_ROLE_PERMISSION_CEILINGS[PlatformRoleName.GLOBAL_ADMINISTRATOR]).toEqual([]);
    expect(isPermissionWithinPlatformRoleCeiling(
      PlatformRoleName.GLOBAL_ADMINISTRATOR,
      'platform.security.manage',
    )).toBe(true);
  });
  it('keeps asset registration review outside Phase 1 delegated platform ceilings', () => {
    for (const role of Object.values(PlatformRoleName)) {
      if (role === PlatformRoleName.GLOBAL_ADMINISTRATOR) continue;
      expect(isPermissionWithinPlatformRoleCeiling(
        role,
        'platform.assets.review',
      )).toBe(false);
    }
  });

});

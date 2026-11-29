import { GUARDS_METADATA } from '@nestjs/common/constants';
import { CookieCsrfGuard } from './cookie-csrf.guard';
import { AuthController } from '../controllers/auth.controller';
import { PlatformAccessController } from '../../access-control/platform-access.controller';
import { PlatformRoleAssignmentsController } from '../../access-control/platform-role-assignments.controller';
import { PlatformSensitiveAccessController } from '../../access-control/platform-sensitive-access.controller';
import { PlatformUsersController } from '../../access-control/platform-users.controller';
import { AssetsController } from '../../assets/assets.controller';
import { OrganizationAssetsController } from '../../assets/organization-assets.controller';
import { OrganizationsController } from '../../organizations/organizations.controller';
import { PlatformOrganizationsController } from '../../organizations/platform-organizations.controller';
import { IndividualWorkspaceController } from '../../workspaces/individual-workspace.controller';
import { WorkspaceContextController } from '../../workspaces/workspace-context.controller';

const protectedMutations = [
  [AuthController, 'refresh'],
  [AuthController, 'logout'],
  [AuthController, 'changePassword'],
  [AuthController, 'optInMarketplace'],
  [AuthController, 'revokeMarketplace'],
  [AuthController, 'optInAssetPassApp'],
  [AuthController, 'updateProfile'],
  [PlatformAccessController, 'assignAdministrator'],
  [PlatformAccessController, 'revokeAdministrator'],
  [PlatformAccessController, 'replaceAdministratorPermissions'],
  [PlatformRoleAssignmentsController, 'assignRole'],
  [PlatformRoleAssignmentsController, 'revokeRole'],
  [PlatformRoleAssignmentsController, 'replaceAssignmentPermissions'],
  [PlatformSensitiveAccessController, 'requestAccess'],
  [PlatformSensitiveAccessController, 'approve'],
  [PlatformSensitiveAccessController, 'deny'],
  [PlatformSensitiveAccessController, 'revoke'],
  [PlatformUsersController, 'review'],
  [PlatformOrganizationsController, 'review'],
  [PlatformOrganizationsController, 'reviewEvidence'],
  [OrganizationsController, 'register'],
  [OrganizationsController, 'createCustomRole'],
  [OrganizationsController, 'replaceCustomRolePermissions'],
  [OrganizationsController, 'deactivateCustomRole'],
  [OrganizationsController, 'inviteMember'],
  [OrganizationsController, 'acceptInvitation'],
  [OrganizationsController, 'changeMemberStatus'],
  [OrganizationsController, 'createDepartment'],
  [OrganizationsController, 'assignMemberToDepartment'],
  [OrganizationsController, 'revokeMemberFromDepartment'],
  [OrganizationsController, 'initiateFoundingOwnerSuccession'],
  [OrganizationsController, 'approveFoundingOwnerSuccession'],
  [OrganizationsController, 'rejectFoundingOwnerSuccession'],
  [OrganizationsController, 'acceptFoundingOwnerSuccession'],
  [OrganizationsController, 'cancelFoundingOwnerSuccession'],
  [OrganizationsController, 'optInMarketplace'],
  [OrganizationsController, 'revokeMarketplace'],
  [OrganizationsController, 'grantMarketplaceRepresentative'],
  [OrganizationsController, 'revokeMarketplaceRepresentative'],
  [OrganizationsController, 'changeMemberRole'],
  [AssetsController, 'createIndividual'],
  [AssetsController, 'reviewIndividual'],
  [OrganizationAssetsController, 'create'],
  [OrganizationAssetsController, 'review'],
  [IndividualWorkspaceController, 'activate'],
  [IndividualWorkspaceController, 'deactivate'],
  [WorkspaceContextController, 'select'],
] as const;

describe('Cookie CSRF guard coverage for authenticated mutations', () => {
  it.each(protectedMutations)('%s.%s requires CookieCsrfGuard', (controller, method) => {
    const prototype = controller.prototype as unknown as Record<string, unknown>;
    const handler = prototype[method as string];
    expect(handler).toBeDefined();
    const guards = Reflect.getMetadata(GUARDS_METADATA, handler as object) as unknown[] | undefined;
    expect(guards).toContain(CookieCsrfGuard);
  });
});

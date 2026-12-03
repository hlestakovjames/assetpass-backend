import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlatformRole } from '../platform-governance/entities/platform-role.entity';
import { User } from '../identity/entities/user.entity';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { OrganizationRole } from './entities/organization-role.entity';
import { OrganizationMembershipRole } from './entities/organization-membership-role.entity';
import { OrganizationRolePermission } from './entities/organization-role-permission.entity';
import { PlatformRolePermission } from './entities/platform-role-permission.entity';
import { Permission } from './entities/permission.entity';
import { MarketplaceAdministratorAppointment } from './entities/marketplace-administrator-appointment.entity';
import { MarketplaceAdministratorPermission } from './entities/marketplace-administrator-permission.entity';
import { PlatformAccessController } from './platform-access.controller';
import { PlatformRoleAssignmentsController } from './platform-role-assignments.controller';
import { MarketplaceAdministratorsController } from './marketplace-administrators.controller';
import { PlatformUsersController } from './platform-users.controller';
import { PlatformPermissionGuard } from './platform-permission.guard';
import { MarketplacePermissionGuard } from './marketplace-permission.guard';
import { PlatformSensitiveAccessGrant } from './entities/platform-sensitive-access-grant.entity';
import { PlatformSensitiveAccessController } from './platform-sensitive-access.controller';
import { PlatformSensitiveAccessService } from './platform-sensitive-access.service';

@Module({
  imports: [TypeOrmModule.forFeature([
    PlatformRole, PlatformRolePermission, OrganizationRole,
    OrganizationMembershipRole, OrganizationRolePermission, Permission,
    MarketplaceAdministratorAppointment, MarketplaceAdministratorPermission,
    User, PlatformAuditLog, PlatformSensitiveAccessGrant,
  ])],
  controllers: [
    PlatformAccessController,
    PlatformRoleAssignmentsController,
    MarketplaceAdministratorsController,
    PlatformUsersController,
    PlatformSensitiveAccessController,
  ],
  providers: [PlatformPermissionGuard, MarketplacePermissionGuard, PlatformSensitiveAccessService],
  exports: [TypeOrmModule, PlatformPermissionGuard, MarketplacePermissionGuard, PlatformSensitiveAccessService],
})
export class AccessControlModule {}

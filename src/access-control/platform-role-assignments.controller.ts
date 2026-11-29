import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../auth/guards/cookie-csrf.guard';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { User, UserApprovalStatus, UserStatus } from '../identity/entities/user.entity';
import {
  PLATFORM_ROLE_DEFINITIONS,
  PlatformRole,
  PlatformRoleName,
} from '../platform-governance/entities/platform-role.entity';
import { Permission, PermissionScope } from './entities/permission.entity';
import { PlatformRolePermission } from './entities/platform-role-permission.entity';
import { PlatformPermissionGuard } from './platform-permission.guard';
import { RequirePlatformOwner } from './platform-permission.decorator';
import { PlatformSensitiveAccessService, PLATFORM_USER_DIRECTORY_RESOURCE_ID } from './platform-sensitive-access.service';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };

@Controller('platform')
@UseGuards(JwtAuthGuard, PlatformPermissionGuard)
export class PlatformRoleAssignmentsController {
  constructor(
    @InjectRepository(PlatformRole) private readonly roles: Repository<PlatformRole>,
    @InjectRepository(PlatformRolePermission) private readonly grants: Repository<PlatformRolePermission>,
    @InjectRepository(Permission) private readonly permissions: Repository<Permission>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(PlatformAuditLog) private readonly auditLogs: Repository<PlatformAuditLog>,
    private readonly sensitiveAccess: PlatformSensitiveAccessService,
  ) {}

  @Get('roles')
  @RequirePlatformOwner()
  listRoleCatalog() {
    return PLATFORM_ROLE_DEFINITIONS;
  }

  @Get('role-assignments')
  @RequirePlatformOwner()
  async listAssignments(@Req() request: AuthenticatedRequest) {
    await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'platform_user_directory', PLATFORM_USER_DIRECTORY_RESOURCE_ID, null,
    );
    const roles = await this.roles.find({
      where: { revokedAt: IsNull() },
      order: { assignedAt: 'DESC' },
    });
    if (!roles.length) return [];
    const users = await this.users.find({
      where: { id: In(roles.map((role) => role.userId)) },
      select: { id: true, fullName: true, status: true },
    });
    const grants = await this.grants.find({
      where: { platformRoleId: In(roles.map((role) => role.id)) },
    });
    const permissionIds = [...new Set(grants.map((grant) => grant.permissionId))];
    const permissions = permissionIds.length
      ? await this.permissions.find({ where: { id: In(permissionIds), scope: PermissionScope.PLATFORM } })
      : [];
    const permissionKeys = new Map(permissions.map((permission) => [permission.id, permission.key]));
    const userMap = new Map(users.map((user) => [user.id, user]));
    return roles.map((role) => ({
      id: role.id,
      role: role.role,
      assignedAt: role.assignedAt,
      reason: role.reason,
      user: userMap.get(role.userId) ?? null,
      permissionKeys: grants
        .filter((grant) => grant.platformRoleId === role.id)
        .map((grant) => permissionKeys.get(grant.permissionId))
        .filter((key): key is string => Boolean(key)),
    }));
  }

  @Get('role-candidates')
  @RequirePlatformOwner()
  async listRoleCandidates(@Req() request: AuthenticatedRequest) {
    await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'platform_user_directory', PLATFORM_USER_DIRECTORY_RESOURCE_ID, null,
    );
    return this.users.find({
      where: {
        status: UserStatus.ACTIVE,
        approvalStatus: UserApprovalStatus.APPROVED,
        deactivatedAt: IsNull(),
      },
      select: { id: true, fullName: true, status: true, approvalStatus: true },
      order: { fullName: 'ASC' },
    });
  }

  @Post('role-assignments')
  @UseGuards(CookieCsrfGuard)
  @RequirePlatformOwner()
  async assignRole(
    @Req() request: AuthenticatedRequest,
    @Body() body: { userId?: unknown; role?: unknown; reason?: unknown },
  ) {
    if (
      !body ||
      typeof body.userId !== 'string' ||
      typeof body.role !== 'string' ||
      typeof body.reason !== 'string' ||
      !body.reason.trim()
    ) {
      throw new BadRequestException('A userId, platform role and assignment reason are required.');
    }
    if (
      !Object.values(PlatformRoleName).includes(body.role as PlatformRoleName) ||
      body.role === PlatformRoleName.GLOBAL_ADMINISTRATOR
    ) {
      throw new BadRequestException('Select an assignable platform role. Global Administrator appointments use the protected governance process.');
    }
    const user = await this.users.findOne({
      where: { id: body.userId, status: UserStatus.ACTIVE, approvalStatus: UserApprovalStatus.APPROVED, deactivatedAt: IsNull() },
      select: { id: true, status: true, approvalStatus: true, deactivatedAt: true },
    });
    if (!user) throw new NotFoundException('An active user account was not found.');
    const existing = await this.roles.findOne({
      where: { userId: body.userId, role: body.role as PlatformRoleName, revokedAt: IsNull() },
    });
    if (existing) throw new ConflictException('This user already has this active platform role.');
    const role = await this.roles.save(this.roles.create({
      userId: body.userId,
      role: body.role as PlatformRoleName,
      assignedByUserId: request.user.id,
      revokedAt: null,
      reason: body.reason.trim(),
    }));
    await this.auditLogs.save({
      actorUserId: request.user.id,
      action: 'platform.role.assigned',
      entityType: 'platform_role',
      entityId: role.id,
      outcome: 'success',
      reason: body.reason.trim(),
      metadata: { targetUserId: body.userId, role: role.role },
    });
    return { id: role.id, userId: role.userId, role: role.role, assignedAt: role.assignedAt };
  }

  @Delete('role-assignments/:roleId')
  @UseGuards(CookieCsrfGuard)
  @RequirePlatformOwner()
  async revokeRole(
    @Param('roleId') roleId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: { reason?: unknown },
  ) {
    const role = await this.roles.findOne({
      where: { id: roleId, revokedAt: IsNull() },
    });
    if (!role) throw new NotFoundException('Active platform role assignment not found.');
    if (role.role === PlatformRoleName.GLOBAL_ADMINISTRATOR) {
      throw new BadRequestException('Global Administrator appointments must use the protected governance process.');
    }
    if (typeof body?.reason !== 'string' || !body.reason.trim()) {
      throw new BadRequestException('A revocation reason is required.');
    }
    role.revokedAt = new Date();
    await this.roles.save(role);
    await this.auditLogs.save({
      actorUserId: request.user.id,
      action: 'platform.role.revoked',
      entityType: 'platform_role',
      entityId: role.id,
      outcome: 'success',
      reason: body.reason.trim(),
      metadata: { targetUserId: role.userId, role: role.role },
    });
    return { id: role.id, revoked: true };
  }

  @Get('role-assignments/:roleId/permissions')
  @RequirePlatformOwner()
  async listAssignmentPermissions(@Param('roleId') roleId: string) {
    const role = await this.roles.findOneBy({ id: roleId, revokedAt: IsNull() });
    if (!role) throw new NotFoundException('Active platform role assignment not found.');
    return this.grants.createQueryBuilder('grant')
      .innerJoin(Permission, 'permission', 'permission.id = grant.permission_id')
      .where('grant.platform_role_id = :roleId', { roleId })
      .andWhere('permission.scope = :scope', { scope: PermissionScope.PLATFORM })
      .select(['permission.key AS key', 'permission.name AS name'])
      .orderBy('permission.key', 'ASC')
      .getRawMany();
  }

  @Put('role-assignments/:roleId/permissions')
  @UseGuards(CookieCsrfGuard)
  @RequirePlatformOwner()
  async replaceAssignmentPermissions(
    @Param('roleId') roleId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: { permissionKeys?: unknown; reason?: unknown },
  ) {
    if (
      !body ||
      !Array.isArray(body.permissionKeys) ||
      body.permissionKeys.length > 100 ||
      body.permissionKeys.some((key) => typeof key !== 'string') ||
      typeof body.reason !== 'string' ||
      !body.reason.trim()
    ) {
      throw new BadRequestException('Provide a valid permissionKeys array and a reason for the permission change.');
    }
    const role = await this.roles.findOneBy({ id: roleId, revokedAt: IsNull() });
    if (!role) throw new NotFoundException('Active platform role assignment not found.');
    if (role.role === PlatformRoleName.GLOBAL_ADMINISTRATOR) {
      throw new BadRequestException('Global Administrator retains the complete platform operational permission set and is not managed through delegated grants.');
    }
    const keys = [...new Set(body.permissionKeys as string[])];
    const permissions = keys.length
      ? await this.permissions.find({ where: { key: In(keys), scope: PermissionScope.PLATFORM } })
      : [];
    if (permissions.length !== keys.length) {
      throw new BadRequestException('One or more permission keys are invalid or not platform-scoped.');
    }
    if (role.role === PlatformRoleName.DEPARTMENT_BUSINESS_UNIT_MANAGER) {
      const safeDepartmentPermissions = new Set([
        'platform.overview.view',
        'platform.analytics.assets.view',
      ]);
      if (keys.some((key) => !safeDepartmentPermissions.has(key))) {
        throw new BadRequestException('Department/Business Unit Managers are limited to aggregate overview permissions until platform department scoping is implemented.');
      }
    }
    await this.grants.manager.transaction(async (manager) => {
      await manager.getRepository(PlatformRolePermission).delete({ platformRoleId: role.id });
      if (permissions.length) {
        await manager.getRepository(PlatformRolePermission).insert(permissions.map((permission) => ({
          platformRoleId: role.id,
          permissionId: permission.id,
          grantedByUserId: request.user.id,
        })));
      }
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: request.user.id,
        action: 'platform.role.permissions.replaced',
        entityType: 'platform_role',
        entityId: role.id,
        outcome: 'success',
        reason: (body.reason as string).trim(),
        metadata: { targetUserId: role.userId, role: role.role, permissionKeys: keys },
      });
    });
    return { id: role.id, permissionKeys: keys };
  }
}

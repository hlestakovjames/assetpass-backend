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
import { In, IsNull, Not, Repository } from 'typeorm';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../auth/guards/cookie-csrf.guard';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { User, UserStatus } from '../identity/entities/user.entity';
import { Permission, PermissionScope } from './entities/permission.entity';
import { MarketplaceAdministratorAppointment } from './entities/marketplace-administrator-appointment.entity';
import { MarketplaceAdministratorPermission } from './entities/marketplace-administrator-permission.entity';
import { MarketplacePermissionGuard } from './marketplace-permission.guard';
import { PlatformSensitiveAccessService, PLATFORM_USER_DIRECTORY_RESOURCE_ID } from './platform-sensitive-access.service';
import { PlatformPermissionGuard } from './platform-permission.guard';
import { RequirePlatformOwner } from './platform-permission.decorator';
import { RequireMarketplacePermission } from './marketplace-permission.decorator';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };
const MANAGEMENT_PERMISSION = 'marketplace.settings.manage';

@Controller('platform/marketplace-administrators')
@UseGuards(JwtAuthGuard, PlatformPermissionGuard, MarketplacePermissionGuard)
@RequirePlatformOwner()
export class MarketplaceAdministratorsController {
  constructor(
    @InjectRepository(MarketplaceAdministratorAppointment)
    private readonly appointments: Repository<MarketplaceAdministratorAppointment>,
    @InjectRepository(MarketplaceAdministratorPermission)
    private readonly grants: Repository<MarketplaceAdministratorPermission>,
    @InjectRepository(Permission)
    private readonly permissions: Repository<Permission>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly sensitiveAccess: PlatformSensitiveAccessService,
  ) {}

  @Get('permissions')
  @RequireMarketplacePermission(MANAGEMENT_PERMISSION)
  async listPermissionCatalog() {
    return this.permissions.find({
      where: { scope: PermissionScope.MARKETPLACE },
      select: { id: true, key: true, name: true, description: true, scope: true },
      order: { key: 'ASC' },
    });
  }

  @Get('candidates')
  @RequireMarketplacePermission(MANAGEMENT_PERMISSION)
  async listCandidates(@Req() request: AuthenticatedRequest) {
    await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'platform_user_directory', PLATFORM_USER_DIRECTORY_RESOURCE_ID, null,
    );
    const activeAppointments = await this.appointments.find({
      where: { revokedAt: IsNull() },
      select: { userId: true },
    });
    const alreadyAppointed = activeAppointments.map((appointment) => appointment.userId);
    return this.users.find({
      where: {
        status: UserStatus.ACTIVE,
        emailVerifiedAt: Not(IsNull()),
        deactivatedAt: IsNull(),
        ...(alreadyAppointed.length ? { id: Not(In(alreadyAppointed)) } : {}),
      },
      select: { id: true, fullName: true, status: true, emailVerifiedAt: true },
      order: { fullName: 'ASC' },
    });
  }

  @Get()
  @RequireMarketplacePermission(MANAGEMENT_PERMISSION)
  async listAppointments(@Req() request: AuthenticatedRequest) {
    await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'platform_user_directory', PLATFORM_USER_DIRECTORY_RESOURCE_ID, null,
    );
    const appointments = await this.appointments.find({
      where: { revokedAt: IsNull() },
      order: { assignedAt: 'DESC' },
    });
    if (!appointments.length) return [];
    const userIds = [...new Set(appointments.map((appointment) => appointment.userId))];
    const users = await this.users.find({
      where: { id: In(userIds) },
      select: { id: true, fullName: true, status: true, emailVerifiedAt: true },
    });
    const grants = await this.grants.find({
      where: { appointmentId: In(appointments.map((appointment) => appointment.id)), revokedAt: IsNull() },
    });
    const permissions = grants.length
      ? await this.permissions.find({
          where: {
            id: In([...new Set(grants.map((grant) => grant.permissionId))]),
            scope: PermissionScope.MARKETPLACE,
          },
        })
      : [];
    const permissionKeys = new Map(permissions.map((permission) => [permission.id, permission.key]));
    const userMap = new Map(users.map((user) => [user.id, user]));
    return appointments.map((appointment) => ({
      id: appointment.id,
      assignedAt: appointment.assignedAt,
      reason: appointment.reason,
      user: userMap.get(appointment.userId) ?? null,
      permissionKeys: grants
        .filter((grant) => grant.appointmentId === appointment.id)
        .map((grant) => permissionKeys.get(grant.permissionId))
        .filter((key): key is string => Boolean(key)),
    }));
  }

  @Post()
  @UseGuards(CookieCsrfGuard)
  @RequireMarketplacePermission(MANAGEMENT_PERMISSION)
  async assign(
    @Req() request: AuthenticatedRequest,
    @Body() body: { userId?: unknown; permissionKeys?: unknown; reason?: unknown },
  ) {
    if (
      !body ||
      typeof body.userId !== 'string' ||
      !Array.isArray(body.permissionKeys) ||
      body.permissionKeys.length === 0 ||
      body.permissionKeys.length > 9 ||
      body.permissionKeys.some((key) => typeof key !== 'string') ||
      typeof body.reason !== 'string' ||
      !body.reason.trim()
    ) {
      throw new BadRequestException('A userId, at least one Marketplace permission and an assignment reason are required.');
    }
    const keys = [...new Set(body.permissionKeys as string[])];
    if (keys.length !== body.permissionKeys.length) {
      throw new BadRequestException('Duplicate Marketplace permissions are not allowed.');
    }
    const user = await this.users.findOne({
      where: {
        id: body.userId,
        status: UserStatus.ACTIVE,
        emailVerifiedAt: Not(IsNull()),
        deactivatedAt: IsNull(),
      },
      select: { id: true, status: true, emailVerifiedAt: true, deactivatedAt: true },
    });
    if (!user) throw new NotFoundException('An active, email-verified user account was not found.');
    const existing = await this.appointments.findOne({
      where: { userId: user.id, revokedAt: IsNull() },
    });
    if (existing) throw new ConflictException('This user already has an active Marketplace Administrator appointment.');
    const permissions = await this.permissions.find({
      where: { key: In(keys), scope: PermissionScope.MARKETPLACE },
    });
    if (permissions.length !== keys.length) {
      throw new BadRequestException('One or more permission keys are invalid or not Marketplace-scoped.');
    }

    const saved = await this.appointments.manager.transaction(async (manager) => {
      const appointment = await manager.getRepository(MarketplaceAdministratorAppointment).save(
        manager.getRepository(MarketplaceAdministratorAppointment).create({
          userId: user.id,
          assignedByUserId: request.user.id,
          reason: (body.reason as string).trim(),
          revokedAt: null,
        }),
      );
      await manager.getRepository(MarketplaceAdministratorPermission).insert(
        permissions.map((permission) => ({
          appointmentId: appointment.id,
          permissionId: permission.id,
          grantedByUserId: request.user.id,
        })),
      );
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: request.user.id,
        action: 'marketplace.administrator.appointed',
        entityType: 'marketplace_administrator_appointment',
        entityId: appointment.id,
        outcome: 'success',
        reason: (body.reason as string).trim(),
        requestId: request.headers['x-request-id']?.toString() ?? null,
        sourceIp: request.ip ?? null,
        userAgent: request.headers['user-agent']?.toString() ?? null,
        metadata: { targetUserId: user.id, permissionKeys: keys },
      });
      return appointment;
    });
    return { id: saved.id, userId: saved.userId, assignedAt: saved.assignedAt, permissionKeys: keys };
  }

  @Put(':appointmentId/permissions')
  @UseGuards(CookieCsrfGuard)
  @RequireMarketplacePermission(MANAGEMENT_PERMISSION)
  async replacePermissions(
    @Param('appointmentId') appointmentId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: { permissionKeys?: unknown; reason?: unknown },
  ) {
    if (
      !body ||
      !Array.isArray(body.permissionKeys) ||
      body.permissionKeys.length === 0 ||
      body.permissionKeys.length > 9 ||
      body.permissionKeys.some((key) => typeof key !== 'string') ||
      typeof body.reason !== 'string' ||
      !body.reason.trim()
    ) {
      throw new BadRequestException('At least one Marketplace permission and a reason for the change are required.');
    }
    const keys = [...new Set(body.permissionKeys as string[])];
    if (keys.length !== body.permissionKeys.length) {
      throw new BadRequestException('Duplicate Marketplace permissions are not allowed.');
    }
    const appointment = await this.appointments.findOne({
      where: { id: appointmentId, revokedAt: IsNull() },
    });
    if (!appointment) throw new NotFoundException('Active Marketplace Administrator appointment not found.');
    const permissions = await this.permissions.find({
      where: { key: In(keys), scope: PermissionScope.MARKETPLACE },
    });
    if (permissions.length !== keys.length) {
      throw new BadRequestException('One or more permission keys are invalid or not Marketplace-scoped.');
    }
    const previousGrants = await this.grants.find({
      where: { appointmentId, revokedAt: IsNull() },
    });
    const previousPermissionIds = previousGrants.map((grant) => grant.permissionId);
    const previousPermissions = previousPermissionIds.length
      ? await this.permissions.find({ where: { id: In(previousPermissionIds), scope: PermissionScope.MARKETPLACE } })
      : [];
    const previousPermissionKeys = previousPermissions.map((permission) => permission.key);

    await this.grants.manager.transaction(async (manager) => {
      await manager.getRepository(MarketplaceAdministratorPermission).update(
        { appointmentId, revokedAt: IsNull() },
        {
          revokedAt: new Date(),
          revokedByUserId: request.user.id,
          revocationReason: (body.reason as string).trim(),
        },
      );
      await manager.getRepository(MarketplaceAdministratorPermission).insert(
        permissions.map((permission) => ({
          appointmentId,
          permissionId: permission.id,
          grantedByUserId: request.user.id,
          revokedAt: null,
          revokedByUserId: null,
          revocationReason: null,
        })),
      );
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: request.user.id,
        action: 'marketplace.administrator.permissions.replaced',
        entityType: 'marketplace_administrator_appointment',
        entityId: appointmentId,
        outcome: 'success',
        reason: (body.reason as string).trim(),
        requestId: request.headers['x-request-id']?.toString() ?? null,
        sourceIp: request.ip ?? null,
        userAgent: request.headers['user-agent']?.toString() ?? null,
        metadata: { targetUserId: appointment.userId, previousPermissionKeys, permissionKeys: keys },
      });
    });
    return { id: appointmentId, permissionKeys: keys };
  }

  @Delete(':appointmentId')
  @UseGuards(CookieCsrfGuard)
  @RequireMarketplacePermission(MANAGEMENT_PERMISSION)
  async revoke(
    @Param('appointmentId') appointmentId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: { reason?: unknown },
  ) {
    if (typeof body?.reason !== 'string' || !body.reason.trim()) {
      throw new BadRequestException('A revocation reason is required.');
    }
    const appointment = await this.appointments.findOne({
      where: { id: appointmentId, revokedAt: IsNull() },
    });
    if (!appointment) throw new NotFoundException('Active Marketplace Administrator appointment not found.');
    await this.appointments.manager.transaction(async (manager) => {
      await manager.getRepository(MarketplaceAdministratorAppointment).update(
        { id: appointmentId, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: request.user.id,
        action: 'marketplace.administrator.revoked',
        entityType: 'marketplace_administrator_appointment',
        entityId: appointmentId,
        outcome: 'success',
        reason: (body.reason as string).trim(),
        requestId: request.headers['x-request-id']?.toString() ?? null,
        sourceIp: request.ip ?? null,
        userAgent: request.headers['user-agent']?.toString() ?? null,
        metadata: { targetUserId: appointment.userId },
      });
    });
    return { id: appointmentId, revoked: true };
  }
}

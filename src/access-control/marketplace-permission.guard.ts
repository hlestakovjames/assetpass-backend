import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import {
  PlatformRole,
  PlatformRoleName,
} from '../platform-governance/entities/platform-role.entity';
import { Permission, PermissionScope } from './entities/permission.entity';
import { MarketplaceAdministratorAppointment } from './entities/marketplace-administrator-appointment.entity';
import { MarketplaceAdministratorPermission } from './entities/marketplace-administrator-permission.entity';
import { MARKETPLACE_PERMISSION_KEY } from './marketplace-permission.decorator';

@Injectable()
export class MarketplacePermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(PlatformRole)
    private readonly platformRoles: Repository<PlatformRole>,
    @InjectRepository(Permission)
    private readonly permissions: Repository<Permission>,
    @InjectRepository(MarketplaceAdministratorAppointment)
    private readonly marketplaceAppointments: Repository<MarketplaceAdministratorAppointment>,
    @InjectRepository(MarketplaceAdministratorPermission)
    private readonly marketplaceGrants: Repository<MarketplaceAdministratorPermission>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const permissionKey = this.reflector.getAllAndOverride<string>(
      MARKETPLACE_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!permissionKey) return true;

    const request = context.switchToHttp().getRequest<{ user?: { id?: string } }>();
    const userId = request.user?.id;
    if (!userId) {
      throw new ForbiddenException('Marketplace administration access is required.');
    }

    const permission = await this.permissions.findOne({
      where: { key: permissionKey, scope: PermissionScope.MARKETPLACE },
    });
    if (!permission) {
      throw new ForbiddenException('Marketplace permission is not registered.');
    }

    const globalAdministrator = await this.platformRoles.findOne({
      where: {
        userId,
        role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
        revokedAt: IsNull(),
      },
    });
    if (globalAdministrator) return true;

    const appointment = await this.marketplaceAppointments.findOne({
      where: { userId, revokedAt: IsNull() },
    });
    if (!appointment) {
      throw new ForbiddenException('An active Marketplace Administrator appointment is required.');
    }

    const grant = await this.marketplaceGrants.findOne({
      where: { appointmentId: appointment.id, permissionId: permission.id, revokedAt: IsNull() },
    });
    if (!grant) {
      throw new ForbiddenException('The Marketplace Administrator appointment does not include this permission.');
    }
    return true;
  }
}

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
import { MARKETPLACE_PERMISSION_KEY } from './marketplace-permission.decorator';

@Injectable()
export class MarketplacePermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(PlatformRole)
    private readonly platformRoles: Repository<PlatformRole>,
    @InjectRepository(Permission)
    private readonly permissions: Repository<Permission>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const permissionKey = this.reflector.getAllAndOverride<string>(
      MARKETPLACE_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!permissionKey) return true;

    const request = context
      .switchToHttp()
      .getRequest<{ user?: { id?: string } }>();
    const userId = request.user?.id;

    if (!userId) {
      throw new ForbiddenException('Marketplace administration access is required.');
    }

    // Part 3 deliberately grants the Marketplace control plane only to the
    // protected Global Administrator appointment. Part 4 introduces a
    // separate Marketplace Administrator appointment with a narrower ceiling.
    const globalAdministrator = await this.platformRoles.findOne({
      where: {
        userId,
        role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
        revokedAt: IsNull(),
      },
    });

    if (!globalAdministrator) {
      throw new ForbiddenException(
        'Only the Global Administrator can perform this Marketplace administration action.',
      );
    }

    const permission = await this.permissions.findOne({
      where: { key: permissionKey, scope: PermissionScope.MARKETPLACE },
    });

    if (!permission) {
      throw new ForbiddenException('Marketplace permission is not registered.');
    }

    return true;
  }
}

import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import {
  PlatformRole,
  PlatformRoleName,
} from '../platform-governance/entities/platform-role.entity';
import { Permission, PermissionScope } from './entities/permission.entity';
import { PlatformRolePermission } from './entities/platform-role-permission.entity';
import {
  PLATFORM_GLOBAL_ADMIN_ONLY_KEY,
  PLATFORM_PERMISSION_KEY,
} from './platform-permission.decorator';

@Injectable()
export class PlatformPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(PlatformRole)
    private readonly platformRoles: Repository<PlatformRole>,
    @InjectRepository(PlatformRolePermission)
    private readonly grants: Repository<PlatformRolePermission>,
    @InjectRepository(Permission)
    private readonly permissions: Repository<Permission>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const globalAdministratorOnly =
      this.reflector.getAllAndOverride<boolean>(
        PLATFORM_GLOBAL_ADMIN_ONLY_KEY,
        [context.getHandler(), context.getClass()],
      );
    const key = this.reflector.getAllAndOverride<string>(
      PLATFORM_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!globalAdministratorOnly && !key) return true;

    const request = context
      .switchToHttp()
      .getRequest<{ user?: { id?: string } }>();
    const userId = request.user?.id;

    if (!userId) {
      throw new ForbiddenException('Platform access is required.');
    }

    const roles = await this.platformRoles.find({
      where: { userId, revokedAt: IsNull() },
    });

    const globalAdministrator = roles.some(
      (role) => role.role === PlatformRoleName.GLOBAL_ADMINISTRATOR,
    );

    // Global Administrator retains all registered platform operational
    // permissions, but private-record access remains separately purpose-bound.
    if (globalAdministrator) return true;

    if (globalAdministratorOnly) {
      throw new ForbiddenException(
        'Only the Global Administrator can perform this action.',
      );
    }

    if (!key || roles.length === 0) {
      throw new ForbiddenException('Platform access is required.');
    }

    const permission = await this.permissions.findOne({
      where: { key, scope: PermissionScope.PLATFORM },
    });
    if (!permission) {
      throw new ForbiddenException('Platform permission is not registered.');
    }

    const grant = await this.grants.findOne({
      where: {
        platformRoleId: In(roles.map((role) => role.id)),
        permissionId: permission.id,
      },
    });

    if (!grant) {
      throw new ForbiddenException(
        'You do not have permission to perform this platform action.',
      );
    }

    return true;
  }
}

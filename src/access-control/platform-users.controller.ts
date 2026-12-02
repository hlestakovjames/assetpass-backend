import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { In, IsNull, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { User } from '../identity/entities/user.entity';
import { PlatformRole } from '../platform-governance/entities/platform-role.entity';
import { PlatformPermissionGuard } from './platform-permission.guard';
import { RequirePlatformPermission } from './platform-permission.decorator';
import { PlatformSensitiveAccessService, PLATFORM_USER_DIRECTORY_RESOURCE_ID } from './platform-sensitive-access.service';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };

@Controller('platform/users')
@UseGuards(JwtAuthGuard, PlatformPermissionGuard)
export class PlatformUsersController {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(PlatformRole) private readonly platformRoles: Repository<PlatformRole>,
    private readonly sensitiveAccess: PlatformSensitiveAccessService,
  ) {}

  @Get()
  @RequirePlatformPermission('platform.users.read')
  async list(@Req() request: AuthenticatedRequest) {
    await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'platform_user_directory', PLATFORM_USER_DIRECTORY_RESOURCE_ID, null,
    );
    const users = await this.users.find({
      select: {
        id: true,
        fullName: true,
        email: true,
        status: true,
        approvalStatus: true,
        approvalReviewedAt: true,
        approvalNote: true,
        emailVerifiedAt: true,
        emailVerificationRequired: true,
        lastLoginAt: true,
        createdAt: true,
        deactivatedAt: true,
      },
      order: { createdAt: 'DESC' },
      take: 200,
    });
    if (!users.length) return [];
    const roles = await this.platformRoles.find({ where: { userId: In(users.map((user) => user.id)) } });
    const roleMap = new Map<string, string[]>();
    for (const role of roles) {
      if (role.revokedAt) continue;
      roleMap.set(role.userId, [...(roleMap.get(role.userId) ?? []), role.role]);
    }
    return users.map((user) => ({ ...user, platformRoles: roleMap.get(user.id) ?? [] }));
  }

}

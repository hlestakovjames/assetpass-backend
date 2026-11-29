import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../auth/guards/cookie-csrf.guard';
import { PlatformPermissionGuard } from './platform-permission.guard';
import { RequireAnyPlatformPermission, RequirePlatformPermission } from './platform-permission.decorator';
import { PlatformSensitiveAccessService } from './platform-sensitive-access.service';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };

@Controller('platform/sensitive-access')
@UseGuards(JwtAuthGuard, PlatformPermissionGuard)
export class PlatformSensitiveAccessController {
  constructor(private readonly service: PlatformSensitiveAccessService) {}

  @Post('requests')
  @UseGuards(CookieCsrfGuard)
  @RequirePlatformPermission('platform.sensitive_access.request')
  requestAccess(
    @Req() request: AuthenticatedRequest,
    @Body() body: {
      resourceType?: unknown;
      resourceId?: unknown;
      organizationId?: unknown;
      purpose?: unknown;
      caseReference?: unknown;
      reason?: unknown;
      durationMinutes?: unknown;
    },
  ) {
    return this.service.requestAccess(request.user.id, body);
  }

  @Get('requests/mine')
  @RequirePlatformPermission('platform.sensitive_access.request')
  listMyRequests(@Req() request: AuthenticatedRequest) {
    return this.service.listMyRequests(request.user.id);
  }

  @Get('requests')
  @RequireAnyPlatformPermission('platform.sensitive_access.audit', 'platform.sensitive_access.approve')
  listRequests() {
    return this.service.listRequests();
  }

  @Post('requests/:grantId/approve')
  @UseGuards(CookieCsrfGuard)
  @RequirePlatformPermission('platform.sensitive_access.approve')
  approve(
    @Req() request: AuthenticatedRequest,
    @Param('grantId') grantId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.approve(request.user.id, grantId, body?.reason ?? '');
  }

  @Post('requests/:grantId/deny')
  @UseGuards(CookieCsrfGuard)
  @RequirePlatformPermission('platform.sensitive_access.approve')
  deny(
    @Req() request: AuthenticatedRequest,
    @Param('grantId') grantId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.deny(request.user.id, grantId, body?.reason ?? '');
  }

  @Post('requests/:grantId/revoke')
  @UseGuards(CookieCsrfGuard)
  @RequireAnyPlatformPermission('platform.sensitive_access.request', 'platform.sensitive_access.approve')
  revoke(
    @Req() request: AuthenticatedRequest,
    @Param('grantId') grantId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.revoke(request.user.id, grantId, body?.reason ?? '');
  }
}

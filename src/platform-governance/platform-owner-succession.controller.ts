import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { CookieCsrfGuard } from '../auth/guards/cookie-csrf.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PlatformOwnerSuccessionService } from './platform-owner-succession.service';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };

@Controller('platform/governance/succession')
@UseGuards(JwtAuthGuard)
export class PlatformOwnerSuccessionController {
  constructor(private readonly succession: PlatformOwnerSuccessionService) {}

  /** Successor invitations are visible inside AssetPass to the named account. */
  @Get('invitations')
  getMyInvitations(@Req() request: AuthenticatedRequest) {
    return this.succession.getMyPendingInvitations(request.user.id);
  }

  /** Only the current Global Administrator can authorize a routine transfer. */
  @Post('routine')
  @UseGuards(CookieCsrfGuard)
  initiateRoutine(
    @Req() request: AuthenticatedRequest,
    @Body() body: { proposedSuccessorUserId?: unknown; reason?: unknown },
  ) {
    return this.succession.initiateRoutineSuccession(
      request.user.id,
      typeof body?.proposedSuccessorUserId === 'string' ? body.proposedSuccessorUserId : '',
      typeof body?.reason === 'string' ? body.reason : '',
    );
  }

  /** The named successor's acceptance is required to complete the transfer. */
  @Post(':successionId/accept')
  @UseGuards(CookieCsrfGuard)
  acceptRoutine(
    @Req() request: AuthenticatedRequest,
    @Param('successionId') successionId: string,
  ) {
    return this.succession.acceptRoutineSuccession(request.user.id, successionId);
  }
}

import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../auth/guards/cookie-csrf.guard';
import { IndividualWorkspaceActiveGuard } from '../workspaces/guards/individual-workspace-active.guard';
import { RequirePlatformPermission } from '../access-control/platform-permission.decorator';
import { PlatformPermissionGuard } from '../access-control/platform-permission.guard';
import { AssetsService, type CreateAssetRegistrationInput, type ReviewAssetRegistrationInput } from './assets.service';
import { AssetSaleDelegationsService } from './asset-sale-delegations.service';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };

@Controller('assets')
@UseGuards(JwtAuthGuard)
export class AssetsController {
  constructor(private readonly service: AssetsService, private readonly saleDelegations: AssetSaleDelegationsService) {}

  @Get('marketplace/seller-assets')
  sellerAssets(@Req() request: AuthenticatedRequest, @Query('organizationId') organizationId?: string) {
    return this.saleDelegations.listSellerAssets(request.user.id, organizationId);
  }

  @Get('marketplace/seller-authority/:assetId')
  sellerAuthority(@Req() request: AuthenticatedRequest, @Param('assetId') assetId: string, @Query('organizationId') organizationId?: string) {
    return this.saleDelegations.evaluateSellerAuthority(request.user.id, assetId, organizationId, request.id);
  }

  @Post('registrations/individual')
  @UseGuards(CookieCsrfGuard, IndividualWorkspaceActiveGuard)
  createIndividual(@Req() request: AuthenticatedRequest, @Body() body: CreateAssetRegistrationInput) {
    return this.service.createIndividualRegistration(request.user.id, body);
  }

  @Get('registrations/mine')
  @UseGuards(IndividualWorkspaceActiveGuard)
  listMine(@Req() request: AuthenticatedRequest) {
    return this.service.listMine(request.user.id);
  }

  @Get('registrations/platform-review')
  @UseGuards(PlatformPermissionGuard)
  @RequirePlatformPermission('platform.assets.review')
  listPlatformReview() {
    return this.service.listIndividualRegistrations();
  }

  @Post('registrations/:applicationId/platform-review')
  @UseGuards(CookieCsrfGuard, PlatformPermissionGuard)
  @RequirePlatformPermission('platform.assets.review')
  reviewIndividual(
    @Req() request: AuthenticatedRequest,
    @Param('applicationId') applicationId: string,
    @Body() body: ReviewAssetRegistrationInput,
  ) {
    return this.service.reviewIndividualRegistration(request.user.id, applicationId, body);
  }
}
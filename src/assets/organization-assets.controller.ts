import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../auth/guards/cookie-csrf.guard';
import { AssetsService, type CreateAssetRegistrationInput, type ReviewAssetRegistrationInput, type UpdateOrganizationAssetInput } from './assets.service';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };

@Controller('organizations/:organizationId/assets')
@UseGuards(JwtAuthGuard)
export class OrganizationAssetsController {
  constructor(private readonly service: AssetsService) {}

  @Get()
  listAssets(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.service.listOrganizationAssets(request.user.id, organizationId);
  }

  @Post('registrations')
  @UseGuards(CookieCsrfGuard)
  create(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: CreateAssetRegistrationInput,
  ) {
    return this.service.createOrganizationRegistration(request.user.id, organizationId, body);
  }

  @Get('registrations')
  list(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.service.listOrganizationRegistrations(request.user.id, organizationId);
  }

  @Patch(':assetId')
  @UseGuards(CookieCsrfGuard)
  updateAsset(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('assetId') assetId: string,
    @Body() body: UpdateOrganizationAssetInput,
  ) {
    return this.service.updateOrganizationAsset(request.user.id, organizationId, assetId, body);
  }

  @Get(':assetId')
  getAsset(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('assetId') assetId: string,
  ) {
    return this.service.getOrganizationAsset(request.user.id, organizationId, assetId);
  }

  @Post('registrations/:applicationId/review')
  @UseGuards(CookieCsrfGuard)
  review(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('applicationId') applicationId: string,
    @Body() body: ReviewAssetRegistrationInput,
  ) {
    return this.service.reviewOrganizationRegistration(request.user.id, organizationId, applicationId, body);
  }
}
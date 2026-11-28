import { Body, Controller, Get, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePlatformPermission } from '../access-control/platform-permission.decorator';
import { PlatformPermissionGuard } from '../access-control/platform-permission.guard';
import { OrganizationStatus } from './entities/organization.entity';
import { OrganizationsService } from './organizations.service';
import { OrganizationOnboardingService } from './organization-onboarding.service';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };

@Controller('platform/organizations')
@UseGuards(JwtAuthGuard, PlatformPermissionGuard)
export class PlatformOrganizationsController {
  constructor(
    private readonly service: OrganizationsService,
    private readonly onboarding: OrganizationOnboardingService,
  ) {}
  @Get() @RequirePlatformPermission('platform.organizations.read')
  list(@Query('status') status?: OrganizationStatus) { return this.service.list(status); }
  @Patch(':id/status') @RequirePlatformPermission('platform.organizations.review')
  async review(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Body() body: { status: OrganizationStatus; note?: string }) {
    if (body.status === OrganizationStatus.ACTIVE) {
      await this.onboarding.assertRequiredEvidenceAccepted(id);
    }
    return this.service.review(id, request.user.id, body.status, body.note).then(async (organization) => {
      if (organization.status === OrganizationStatus.ACTIVE) {
        const claimInvitation = await this.onboarding.issueClaimInvitation(id, request.user.id);
        return { ...organization, claimInvitation };
      }
      return organization;
    });
  }

  @Get(':organizationId/evidence')
  @RequirePlatformPermission('platform.organizations.review')
  listEvidence(@Param('organizationId') organizationId: string) {
    return this.onboarding.listOrganizationEvidence(organizationId);
  }
  @Get(':organizationId/evidence/:evidenceId/download-url')
  @RequirePlatformPermission('platform.organizations.review')
  downloadEvidence(
    @Param('organizationId') organizationId: string,
    @Param('evidenceId') evidenceId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.onboarding.createEvidenceDownloadUrl(organizationId, evidenceId, request.user.id);
  }

  @Patch(':organizationId/evidence/:evidenceId/review')
  @RequirePlatformPermission('platform.organizations.review')
  reviewEvidence(
    @Param('organizationId') organizationId: string,
    @Param('evidenceId') evidenceId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: { decision: 'accepted' | 'rejected'; note?: string },
  ) {
    return this.onboarding.reviewEvidence(organizationId, evidenceId, request.user.id, body.decision, body.note);
  }
}

import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../auth/guards/cookie-csrf.guard';
import { PlatformSensitiveAccessService, PLATFORM_ORGANIZATION_DIRECTORY_RESOURCE_ID } from '../access-control/platform-sensitive-access.service';
import { RequireGlobalAdministrator, RequirePlatformPermission } from '../access-control/platform-permission.decorator';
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
    private readonly sensitiveAccess: PlatformSensitiveAccessService,
  ) {}
  @Get() @RequirePlatformPermission('platform.organizations.read')
  async list(@Req() request: AuthenticatedRequest, @Query('status') status?: OrganizationStatus) {
    await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'platform_organization_directory', PLATFORM_ORGANIZATION_DIRECTORY_RESOURCE_ID, null,
    );
    return this.service.list(status);
  }
  @Patch(':id/status') @RequirePlatformPermission('platform.organizations.review')
  @UseGuards(CookieCsrfGuard)
  async review(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Body() body: { status: OrganizationStatus; note?: string }) {
    await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'platform_organization_directory', PLATFORM_ORGANIZATION_DIRECTORY_RESOURCE_ID, null,
    );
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


  @Post(':id/reconsider-approval')
  @RequireGlobalAdministrator()
  @UseGuards(CookieCsrfGuard)
  async reconsiderRejectedAndApprove(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: { reason: string },
  ) {
    await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'platform_organization_directory', PLATFORM_ORGANIZATION_DIRECTORY_RESOURCE_ID, null,
    );
    await this.onboarding.assertRequiredEvidenceAccepted(id);
    const organization = await this.service.reconsiderRejectedAndApprove(id, request.user.id, body.reason);
    const claimInvitation = await this.onboarding.issueClaimInvitation(id, request.user.id);
    return { ...organization, claimInvitation };
  }

  @Get(':organizationId/evidence')
  @RequirePlatformPermission('platform.organizations.review')
  async listEvidence(
    @Param('organizationId') organizationId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    await this.sensitiveAccess.assertActiveGrant(request.user.id, 'organization_evidence', organizationId, organizationId);
    return this.onboarding.listOrganizationEvidence(organizationId);
  }
  @Post(':organizationId/evidence/:evidenceId/rescan')
  @UseGuards(CookieCsrfGuard)
  @RequirePlatformPermission('platform.organizations.review')
  async rescanEvidence(
    @Param('organizationId') organizationId: string,
    @Param('evidenceId') evidenceId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    await this.sensitiveAccess.assertActiveGrant(request.user.id, 'organization_evidence', organizationId, organizationId);
    return this.onboarding.rescanEvidence(organizationId, evidenceId, request.user.id);
  }

  @Get(':organizationId/evidence/:evidenceId/download-url')
  @RequirePlatformPermission('platform.organizations.review')
  async downloadEvidence(
    @Param('organizationId') organizationId: string,
    @Param('evidenceId') evidenceId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const grant = await this.sensitiveAccess.assertActiveGrant(
      request.user.id, 'organization_evidence', organizationId, organizationId,
    );
    // A Global Administrator is returned null by the access service because
    // their standing approval authority does not need a second-person grant.
    // Non-Global-Administrator reviewers remain bounded by their grant expiry.
    const remainingSeconds = grant?.expiresAt
      ? Math.floor((new Date(grant.expiresAt).getTime() - Date.now()) / 1000)
      : 300;
    if (remainingSeconds < 1) {
      throw new ForbiddenException('The sensitive evidence access grant has expired.');
    }
    return this.onboarding.createEvidenceDownloadUrl(
      organizationId, evidenceId, request.user.id, Math.min(300, remainingSeconds),
    );
  }

  @Patch(':organizationId/evidence/:evidenceId/review')
  @UseGuards(CookieCsrfGuard)
  @RequirePlatformPermission('platform.organizations.review')
  reviewEvidence(
    @Param('organizationId') organizationId: string,
    @Param('evidenceId') evidenceId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: { decision: 'accepted' | 'rejected'; note?: string },
  ) {
    return this.sensitiveAccess.assertActiveGrant(request.user.id, 'organization_evidence', organizationId, organizationId)
      .then(() => this.onboarding.reviewEvidence(organizationId, evidenceId, request.user.id, body.decision, body.note));
  }
}

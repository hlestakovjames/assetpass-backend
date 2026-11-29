import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../auth/guards/cookie-csrf.guard';
import { resolveApplicationRegistrationSource } from '../auth/utils/application-registration-source';
import { ApplicationEntitlementsService } from '../auth/application-entitlements.service';
import { OrganizationsService, type InviteOrganizationMemberInput, type RegisterOrganizationInput } from './organizations.service';
import { OrganizationMembershipStatus } from './entities/organization-membership.entity';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };

@Controller('organizations')
@UseGuards(JwtAuthGuard)
export class OrganizationsController {
  constructor(
    private readonly service: OrganizationsService,
    private readonly applicationEntitlements: ApplicationEntitlementsService,
    private readonly config: ConfigService,
  ) {}

  @Post()
  @UseGuards(CookieCsrfGuard)
  register(@Req() request: AuthenticatedRequest, @Body() body: RegisterOrganizationInput) {
    return this.service.register(request.user.id, body);
  }

  @Get('mine')
  findMine(@Req() request: AuthenticatedRequest) {
    return this.service.findMine(request.user.id);
  }

  @Get(':organizationId')
  getWorkspace(@Req() request: AuthenticatedRequest, @Param('organizationId') organizationId: string) {
    return this.service.getWorkspace(request.user.id, organizationId);
  }

  @Get(':organizationId/profile')
  getOrganizationProfile(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.service.getOrganizationProfile(request.user.id, organizationId);
  }

  @Patch(':organizationId/profile')
  @UseGuards(CookieCsrfGuard)
  updateOrganizationProfile(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: {
      displayName?: unknown; category?: unknown; contactEmail?: unknown;
      contactPhone?: unknown; website?: unknown; description?: unknown;
      countryCode?: unknown; countryName?: unknown; county?: unknown; city?: unknown;
      physicalAddress?: unknown; postalAddress?: unknown; postalCode?: unknown;
    },
  ) {
    return this.service.updateOrganizationProfile(request.user.id, organizationId, body);
  }

  @Get(':organizationId/roles')
  listRoles(@Req() request: AuthenticatedRequest, @Param('organizationId') organizationId: string) {
    return this.service.listRoles(request.user.id, organizationId);
  }

  @Get(':organizationId/permissions')
  listOrganizationPermissions(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.service.listOrganizationPermissions(request.user.id, organizationId);
  }

  @Post(':organizationId/roles')
  @UseGuards(CookieCsrfGuard)
  createCustomRole(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: { key?: unknown; name?: unknown; description?: unknown; reason?: unknown },
  ) {
    return this.service.createCustomRole(request.user.id, organizationId, body);
  }

  @Put(':organizationId/roles/:roleId/permissions')
  @UseGuards(CookieCsrfGuard)
  replaceCustomRolePermissions(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('roleId') roleId: string,
    @Body() body: { permissionKeys?: unknown; reason?: string },
  ) {
    return this.service.replaceCustomRolePermissions(
      request.user.id, organizationId, roleId, body?.permissionKeys, body?.reason ?? '',
    );
  }

  @Delete(':organizationId/roles/:roleId')
  @UseGuards(CookieCsrfGuard)
  deactivateCustomRole(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('roleId') roleId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.deactivateCustomRole(
      request.user.id, organizationId, roleId, body?.reason ?? '',
    );
  }

  @Get(':organizationId/members')
  listMembers(@Req() request: AuthenticatedRequest, @Param('organizationId') organizationId: string) {
    return this.service.listMembers(request.user.id, organizationId);
  }

  @Get(':organizationId/members/:membershipId/history')
  getMembershipHistory(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('membershipId') membershipId: string,
  ) {
    return this.service.getMembershipHistory(request.user.id, organizationId, membershipId);
  }

  @Post(':organizationId/invitations')
  @UseGuards(CookieCsrfGuard)
  inviteMember(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: InviteOrganizationMemberInput,
  ) {
    return this.service.inviteMember(request.user.id, organizationId, body);
  }

  @Post(':organizationId/members/:membershipId/accept')
  @UseGuards(CookieCsrfGuard)
  acceptInvitation(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('membershipId') membershipId: string,
  ) {
    return this.service.acceptInvitation(request.user.id, organizationId, membershipId);
  }

  @Patch(':organizationId/members/:membershipId/status')
  @UseGuards(CookieCsrfGuard)
  changeMemberStatus(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('membershipId') membershipId: string,
    @Body() body: { status: OrganizationMembershipStatus; reason?: string },
  ) {
    return this.service.changeMemberStatus(request.user.id, organizationId, membershipId, body?.status, body?.reason ?? '');
  }


  @Get(':organizationId/departments')
  listDepartments(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.service.listDepartments(request.user.id, organizationId);
  }

  @Post(':organizationId/departments')
  @UseGuards(CookieCsrfGuard)
  createDepartment(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: { code?: unknown; name?: unknown; description?: unknown; parentDepartmentId?: unknown },
  ) {
    return this.service.createDepartment(request.user.id, organizationId, body);
  }

  @Get(':organizationId/departments/:departmentId/members')
  listDepartmentMembers(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.service.listDepartmentMembers(request.user.id, organizationId, departmentId);
  }

  @Post(':organizationId/departments/:departmentId/members/:membershipId')
  @UseGuards(CookieCsrfGuard)
  assignMemberToDepartment(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('departmentId') departmentId: string,
    @Param('membershipId') membershipId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.assignMemberToDepartment(
      request.user.id, organizationId, departmentId, membershipId, body?.reason ?? '',
    );
  }

  @Delete(':organizationId/departments/:departmentId/members/:membershipId')
  @UseGuards(CookieCsrfGuard)
  revokeMemberFromDepartment(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('departmentId') departmentId: string,
    @Param('membershipId') membershipId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.revokeMemberFromDepartment(
      request.user.id, organizationId, departmentId, membershipId, body?.reason ?? '',
    );
  }

  @Get(':organizationId/governance/succession/mine')
  getMyFoundingOwnerSuccession(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.service.getMyFoundingOwnerSuccession(request.user.id, organizationId);
  }

  @Get(':organizationId/governance/succession')
  getFoundingOwnerSuccession(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.service.getFoundingOwnerSuccession(request.user.id, organizationId);
  }

  @Post(':organizationId/governance/succession')
  @UseGuards(CookieCsrfGuard)
  initiateFoundingOwnerSuccession(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: { successorUserId?: string; reason?: string },
  ) {
    return this.service.initiateFoundingOwnerSuccession(
      request.user.id, organizationId, body?.successorUserId ?? '', body?.reason ?? '',
    );
  }

  @Post(':organizationId/governance/succession/:successionId/approve')
  @UseGuards(CookieCsrfGuard)
  approveFoundingOwnerSuccession(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('successionId') successionId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.approveFoundingOwnerSuccession(
      request.user.id, organizationId, successionId, body?.reason ?? '',
    );
  }

  @Post(':organizationId/governance/succession/:successionId/reject')
  @UseGuards(CookieCsrfGuard)
  rejectFoundingOwnerSuccession(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('successionId') successionId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.rejectFoundingOwnerSuccession(
      request.user.id, organizationId, successionId, body?.reason ?? '',
    );
  }

  @Post(':organizationId/governance/succession/:successionId/accept')
  @UseGuards(CookieCsrfGuard)
  acceptFoundingOwnerSuccession(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('successionId') successionId: string,
  ) {
    return this.service.acceptFoundingOwnerSuccession(request.user.id, organizationId, successionId);
  }

  @Post(':organizationId/governance/succession/:successionId/cancel')
  @UseGuards(CookieCsrfGuard)
  cancelFoundingOwnerSuccession(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('successionId') successionId: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.cancelFoundingOwnerSuccession(
      request.user.id, organizationId, successionId, body?.reason ?? '',
    );
  }

  @Get(':organizationId/marketplace/participation')
  getMarketplaceParticipation(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.applicationEntitlements.getOrganizationMarketplaceParticipation(
      request.user.id,
      organizationId,
    );
  }

  @Get(':organizationId/application-entitlements')
  getApplicationEntitlements(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
  ) {
    return this.applicationEntitlements.getOrganizationEntitlements(
      request.user.id,
      organizationId,
    );
  }

  @Post(':organizationId/application-entitlements/marketplace/opt-in')
  @UseGuards(CookieCsrfGuard)
  optInMarketplace(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: { acknowledgementAccepted?: unknown; consentVersion?: unknown },
  ) {
    const sourceApplication = this.resolveConsentSource(request.headers.origin);
    return this.applicationEntitlements.optInOrganizationMarketplace(
      request.user.id,
      organizationId,
      body?.acknowledgementAccepted,
      body?.consentVersion,
      sourceApplication,
    );
  }

  @Post(':organizationId/application-entitlements/marketplace/revoke')
  @UseGuards(CookieCsrfGuard)
  revokeMarketplace(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: { reason?: unknown },
  ) {
    const sourceApplication = this.resolveConsentSource(request.headers.origin);
    return this.applicationEntitlements.revokeOrganizationMarketplace(
      request.user.id,
      organizationId,
      body?.reason,
      sourceApplication,
    );
  }

  @Post(':organizationId/marketplace/representatives')
  @UseGuards(CookieCsrfGuard)
  grantMarketplaceRepresentative(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Body() body: {
      userId?: unknown;
      authorityBasis?: unknown;
      authorityReference?: unknown;
      effectiveAt?: unknown;
      expiresAt?: unknown;
    },
  ) {
    return this.applicationEntitlements.grantOrganizationRepresentative(
      request.user.id,
      organizationId,
      body,
    );
  }

  @Post(':organizationId/marketplace/representatives/:grantId/revoke')
  @UseGuards(CookieCsrfGuard)
  revokeMarketplaceRepresentative(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('grantId') grantId: string,
    @Body() body: { reason?: unknown },
  ) {
    return this.applicationEntitlements.revokeOrganizationRepresentative(
      request.user.id,
      organizationId,
      grantId,
      body?.reason,
    );
  }

  private resolveConsentSource(origin: string | undefined): 'assetpass_app' | 'marketplace' {
    const appOrigin = this.config.getOrThrow<string>('APP_ORIGIN');
    const trustedOrigins = (this.config.get<string>('TRUSTED_ORIGINS') ?? appOrigin)
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    return resolveApplicationRegistrationSource(
      origin,
      appOrigin,
      this.config.get<string>('MARKETPLACE_ORIGIN'),
      trustedOrigins,
    );
  }

  @Put(':organizationId/members/:membershipId/role')
  @UseGuards(CookieCsrfGuard)
  changeMemberRole(
    @Req() request: AuthenticatedRequest,
    @Param('organizationId') organizationId: string,
    @Param('membershipId') membershipId: string,
    @Body() body: { roleKey: string; reason?: string },
  ) {
    return this.service.changeMemberRole(request.user.id, organizationId, membershipId, body?.roleKey, body?.reason ?? '');
  }
}

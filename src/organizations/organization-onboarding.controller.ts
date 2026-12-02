import { Body, Controller, ForbiddenException, Get, Header, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { AuthenticatedIdentity } from '../auth/auth.service';
import { BrowserOriginGuard } from '../auth/guards/browser-origin.guard';
import { resolveApplicationRegistrationSource } from '../auth/utils/application-registration-source';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrganizationOnboardingSessionGuard } from './guards/organization-onboarding-session.guard';
import { OrganizationOnboardingService } from './organization-onboarding.service';
import type { CreateOrganizationEvidenceUploadInput, OrganizationFirstApplicationInput } from './organization-onboarding.service';

type AuthenticatedRequest = Request & { user: AuthenticatedIdentity };
type OnboardingSessionRequest = Request & { organizationOnboarding: { sessionId: string; applicationId: string; scopes: string[] } };

@Controller('organizations/onboarding')
export class OrganizationOnboardingController {
  constructor(
    private readonly service: OrganizationOnboardingService,
    private readonly config: ConfigService,
  ) {}

  @Post('applications')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(BrowserOriginGuard)
  submit(@Body() body: OrganizationFirstApplicationInput, @Req() request: Request) {
    const appOrigin = this.config.getOrThrow<string>('APP_ORIGIN');
    const trustedOrigins = (this.config.get<string>('TRUSTED_ORIGINS') ?? appOrigin)
      .split(',').map((origin) => origin.trim()).filter(Boolean);
    const sourceApplication = resolveApplicationRegistrationSource(
      request.headers.origin,
      appOrigin,
      this.config.get<string>('MARKETPLACE_ORIGIN'),
      trustedOrigins,
    );
    return this.service.submit(body, sourceApplication, request.headers.origin ?? null);
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(BrowserOriginGuard)
  resend(@Body() body: { representativeEmail: string }, @Req() request: Request) {
    return this.service.resendVerification(body?.representativeEmail, request.headers.origin ?? null);
  }

  @Post('verify-email')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BrowserOriginGuard)
  verify(@Body() body: { token: string }) {
    return this.service.verify(body?.token);
  }

  @Post('claim')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, BrowserOriginGuard)
  claim(@Req() request: AuthenticatedRequest, @Body() body: { claimToken: string }) {
    return this.service.claimWithToken(request.user.id, body?.claimToken);
  }

  @Get('session')
  @Header('Cache-Control', 'no-store')
  @UseGuards(OrganizationOnboardingSessionGuard)
  session(@Req() request: OnboardingSessionRequest) {
    return this.service.getOnboardingSession(request.organizationOnboarding.applicationId);
  }

  @Post('session/evidence/upload-url')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(BrowserOriginGuard, OrganizationOnboardingSessionGuard)
  createEvidenceUpload(
    @Req() request: OnboardingSessionRequest,
    @Body() body: CreateOrganizationEvidenceUploadInput,
  ) {
    assertEvidenceUploadScope(request);
    return this.service.createEvidenceUpload(request.organizationOnboarding.applicationId, body);
  }

  @Post('session/evidence/:evidenceId/complete')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BrowserOriginGuard, OrganizationOnboardingSessionGuard)
  completeEvidenceUpload(
    @Req() request: OnboardingSessionRequest,
    @Param('evidenceId') evidenceId: string,
  ) {
    assertEvidenceUploadScope(request);
    return this.service.completeEvidenceUpload(request.organizationOnboarding.applicationId, evidenceId);
  }
  @Post('session/close')
  @HttpCode(HttpStatus.OK)
  @UseGuards(BrowserOriginGuard, OrganizationOnboardingSessionGuard)
  closeSession(@Req() request: OnboardingSessionRequest) {
    return this.service.closeOnboardingSession(request.organizationOnboarding.sessionId);
  }
}

function assertEvidenceUploadScope(request: OnboardingSessionRequest): void {
  if (!request.organizationOnboarding.scopes.includes('application.evidence.upload')) {
    throw new ForbiddenException('This organisation onboarding session does not permit evidence uploads.');
  }
}
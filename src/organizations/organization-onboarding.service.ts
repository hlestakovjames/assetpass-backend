import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DataSource, IsNull, Repository } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { OrganizationMembershipRole } from '../access-control/entities/organization-membership-role.entity';
import {
  OrganizationGovernanceAppointment,
  OrganizationGovernanceAppointmentStatus,
  OrganizationGovernanceAppointmentType,
} from './entities/organization-governance-appointment.entity';
import { User, UserApprovalStatus, UserStatus } from '../identity/entities/user.entity';
import { Organization, OrganizationStatus } from './entities/organization.entity';
import { OrganizationMembership, OrganizationMembershipStatus } from './entities/organization-membership.entity';
import { OrganizationRole } from '../access-control/entities/organization-role.entity';
import { OrganizationOnboardingApplication, OrganizationOnboardingStatus } from './entities/organization-onboarding-application.entity';
import { OrganizationOnboardingSession } from './entities/organization-onboarding-session.entity';
import { OrganizationOnboardingEvidence, OrganizationOnboardingEvidenceReviewStatus, OrganizationOnboardingEvidenceScanStatus, OrganizationOnboardingEvidenceType, OrganizationOnboardingEvidenceUploadStatus } from './entities/organization-onboarding-evidence.entity';
import { OrganizationEvidenceStorageService } from './organization-evidence-storage.service';
import { FileSecurityService } from '../file-security/file-security.service';
import { EmailDeliveryService } from '../auth/email-delivery.service';
import { appendOrganizationMembershipEvent } from './organization-membership-events';
import { OrganizationMembershipEventType } from './entities/organization-membership-event.entity';
import { LocationsService } from '../locations/locations.service';
import { validateOrganizationRegistrationDetails } from './organization-registration-rules';
import type { ApplicationRegistrationSource } from '../auth/utils/application-registration-source';

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const ONBOARDING_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const GENERIC_RESEND_MESSAGE = 'If a pending organisation application exists for that representative email, a verification link will be sent.';

export interface OrganizationFirstApplicationInput {
  representativeFirstName: string;
  representativeLastName: string;
  representativeEmail: string;
  representativePosition: string;
  registrationRelationship: string;
  authorityConfirmation: string;
  privacyNoticeAcknowledged: boolean;
  marketplaceTermsAccepted?: boolean;
  marketplaceParticipationAccepted?: boolean;
  organizationDisplayName: string;
  organizationType: string;
  registrationStatus: string;
  establishmentReference?: string;
  organizationSubtype?: string;
  governanceDescription?: string;
  legalName?: string;
  industrySector?: string;
  legalStructure?: string;
  registrationNumber?: string;
  registrationAuthority?: string;
  registrationDate?: string;
  contactEmail: string;
  contactPhone: string;
  alternativeEmail?: string;
  website?: string;
  description?: string;
  countryCode?: string;
  countryName?: string;
  county?: string;
  city?: string;
  physicalAddress: string;
  postalAddress?: string;
  postalCode?: string;
  taxIdentifier?: string;
}

export interface CreateOrganizationEvidenceUploadInput {
  evidenceType: string;
  originalFileName: string;
  contentType: string;
  fileSizeBytes: number;
}

@Injectable()
export class OrganizationOnboardingService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(OrganizationOnboardingApplication)
    private readonly applications: Repository<OrganizationOnboardingApplication>,
    @InjectRepository(OrganizationOnboardingEvidence)
    private readonly evidence: Repository<OrganizationOnboardingEvidence>,
    private readonly evidenceStorage: OrganizationEvidenceStorageService,
    private readonly fileSecurity: FileSecurityService,
    private readonly email: EmailDeliveryService,
    private readonly locations: LocationsService,
  ) {}

  async submit(input: OrganizationFirstApplicationInput, sourceApplication: ApplicationRegistrationSource, clientOrigin?: string | null) {
    const data = validateApplication(input);
    if (sourceApplication === 'marketplace' && input.marketplaceTermsAccepted !== true) {
      throw new BadRequestException('Accept the Marketplace terms of service before submitting this organisation application.');
    }
    if (sourceApplication === 'marketplace' && input.marketplaceParticipationAccepted !== true) {
      throw new BadRequestException('Confirm Marketplace organisation participation before submitting this application.');
    }
    const marketplaceTermsAcceptedAt = sourceApplication === 'marketplace' ? new Date() : null;
    const marketplaceTermsVersion = sourceApplication === 'marketplace' ? '2026-11-28.v1' : null;
    const marketplaceAcknowledgedAt = sourceApplication === 'marketplace' ? new Date() : null;
    const marketplaceConsentVersion = sourceApplication === 'marketplace' ? '2026-11-28.v1' : null;
    const registrationNumber = data.organizationData.registrationNumber;
    if (registrationNumber) {
      const duplicate = await this.dataSource.getRepository(Organization).findOneBy({ registrationNumber });
      if (duplicate) throw new ConflictException('An organisation with this registration number already exists.');
    }

    const verificationToken = randomBytes(32).toString('base64url');
    const sessionToken = randomBytes(32).toString('base64url');
    const sessionExpiresAt = new Date(Date.now() + ONBOARDING_SESSION_TTL_MS);
    const submitted = await this.dataSource.transaction(async (manager) => {
      const location = await this.locations.resolveSelection(manager, {
        countryCode: data.organizationData.countryCode,
        countryName: input.countryName,
        county: data.organizationData.county,
        city: data.organizationData.city,
      });
      const resolvedOrganizationData = {
        ...data.organizationData,
        countryCode: location.countryCode,
        county: location.county,
        city: location.city,
      };
      const applicationRepo = manager.getRepository(OrganizationOnboardingApplication);
      const application: OrganizationOnboardingApplication = await applicationRepo.save({
        representativeFirstName: data.representativeFirstName,
        representativeLastName: data.representativeLastName,
        representativeEmail: data.representativeEmail,
        representativePosition: data.representativePosition,
        registrationRelationship: data.registrationRelationship,
        authorityConfirmedAt: new Date(),
        privacyNoticeAcknowledgedAt: new Date(),
        privacyNoticeVersion: sourceApplication === 'marketplace' ? '2026-11-28' : '2026-11-09',
        sourceApplication,
        marketplaceTermsAcceptedAt,
        marketplaceTermsVersion,
        marketplaceParticipationAcknowledgedAt: marketplaceAcknowledgedAt,
        marketplaceConsentVersion,
        organizationData: resolvedOrganizationData,
        countryCode: location.countryCode,
        regionId: location.regionId,
        cityId: location.cityId,
        verificationTokenHash: hashToken(verificationToken),
        verificationExpiresAt: new Date(Date.now() + VERIFICATION_TTL_MS),
        emailVerifiedAt: null,
        organizationId: null,
        claimedByUserId: null,
        claimedAt: null,
        status: OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION,
      });

      const organizationData = resolvedOrganizationData;
      const organization = await manager.getRepository(Organization).save({
        displayName: organizationData.displayName,
        legalName: organizationData.legalName,
        category: organizationData.industrySector || organizationData.organizationType,
        organizationType: organizationData.organizationType,
        primaryContactPosition: application.representativePosition,
        registrationContactRelationship: application.registrationRelationship,
        authorityConfirmedAt: application.authorityConfirmedAt,
        industrySector: organizationData.industrySector,
        legalStructure: organizationData.legalStructure,
        registrationNumber: organizationData.registrationNumber,
        registrationAuthority: organizationData.registrationAuthority,
        registrationDate: organizationData.registrationDate,
        contactEmail: organizationData.contactEmail,
        alternativeEmail: organizationData.alternativeEmail,
        contactPhone: organizationData.contactPhone,
        website: organizationData.website,
        description: organizationData.description,
        countryCode: application.countryCode ?? organizationData.countryCode,
        regionId: application.regionId,
        cityId: application.cityId,
        county: organizationData.county,
        city: organizationData.city,
        physicalAddress: organizationData.physicalAddress,
        postalAddress: organizationData.postalAddress,
        postalCode: organizationData.postalCode,
        taxIdentifier: organizationData.taxIdentifier,
        status: OrganizationStatus.PENDING_REVIEW,
        createdByUserId: null,
      } as Partial<Organization>);

      const applicationKey = sourceApplication === 'marketplace' ? 'marketplace' : 'assetpass_app';
      await manager.query(
        `INSERT INTO organization_application_entitlements
           (organization_id, application_key, grant_source)
         VALUES ($1, $2, $3)`,
        [organization.id, applicationKey, sourceApplication === 'marketplace'
          ? 'marketplace_organization_onboarding'
          : 'organization_first_onboarding'],
      );

      application.organizationId = organization.id;
      await applicationRepo.save(application);

      const onboardingSession = await manager.getRepository(OrganizationOnboardingSession).save({
        applicationId: application.id,
        tokenHash: hashToken(sessionToken),
        scopes: ['application.read', 'application.evidence.upload'],
        lastSeenAt: new Date(),
        expiresAt: sessionExpiresAt,
        revokedAt: null,
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.application.submitted',
        entityType: 'organization_onboarding_application',
        entityId: application.id,
        outcome: 'success',
        reason: null,
        metadata: {
          representativeEmail: data.representativeEmail,
          status: application.status,
          emailVerificationRequiredForSubmission: true,
          organizationId: organization.id,
          sourceApplication,
          marketplaceTermsAccepted: sourceApplication === 'marketplace',
          marketplaceTermsVersion,
          marketplaceParticipationAcknowledged: sourceApplication === 'marketplace',
          marketplaceConsentVersion,
        },
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.session.issued',
        entityType: 'organization_onboarding_session',
        entityId: onboardingSession.id,
        outcome: 'success',
        reason: null,
        metadata: { applicationId: application.id, scopes: ['application.read', 'application.evidence.upload'], expiresAt: sessionExpiresAt },
      });
      return { application, organization };
    });

    let verificationEmailSent = false;
    try {
      await this.email.sendOrganizationOnboardingVerificationEmail(
        submitted.application.representativeEmail,
        submitted.application.representativeFirstName,
        verificationToken,
        clientOrigin,
      );
      verificationEmailSent = true;
    } catch {
      // Keep the application pending until the representative mailbox is verified.
    }

    return {
      applicationId: submitted.application.id,
      organizationId: submitted.organization.id,
      status: submitted.application.status,
      onboardingSessionToken: sessionToken,
      onboardingSessionExpiresAt: sessionExpiresAt,
      verificationEmailSent,
      message: verificationEmailSent
        ? 'Your organisation application has been received. Verify the representative email address using the link we sent; the application will then enter the organisation review process.'
        : 'Your organisation application has been received but is not yet submitted for review. Verify the representative email address, or request another verification email if needed.',
    };
  }

  async resendVerification(emailInput: string, clientOrigin?: string | null) {
    const email = typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : '';
    if (!isEmail(email)) throw new BadRequestException('Enter a valid representative email address.');
    const application = await this.applications.findOne({
      where: [
        { representativeEmail: email, status: OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION, emailVerifiedAt: IsNull() },
        { representativeEmail: email, status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW, emailVerifiedAt: IsNull() },
      ],
      order: { createdAt: 'DESC' },
    });
    if (!application || application.updatedAt.getTime() > Date.now() - 60_000) {
      return { message: GENERIC_RESEND_MESSAGE };
    }
    const token = randomBytes(32).toString('base64url');
    application.verificationTokenHash = hashToken(token);
    application.verificationExpiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);
    await this.applications.save(application);
    try {
      await this.email.sendOrganizationOnboardingVerificationEmail(
        application.representativeEmail,
        application.representativeFirstName,
        token,
        clientOrigin,
      );
    } catch {
      // Keep the response generic so application existence is not disclosed.
    }
    return { message: GENERIC_RESEND_MESSAGE };
  }

  async verify(tokenInput: string) {
    if (typeof tokenInput !== 'string' || tokenInput.length < 32 || tokenInput.length > 200) {
      throw new BadRequestException('This organisation verification link is invalid or has expired.');
    }
    const sessionToken = randomBytes(32).toString('base64url');
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        'SELECT id FROM organization_onboarding_applications WHERE verification_token_hash = $1 AND status IN ($2, $3) AND verification_expires_at > NOW() FOR UPDATE',
        [
          hashToken(tokenInput),
          OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION,
          OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
        ],
      ) as Array<{ id: string }>;
      if (!rows.length) throw new BadRequestException('This organisation verification link is invalid or has expired.');

      const applicationRepo = manager.getRepository(OrganizationOnboardingApplication);
      const application = await applicationRepo.findOneBy({ id: rows[0].id });
      if (!application) throw new BadRequestException('This organisation verification link is invalid or has expired.');

      // Backward compatibility: older pending applications did not create the organisation until verification.
      if (!application.organizationId) {
        const data = application.organizationData as Record<string, string | null>;
        const organization = await manager.getRepository(Organization).save({
          displayName: data.displayName,
          legalName: data.legalName,
          category: data.industrySector || data.organizationType,
          organizationType: data.organizationType,
          primaryContactPosition: application.representativePosition,
          registrationContactRelationship: application.registrationRelationship,
          authorityConfirmedAt: application.authorityConfirmedAt,
          industrySector: data.industrySector,
          legalStructure: data.legalStructure,
          registrationNumber: data.registrationNumber,
          registrationAuthority: data.registrationAuthority,
          registrationDate: data.registrationDate,
          contactEmail: data.contactEmail,
          alternativeEmail: data.alternativeEmail,
          contactPhone: data.contactPhone,
          website: data.website,
          description: data.description,
          countryCode: data.countryCode,
          county: data.county,
          city: data.city,
          physicalAddress: data.physicalAddress,
          postalAddress: data.postalAddress,
          postalCode: data.postalCode,
          taxIdentifier: data.taxIdentifier,
          status: OrganizationStatus.PENDING_REVIEW,
          createdByUserId: null,
        } as Partial<Organization>);
        await manager.query(
          `INSERT INTO organization_application_entitlements
             (organization_id, application_key, grant_source)
           VALUES ($1, 'assetpass_app', 'organization_first_onboarding')
           ON CONFLICT (organization_id, application_key) DO NOTHING`,
          [organization.id],
        );
        application.organizationId = organization.id;
        application.status = OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW;
      }

      application.emailVerifiedAt = new Date();
      application.status = OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW;
      application.verificationTokenHash = hashToken(randomBytes(32).toString('base64url'));
      await applicationRepo.save(application);

      // If the representative already has a central identity, this same
      // mailbox-verification event activates it. Otherwise the verified
      // application proof is reused when the representative later creates
      // their central account; no second verification is required.
      const representativeUser = await manager.getRepository(User).findOne({
        where: { email: application.representativeEmail },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        representativeUser &&
        !representativeUser.deactivatedAt &&
        representativeUser.status !== UserStatus.SUSPENDED &&
        representativeUser.approvalStatus !== UserApprovalStatus.REJECTED
      ) {
        representativeUser.emailVerifiedAt = representativeUser.emailVerifiedAt ?? application.emailVerifiedAt;
        representativeUser.emailVerificationRequired = true;
        representativeUser.status = UserStatus.ACTIVE;
        representativeUser.approvalStatus = UserApprovalStatus.APPROVED;
        await manager.getRepository(User).save(representativeUser);
        await manager.getRepository(PlatformAuditLog).save({
          actorUserId: null,
          action: 'auth.user.email_verified',
          entityType: 'user',
          entityId: representativeUser.id,
          outcome: 'success',
          reason: 'Representative mailbox verified during organisation onboarding.',
          metadata: { verificationSource: 'organization_onboarding', applicationId: application.id },
        });
      }

      const sessionExpiresAt = new Date(Date.now() + ONBOARDING_SESSION_TTL_MS);
      const sessionRepo = manager.getRepository(OrganizationOnboardingSession);
      await sessionRepo.update(
        { applicationId: application.id, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      const onboardingSession = await sessionRepo.save(sessionRepo.create({
        applicationId: application.id,
        tokenHash: hashToken(sessionToken),
        scopes: ['application.read', 'application.evidence.upload'],
        lastSeenAt: new Date(),
        expiresAt: sessionExpiresAt,
        revokedAt: null,
      }));
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.session.issued',
        entityType: 'organization_onboarding_session',
        entityId: onboardingSession.id,
        outcome: 'success',
        reason: null,
        metadata: { applicationId: application.id, scopes: ['application.read', 'application.evidence.upload'], expiresAt: sessionExpiresAt },
      });
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.email.verified',
        entityType: 'organization_onboarding_application',
        entityId: application.id,
        outcome: 'success',
        reason: null,
        metadata: { representativeEmail: application.representativeEmail, applicationEnteredReviewAfterVerification: true },
      });
      const organization = await manager.getRepository(Organization).findOneBy({ id: application.organizationId! });
      return {
        applicationId: application.id,
        organizationId: application.organizationId,
        status: application.status,
        organizationStatus: organization?.status ?? OrganizationStatus.PENDING_REVIEW,
        onboardingSessionToken: sessionToken,
        onboardingSessionExpiresAt: sessionExpiresAt,
        message: 'Representative email verified. Your organisation application has now entered the Platform Administration review process.',
      };
    });
  }

  async getOnboardingSession(applicationId: string) {
    const application = await this.applications.findOneBy({ id: applicationId });
    if (!application) throw new NotFoundException('Organisation onboarding application not found.');
    const organization = application.organizationId
      ? await this.dataSource.getRepository(Organization).findOneBy({ id: application.organizationId })
      : null;
    const evidence = await this.evidence.find({ where: { applicationId }, order: { createdAt: 'ASC' } });
    return {
      applicationId: application.id,
      status: application.status,
      representative: {
        firstName: application.representativeFirstName,
        lastName: application.representativeLastName,
        email: application.representativeEmail,
      },
      organization: organization ? {
        id: organization.id,
        displayName: organization.displayName,
        status: organization.status,
      } : null,
      sourceApplication: application.sourceApplication,
      marketplaceTermsAcceptedAt: application.marketplaceTermsAcceptedAt,
      marketplaceTermsVersion: application.marketplaceTermsVersion,
      marketplaceParticipationAcknowledgedAt: application.marketplaceParticipationAcknowledgedAt,
      marketplaceConsentVersion: application.marketplaceConsentVersion,
      submittedAt: application.createdAt,
      updatedAt: application.updatedAt,
      requiredEvidenceTypes: requiredOrganizationEvidenceTypes(application.organizationData),
      evidence: evidence.filter((item) => item.evidenceType !== OrganizationOnboardingEvidenceType.REPRESENTATIVE_AUTHORITY).map((item) => ({
        id: item.id,
        evidenceType: item.evidenceType,
        originalFileName: item.originalFileName,
        contentType: item.contentType,
        fileSizeBytes: item.fileSizeBytes,
        uploadStatus: item.uploadStatus,
        scanStatus: item.scanStatus,
        reviewStatus: item.reviewStatus,
        uploadedAt: item.uploadedAt,
        reviewedAt: item.reviewedAt,
      })),
    };
  }

  async createEvidenceUpload(applicationId: string, input: CreateOrganizationEvidenceUploadInput) {
    const application = await this.applications.findOneBy({ id: applicationId });
    if (!application || !application.organizationId) throw new NotFoundException('Organisation onboarding application not found.');
    if (![OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW, OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION].includes(application.status)) {
      throw new ConflictException('Evidence can only be uploaded for a pending organisation application.');
    }
    if (input?.evidenceType === 'representative_authority') {
      throw new BadRequestException('Representative-authority evidence uploads are not part of organisation onboarding.');
    }
    if (!Object.values(OrganizationOnboardingEvidenceType).includes(input?.evidenceType as OrganizationOnboardingEvidenceType)) {
      throw new BadRequestException('Select a supported organisation evidence type.');
    }
    const originalFileName = sanitizeEvidenceFileName(input?.originalFileName);
    const contentType = typeof input?.contentType === 'string' ? input.contentType.trim().toLowerCase() : '';
    const fileSizeBytes = Number(input?.fileSizeBytes);
    const allowedContentTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);
    if (!originalFileName || originalFileName.length > 255) throw new BadRequestException('Enter a valid evidence file name.');
    if (!allowedContentTypes.has(contentType)) throw new BadRequestException('Evidence files must be PDF, JPEG or PNG.');
    if (!Number.isInteger(fileSizeBytes) || fileSizeBytes < 1 || fileSizeBytes > 10 * 1024 * 1024) {
      throw new BadRequestException('Evidence files must be between 1 byte and 10 MB.');
    }

    const extension = originalFileName.toLowerCase().split('.').pop() ?? '';
    const extensionMatchesContentType =
      (contentType === 'application/pdf' && extension === 'pdf') ||
      (contentType === 'image/jpeg' && ['jpg', 'jpeg'].includes(extension)) ||
      (contentType === 'image/png' && extension === 'png');
    if (!extensionMatchesContentType) throw new BadRequestException('The evidence file extension must match its selected file type.');
    if (await this.evidence.count({ where: { applicationId } }) >= 20) {
      throw new BadRequestException('An organisation application can contain at most 20 evidence files.');
    }
    const evidenceId = randomUUID();
    const objectKey = `organization-onboarding/pending/${applicationId}/${evidenceId}`;
    const evidenceType = input.evidenceType as OrganizationOnboardingEvidenceType;
    const upload = this.evidenceStorage.createPresignedUpload(objectKey, contentType, fileSizeBytes, {
      applicationId, evidenceId, evidenceType,
    });
    const record = await this.evidence.save(this.evidence.create({
      id: evidenceId,
      applicationId,
      evidenceType,
      originalFileName,
      contentType,
      fileSizeBytes,
      objectKey,
      uploadStatus: OrganizationOnboardingEvidenceUploadStatus.PENDING_UPLOAD,
      scanStatus: OrganizationOnboardingEvidenceScanStatus.PENDING,
      sha256: null,
      scannerVersion: null,
      scanSignature: null,
      scannedAt: null,
      reviewStatus: OrganizationOnboardingEvidenceReviewStatus.PENDING_REVIEW,
      uploadedAt: null,
      reviewedAt: null,
      reviewedByUserId: null,
      reviewerNotes: null,
    }));
    await this.dataSource.getRepository(PlatformAuditLog).save({
      actorUserId: null,
      action: 'organization.onboarding.evidence.upload_url_issued',
      entityType: 'organization_onboarding_evidence',
      entityId: record.id,
      outcome: 'success',
      reason: null,
      metadata: { applicationId, evidenceType, contentType, fileSizeBytes, expiresAt: upload.expiresAt },
    });
    return {
      evidenceId: record.id,
      uploadUrl: upload.uploadUrl,
      method: upload.method,
      headers: upload.headers,
      expiresAt: upload.expiresAt,
      maximumFileSizeBytes: 10 * 1024 * 1024,
    };
  }

  async completeEvidenceUpload(applicationId: string, evidenceId: string) {
    const record = await this.evidence.findOneBy({ id: evidenceId, applicationId });
    if (!record) throw new NotFoundException('Organisation evidence record not found.');
    if (record.uploadStatus === OrganizationOnboardingEvidenceUploadStatus.UPLOADED &&
        record.scanStatus === OrganizationOnboardingEvidenceScanStatus.CLEAN) {
      return { evidenceId: record.id, uploadStatus: record.uploadStatus, scanStatus: record.scanStatus, uploadedAt: record.uploadedAt, alreadyCompleted: true };
    }
    if (record.uploadStatus !== OrganizationOnboardingEvidenceUploadStatus.PENDING_UPLOAD) {
      throw new ConflictException('This evidence upload can no longer be completed.');
    }

    const stored = await this.evidenceStorage.headObject(record.objectKey);
    const metadataValid = stored.contentLength === record.fileSizeBytes &&
      stored.contentType.toLowerCase() === record.contentType &&
      stored.metadata.applicationId === applicationId &&
      stored.metadata.evidenceId === evidenceId &&
      stored.metadata.evidenceType === record.evidenceType;
    const signatureValid = metadataValid
      ? evidenceFileSignatureMatches(record.contentType, await this.evidenceStorage.readObjectPrefix(record.objectKey))
      : false;
    if (!metadataValid || !signatureValid) {
      try { await this.evidenceStorage.deleteObject(record.objectKey); } catch { /* retain failed metadata for investigation */ }
      record.uploadStatus = OrganizationOnboardingEvidenceUploadStatus.FAILED;
      record.scanStatus = OrganizationOnboardingEvidenceScanStatus.ERROR;
      await this.evidence.save(record);
      await this.dataSource.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.evidence.upload_rejected',
        entityType: 'organization_onboarding_evidence',
        entityId: record.id,
        outcome: 'failure',
        reason: 'Uploaded object metadata or file signature did not match the authorized upload request.',
        metadata: { applicationId, evidenceType: record.evidenceType },
      });
      throw new BadRequestException('The uploaded evidence file did not match the authorized upload request. Please upload it again.');
    }

    // Promote the browser-writable pending object once. If a previous scan attempt
    // failed, the record already points at the immutable private quarantine key.
    if (record.objectKey.startsWith(`organization-onboarding/pending/`)) {
      const uploadObjectKey = record.objectKey;
      const immutableObjectKey = `organization-onboarding/immutable/${applicationId}/${evidenceId}/${randomUUID()}`;
      await this.evidenceStorage.copyObject(uploadObjectKey, immutableObjectKey);
      const immutableObject = await this.evidenceStorage.headObject(immutableObjectKey);
      const promotedObjectValid = immutableObject.contentLength === record.fileSizeBytes &&
        immutableObject.contentType.toLowerCase() === record.contentType &&
        immutableObject.metadata.applicationId === applicationId &&
        immutableObject.metadata.evidenceId === evidenceId &&
        immutableObject.metadata.evidenceType === record.evidenceType;
      if (!promotedObjectValid) {
        try { await this.evidenceStorage.deleteObject(immutableObjectKey); } catch { /* retain failed metadata for investigation */ }
        try { await this.evidenceStorage.deleteObject(uploadObjectKey); } catch { /* retain failed metadata for investigation */ }
        record.uploadStatus = OrganizationOnboardingEvidenceUploadStatus.FAILED;
        record.scanStatus = OrganizationOnboardingEvidenceScanStatus.ERROR;
        await this.evidence.save(record);
        await this.dataSource.getRepository(PlatformAuditLog).save({
          actorUserId: null,
          action: 'organization.onboarding.evidence.upload_rejected',
          entityType: 'organization_onboarding_evidence',
          entityId: record.id,
          outcome: 'failure',
          reason: 'The immutable evidence copy did not preserve the verified object metadata.',
          metadata: { applicationId, evidenceType: record.evidenceType },
        });
        throw new BadRequestException('The uploaded evidence file could not be safely isolated. Please upload it again.');
      }
      record.objectKey = immutableObjectKey;
      await this.evidence.save(record);
      try {
        await this.evidenceStorage.deleteObject(uploadObjectKey);
      } catch {
        await this.dataSource.getRepository(PlatformAuditLog).save({
          actorUserId: null,
          action: 'organization.onboarding.evidence.pending_object_cleanup_failed',
          entityType: 'organization_onboarding_evidence',
          entityId: record.id,
          outcome: 'failure',
          reason: 'The immutable quarantine copy exists, but the temporary upload object could not be deleted.',
          metadata: { applicationId, evidenceType: record.evidenceType },
        });
      }
    } else if (!record.objectKey.startsWith(`organization-onboarding/immutable/`)) {
      throw new ServiceUnavailableException('The evidence object is outside the expected private quarantine namespace.');
    }

    record.scanStatus = OrganizationOnboardingEvidenceScanStatus.SCANNING;
    await this.evidence.save(record);

    let bytes: Buffer;
    try {
      bytes = await this.evidenceStorage.readObject(record.objectKey, record.contentType, record.originalFileName, record.fileSizeBytes);
      if (bytes.length !== record.fileSizeBytes) throw new Error('Stored evidence length changed before scanning.');
    } catch {
      record.scanStatus = OrganizationOnboardingEvidenceScanStatus.ERROR;
      await this.evidence.save(record);
      await this.dataSource.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.evidence.scan_failed',
        entityType: 'organization_onboarding_evidence',
        entityId: record.id,
        outcome: 'failure',
        reason: 'The private quarantine object could not be read for scanning.',
        metadata: { applicationId, evidenceType: record.evidenceType },
      });
      throw new ServiceUnavailableException('The evidence file remains quarantined because it could not be read for security scanning.');
    }

    const digest = createHash('sha256').update(bytes).digest('hex');
    let scanResult: Awaited<ReturnType<FileSecurityService['scanBuffer']>>;
    try {
      scanResult = await this.fileSecurity.scanBuffer(bytes);
    } catch {
      record.sha256 = digest;
      record.scanStatus = OrganizationOnboardingEvidenceScanStatus.ERROR;
      await this.evidence.save(record);
      await this.dataSource.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.evidence.scan_failed',
        entityType: 'organization_onboarding_evidence',
        entityId: record.id,
        outcome: 'failure',
        reason: 'The configured ClamAV scanner was unavailable or returned an indeterminate result.',
        metadata: { applicationId, evidenceType: record.evidenceType, sha256: digest },
      });
      throw new ServiceUnavailableException('The evidence file remains quarantined because the security scan did not complete.');
    }

    record.sha256 = digest;
    record.scannerVersion = scanResult.engineVersion;
    record.scannedAt = new Date(scanResult.scannedAt);
    record.scanSignature = scanResult.signature;
    if (scanResult.status === 'infected') {
      record.scanStatus = OrganizationOnboardingEvidenceScanStatus.INFECTED;
      record.uploadStatus = OrganizationOnboardingEvidenceUploadStatus.FAILED;
      await this.evidence.save(record);
      await this.dataSource.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.evidence.scan_infected',
        entityType: 'organization_onboarding_evidence',
        entityId: record.id,
        outcome: 'failure',
        reason: 'ClamAV detected a threat in the uploaded evidence file.',
        metadata: { applicationId, evidenceType: record.evidenceType, sha256: digest, scannerVersion: scanResult.engineVersion, signature: scanResult.signature },
      });
      throw new BadRequestException('The uploaded evidence file was blocked by AssetPass security scanning.');
    }

    record.scanStatus = OrganizationOnboardingEvidenceScanStatus.CLEAN;
    record.uploadStatus = OrganizationOnboardingEvidenceUploadStatus.UPLOADED;
    record.uploadedAt = new Date();
    const saved = await this.evidence.save(record);
    await this.dataSource.getRepository(PlatformAuditLog).save({
      actorUserId: null,
      action: 'organization.onboarding.evidence.scan_clean',
      entityType: 'organization_onboarding_evidence',
      entityId: saved.id,
      outcome: 'success',
      reason: null,
      metadata: { applicationId, evidenceType: saved.evidenceType, fileSizeBytes: saved.fileSizeBytes, sha256: digest, scannerVersion: scanResult.engineVersion },
    });
    return { evidenceId: saved.id, uploadStatus: saved.uploadStatus, scanStatus: saved.scanStatus, uploadedAt: saved.uploadedAt, alreadyCompleted: false };
  }

  async rescanEvidence(organizationId: string, evidenceId: string, reviewerUserId: string) {
    const applications = await this.applications.find({ where: { organizationId }, order: { createdAt: 'DESC' }, take: 1 });
    const application = applications[0];
    if (!application) throw new NotFoundException('Organisation onboarding application not found.');
    const record = await this.evidence.findOneBy({ id: evidenceId, applicationId: application.id });
    if (!record || record.uploadStatus !== OrganizationOnboardingEvidenceUploadStatus.UPLOADED) {
      throw new NotFoundException('Uploaded organisation evidence was not found.');
    }
    if (![OrganizationOnboardingEvidenceScanStatus.UNSCANNED, OrganizationOnboardingEvidenceScanStatus.ERROR].includes(record.scanStatus)) {
      throw new ConflictException('Only legacy or previously failed evidence scans can be retried.');
    }

    record.scanStatus = OrganizationOnboardingEvidenceScanStatus.SCANNING;
    await this.evidence.save(record);
    let bytes: Buffer;
    try {
      bytes = await this.evidenceStorage.readObject(record.objectKey, record.contentType, record.originalFileName, record.fileSizeBytes);
      if (bytes.length !== record.fileSizeBytes) throw new Error('Stored evidence length changed before scanning.');
    } catch {
      record.scanStatus = OrganizationOnboardingEvidenceScanStatus.ERROR;
      await this.evidence.save(record);
      throw new ServiceUnavailableException('The evidence remains unavailable because its private object could not be read.');
    }

    const digest = createHash('sha256').update(bytes).digest('hex');
    let scanResult: Awaited<ReturnType<FileSecurityService['scanBuffer']>>;
    try {
      scanResult = await this.fileSecurity.scanBuffer(bytes);
    } catch {
      record.sha256 = digest;
      record.scanStatus = OrganizationOnboardingEvidenceScanStatus.ERROR;
      await this.evidence.save(record);
      await this.dataSource.getRepository(PlatformAuditLog).save({
        actorUserId: reviewerUserId,
        action: 'organization.onboarding.evidence.rescan_failed',
        entityType: 'organization_onboarding_evidence',
        entityId: record.id,
        outcome: 'failure',
        reason: 'The configured ClamAV scanner was unavailable or returned an indeterminate result.',
        metadata: { organizationId, applicationId: application.id, sha256: digest },
      });
      throw new ServiceUnavailableException('The evidence remains unavailable because the security scan did not complete.');
    }

    record.sha256 = digest;
    record.scannerVersion = scanResult.engineVersion;
    record.scannedAt = new Date(scanResult.scannedAt);
    record.scanSignature = scanResult.signature;
    record.scanStatus = scanResult.status === 'clean'
      ? OrganizationOnboardingEvidenceScanStatus.CLEAN
      : OrganizationOnboardingEvidenceScanStatus.INFECTED;
    if (scanResult.status === 'infected') record.uploadStatus = OrganizationOnboardingEvidenceUploadStatus.FAILED;
    const saved = await this.evidence.save(record);
    await this.dataSource.getRepository(PlatformAuditLog).save({
      actorUserId: reviewerUserId,
      action: scanResult.status === 'clean' ? 'organization.onboarding.evidence.rescan_clean' : 'organization.onboarding.evidence.rescan_infected',
      entityType: 'organization_onboarding_evidence',
      entityId: saved.id,
      outcome: scanResult.status === 'clean' ? 'success' : 'failure',
      reason: scanResult.status === 'clean' ? null : 'ClamAV detected a threat in the previously unscanned evidence file.',
      metadata: { organizationId, applicationId: application.id, sha256: digest, scannerVersion: scanResult.engineVersion, signature: scanResult.signature },
    });
    return { evidenceId: saved.id, uploadStatus: saved.uploadStatus, scanStatus: saved.scanStatus, scannedAt: saved.scannedAt };
  }

  async listOrganizationEvidence(organizationId: string) {
    const applications = await this.applications.find({
      where: { organizationId },
      order: { createdAt: 'DESC' },
      take: 1,
    });
    const application = applications[0];
    if (!application) return { applicationId: null, requiredEvidenceTypes: [], evidence: [] };
    const evidence = await this.evidence.find({
      where: { applicationId: application.id },
      order: { createdAt: 'ASC' },
    });
    return {
      applicationId: application.id,
      requiredEvidenceTypes: requiredOrganizationEvidenceTypes(application.organizationData),
      evidence: evidence.map((item) => ({
        id: item.id,
        evidenceType: item.evidenceType,
        originalFileName: item.originalFileName,
        contentType: item.contentType,
        fileSizeBytes: item.fileSizeBytes,
        uploadStatus: item.uploadStatus,
        scanStatus: item.scanStatus,
        reviewStatus: item.reviewStatus,
        uploadedAt: item.uploadedAt,
        reviewedAt: item.reviewedAt,
        reviewedByUserId: item.reviewedByUserId,
        reviewerNotes: item.reviewerNotes,
      })),
    };
  }
  async createEvidenceDownloadUrl(organizationId: string, evidenceId: string, reviewerUserId: string, expiresInSeconds = 300) {
    const applications = await this.applications.find({
      where: { organizationId },
      order: { createdAt: 'DESC' },
      take: 1,
    });
    const application = applications[0];
    if (!application) throw new NotFoundException('Organisation onboarding application not found.');
    const record = await this.evidence.findOneBy({ id: evidenceId, applicationId: application.id });
    if (!record || record.uploadStatus !== OrganizationOnboardingEvidenceUploadStatus.UPLOADED || record.scanStatus !== OrganizationOnboardingEvidenceScanStatus.CLEAN) {
      throw new NotFoundException('Uploaded organisation evidence was not found or has not passed security scanning.');
    }
    const download = this.evidenceStorage.createPresignedDownload(record.objectKey, record.contentType, record.originalFileName, expiresInSeconds);
    await this.dataSource.getRepository(PlatformAuditLog).save({
      actorUserId: reviewerUserId,
      action: 'organization.onboarding.evidence.review_download_url_issued',
      entityType: 'organization_onboarding_evidence',
      entityId: record.id,
      outcome: 'success',
      reason: null,
      metadata: { organizationId, applicationId: application.id, evidenceType: record.evidenceType, expiresAt: download.expiresAt },
    });
    return download;
  }

  async reviewEvidence(
    organizationId: string,
    evidenceId: string,
    reviewerUserId: string,
    decision: 'accepted' | 'rejected',
    noteInput?: unknown,
  ) {
    if (decision !== 'accepted' && decision !== 'rejected') {
      throw new BadRequestException('Choose an accepted or rejected evidence decision.');
    }
    const applications = await this.applications.find({
      where: { organizationId },
      order: { createdAt: 'DESC' },
      take: 1,
    });
    const application = applications[0];
    if (!application) throw new NotFoundException('Organisation onboarding application not found.');
    const note = typeof noteInput === 'string' ? noteInput.trim() : '';
    if (note.length > 2000 || (decision === 'rejected' && !note)) {
      throw new BadRequestException('A rejection reason is required and must not exceed 2,000 characters.');
    }

    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OrganizationOnboardingEvidence);
      const record = await repository.findOne({
        where: { id: evidenceId, applicationId: application.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!record) throw new NotFoundException('Organisation evidence record not found.');
      if (record.uploadStatus !== OrganizationOnboardingEvidenceUploadStatus.UPLOADED || record.scanStatus !== OrganizationOnboardingEvidenceScanStatus.CLEAN) {
        throw new ConflictException('Evidence must pass malware scanning before it can be reviewed.');
      }
      if (record.reviewStatus !== OrganizationOnboardingEvidenceReviewStatus.PENDING_REVIEW) {
        throw new ConflictException('This evidence item has already been reviewed. Upload a new file for a further review.');
      }
      record.reviewStatus = decision === 'accepted'
        ? OrganizationOnboardingEvidenceReviewStatus.ACCEPTED
        : OrganizationOnboardingEvidenceReviewStatus.REJECTED;
      record.reviewedAt = new Date();
      record.reviewedByUserId = reviewerUserId;
      record.reviewerNotes = note || null;
      const saved = await repository.save(record);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: reviewerUserId,
        action: `organization.onboarding.evidence.${decision}`,
        entityType: 'organization_onboarding_evidence',
        entityId: saved.id,
        outcome: 'success',
        reason: note || null,
        metadata: { organizationId, applicationId: application.id, evidenceType: saved.evidenceType },
      });
      return {
        id: saved.id,
        evidenceType: saved.evidenceType,
        originalFileName: saved.originalFileName,
        uploadStatus: saved.uploadStatus,
        reviewStatus: saved.reviewStatus,
        reviewedAt: saved.reviewedAt,
        reviewerNotes: saved.reviewerNotes,
      };
    });
  }
  async assertRequiredEvidenceAccepted(organizationId: string): Promise<void> {
    const applications = await this.applications.find({
      where: { organizationId },
      order: { createdAt: 'DESC' },
      take: 1,
    });
    const application = applications[0];
    if (!application) return;
    const required = requiredOrganizationEvidenceTypes(application.organizationData);
    const accepted = await this.evidence.find({
      where: {
        applicationId: application.id,
        uploadStatus: OrganizationOnboardingEvidenceUploadStatus.UPLOADED,
        scanStatus: OrganizationOnboardingEvidenceScanStatus.CLEAN,
        reviewStatus: OrganizationOnboardingEvidenceReviewStatus.ACCEPTED,
      },
    });
    const acceptedTypes = new Set(accepted.map((item) => item.evidenceType));
    const missing = required.filter((type) => !acceptedTypes.has(type));
    if (missing.length) {
      throw new ConflictException(`Organisation approval is blocked until required evidence is accepted: ${missing.join(', ')}.`);
    }
  }

  async closeOnboardingSession(sessionId: string) {
    const sessions = this.dataSource.getRepository(OrganizationOnboardingSession);
    const session = await sessions.findOneBy({ id: sessionId });
    if (session && !session.revokedAt) {
      session.revokedAt = new Date();
      await sessions.save(session);
      await this.dataSource.getRepository(PlatformAuditLog).save({
        actorUserId: null,
        action: 'organization.onboarding.session.closed',
        entityType: 'organization_onboarding_session',
        entityId: session.id,
        outcome: 'success',
        reason: null,
        metadata: { applicationId: session.applicationId },
      });
    }
    return { closed: true };
  }

  async issueClaimInvitation(organizationId: string, actorUserId: string) {
    const token = randomBytes(32).toString('base64url');
    const application = await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT application.id
         FROM organization_onboarding_applications application
         INNER JOIN organizations organization ON organization.id = application.organization_id
         WHERE application.organization_id = $1
           AND application.status = $2
           AND organization.status = $3
         FOR UPDATE OF application`,
        [organizationId, OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW, OrganizationStatus.ACTIVE],
      ) as Array<{ id: string }>;
      if (!rows.length) return null;
      const repo = manager.getRepository(OrganizationOnboardingApplication);
      const record = await repo.findOneBy({ id: rows[0].id });
      if (!record) return null;
      record.claimTokenHash = hashToken(token);
      record.claimTokenIssuedAt = new Date();
      record.claimTokenExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      await repo.save(record);
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'organization.onboarding.claim_invitation.issued',
        entityType: 'organization_onboarding_application',
        entityId: record.id,
        outcome: 'success',
        reason: null,
        metadata: { organizationId, expiresAt: record.claimTokenExpiresAt },
      });
      return record;
    });
    if (!application) return { invitationIssued: false, emailSent: false };
    try {
      await this.email.sendOrganizationClaimInvitationEmail(
        application.representativeEmail,
        application.representativeFirstName,
        String(application.organizationData.displayName ?? 'your organisation'),
        token,
      );
      return { invitationIssued: true, emailSent: true };
    } catch {
      return { invitationIssued: true, emailSent: false };
    }
  }

  async claimWithToken(userId: string, tokenInput: string) {
    if (typeof tokenInput !== 'string' || tokenInput.length < 32 || tokenInput.length > 200) {
      throw new BadRequestException('This organisation claim code is invalid or has expired.');
    }
    const rows = await this.dataSource.query(
      `SELECT organization_id AS "organizationId"
       FROM organization_onboarding_applications
       WHERE claim_token_hash = $1
         AND status = $2
         AND claim_token_expires_at > NOW()
       LIMIT 2`,
      [hashToken(tokenInput), OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW],
    ) as Array<{ organizationId: string }>;
    if (rows.length !== 1) throw new BadRequestException('This organisation claim code is invalid or has expired.');
    return this.claim(rows[0].organizationId, userId, tokenInput);
  }

  private async claim(organizationId: string, userId: string, token: string) {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query(
        `SELECT id FROM organization_onboarding_applications
         WHERE organization_id = $1
           AND status = $2
           AND claim_token_hash = $3
           AND claim_token_expires_at > NOW()
         FOR UPDATE`,
        [organizationId, OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW, hashToken(token)],
      ) as Array<{ id: string }>;
      if (!rows.length) throw new BadRequestException('This organisation claim code is invalid or has expired.');
      const applicationRepo = manager.getRepository(OrganizationOnboardingApplication);
      const application = await applicationRepo.findOneBy({ id: rows[0].id });
      const user = await manager.getRepository(User).findOneBy({
        id: userId,
        status: UserStatus.ACTIVE,
      });
      if (
        !application ||
        !user ||
        !user.emailVerifiedAt ||
        user.approvalStatus === UserApprovalStatus.REJECTED ||
        user.email.toLowerCase() !== application.representativeEmail
      ) {
        throw new ConflictException('Sign in with an active AssetPass account using the representative email address that received the claim invitation.');
      }
      const organization = await manager.getRepository(Organization).findOneBy({
        id: organizationId,
        status: OrganizationStatus.ACTIVE,
      });
      if (!organization) throw new ConflictException('The organisation must be approved and active before it can be claimed.');
      const membershipRepo = manager.getRepository(OrganizationMembership);
      const existing = await membershipRepo.createQueryBuilder('membership')
        .setLock('pessimistic_write')
        .where('membership.organization_id = :organizationId', { organizationId })
        .andWhere('membership.user_id = :userId', { userId })
        .getOne();
      if (existing && existing.status !== OrganizationMembershipStatus.REMOVED) {
        throw new ConflictException('This account already has an organisation membership.');
      }
      let membership: OrganizationMembership;
      const previousStatus = existing?.status ?? null;
      const isRejoin = Boolean(existing);
      if (existing) {
        membership = await membershipRepo.save({
          ...existing,
          status: OrganizationMembershipStatus.ACTIVE,
          invitedByUserId: null,
          // Preserve the first accepted membership date.
          joinedAt: existing.joinedAt ?? new Date(),
        });
        await manager.getRepository(OrganizationMembershipRole).update(
          { membershipId: membership.id, revokedAt: IsNull() },
          {
            revokedAt: new Date(),
            revokedByUserId: userId,
            revocationReason: 'Prior role assignments closed before organization claim rejoin.',
          },
        );
      } else {
        membership = await membershipRepo.save({
          organizationId,
          userId,
          status: OrganizationMembershipStatus.ACTIVE,
          invitedByUserId: null,
          joinedAt: new Date(),
        });
      }
      await appendOrganizationMembershipEvent(manager, {
        membershipId: membership.id,
        eventType: isRejoin
          ? OrganizationMembershipEventType.MEMBERSHIP_REJOINED
          : OrganizationMembershipEventType.MEMBERSHIP_CREATED,
        previousStatus,
        newStatus: OrganizationMembershipStatus.ACTIVE,
        actorUserId: userId,
        metadata: { source: 'organization_onboarding_claim', applicationId: application.id },
      });
      const operationalRoleRepository = manager.getRepository(OrganizationRole);
      const assetManagerRole = await operationalRoleRepository.findOneBy({
        organizationId: IsNull(),
        key: 'asset_manager',
        isActive: true,
      });
      if (!assetManagerRole) {
        throw new ConflictException('The system Asset Manager role is unavailable; the organization claim cannot be completed.');
      }
      const operationalAssignmentRepository = manager.getRepository(OrganizationMembershipRole);
      const assetManagerAssignment = await operationalAssignmentRepository.save(operationalAssignmentRepository.create({
        membershipId: membership.id,
        roleId: assetManagerRole.id,
        assignedByUserId: userId,
        revokedAt: null,
        revokedByUserId: null,
        revocationReason: null,
      }));
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: userId,
        action: 'organization.operational_role.assigned',
        entityType: 'organization_membership_role',
        entityId: assetManagerAssignment.id,
        outcome: 'success',
        reason: 'Initial Asset Manager operational baseline assigned to the verified Founding Owner during organization claim.',
        metadata: { organizationId, membershipId: membership.id, roleKey: 'asset_manager', source: 'organization_onboarding_claim' },
      });
      const appointmentRepository = manager.getRepository(OrganizationGovernanceAppointment);
      const existingFoundingOwner = await appointmentRepository.findOneBy({
        organizationId,
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      });
      if (existingFoundingOwner) {
        throw new ConflictException('This organization already has an active Founding Owner appointment.');
      }
      const foundingOwnerAppointment = await appointmentRepository.save(appointmentRepository.create({
        organizationId,
        userId,
        appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
        status: OrganizationGovernanceAppointmentStatus.ACTIVE,
        appointedByUserId: null,
        revokedAt: null,
        reason: 'Initial Founding Owner appointment created after platform approval and verified representative claim.',
      }));
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: userId,
        action: 'organization.founding_owner.appointed',
        entityType: 'organization_governance_appointment',
        entityId: foundingOwnerAppointment.id,
        outcome: 'success',
        reason: foundingOwnerAppointment.reason,
        metadata: { organizationId, applicationId: application.id, membershipId: membership.id },
      });
      application.status = OrganizationOnboardingStatus.CLAIMED;
      application.claimedByUserId = userId;
      application.claimedAt = new Date();
      application.claimTokenHash = null;
      application.claimTokenExpiresAt = null;
      await applicationRepo.save(application);
      await manager.getRepository(OrganizationOnboardingSession).update(
        { applicationId: application.id, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: userId,
        action: 'organization.onboarding.claimed',
        entityType: 'organization',
        entityId: organizationId,
        outcome: 'success',
        reason: null,
        metadata: { applicationId: application.id, membershipId: membership.id },
      });
      return { organizationId, membershipId: membership.id, status: OrganizationMembershipStatus.ACTIVE };
    });
  }

}

function sanitizeEvidenceFileName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/[\/\\\x00-\x1F\x7F]/g, '_').slice(0, 255);
}

function requiredOrganizationEvidenceTypes(organizationData: Record<string, unknown>): OrganizationOnboardingEvidenceType[] {
  const required: OrganizationOnboardingEvidenceType[] = [];
  if (organizationData.registrationStatus === 'registered') {
    required.push(OrganizationOnboardingEvidenceType.REGISTRATION_CERTIFICATE);
  }
  if (organizationData.registrationStatus === 'established_by_law') {
    required.push(OrganizationOnboardingEvidenceType.ESTABLISHMENT_INSTRUMENT);
  }
  return required;
}
function validateApplication(input: OrganizationFirstApplicationInput) {
  if (!input || typeof input !== 'object') throw new BadRequestException('Organisation application details are required.');
  const required = (value: unknown, max: number) => typeof value === 'string' ? value.trim() : '';
  const first = required(input.representativeFirstName, 100);
  const last = required(input.representativeLastName, 100);
  const representativeEmail = required(input.representativeEmail, 320).toLowerCase();
  const position = required(input.representativePosition, 160);
  const relationship = required(input.registrationRelationship, 120);
  const displayName = required(input.organizationDisplayName, 200);
  const organizationType = required(input.organizationType, 80);
  const contactEmail = required(input.contactEmail, 320).toLowerCase();
  const contactPhone = normalizePhone(input.contactPhone);
  const physicalAddress = required(input.physicalAddress, 2000);
  if (!first || first.length > 100 || !last || last.length > 100 || !isEmail(representativeEmail) ||
      !position || position.length > 160 || !relationship || relationship.length > 120 ||
      !displayName || displayName.length > 200 || !organizationType || organizationType.length > 80 ||
      !isEmail(contactEmail) || !isPhone(contactPhone) || !physicalAddress || physicalAddress.length > 2000 ||
      typeof input.authorityConfirmation !== 'string' || input.authorityConfirmation.trim().toLowerCase() !== 'yes' || input.privacyNoticeAcknowledged !== true) {
    throw new BadRequestException('Provide valid representative details, organisation name and type, official contact details, physical address, confirm authority to submit this application, and acknowledge the privacy notice.');
  }
  const alternativeEmail = optional(input.alternativeEmail, 320)?.toLowerCase() ?? null;
  if (alternativeEmail && !isEmail(alternativeEmail)) throw new BadRequestException('Enter a valid alternative organisation email.');
  const website = optional(input.website, 500);
  if (website) {
    try { const url = new URL(website); if (!['http:', 'https:'].includes(url.protocol)) throw new Error(); }
    catch { throw new BadRequestException('Enter a valid organisation website URL including https://.'); }
  }
  const registrationDate = optional(input.registrationDate, 10);
  if (registrationDate && (!/^\d{4}-\d{2}-\d{2}$/.test(registrationDate) || Number.isNaN(Date.parse(registrationDate)))) {
    throw new BadRequestException('Enter a valid registration date in YYYY-MM-DD format.');
  }
  const registrationRules = validateOrganizationRegistrationDetails({
    organizationType,
    registrationStatus: input.registrationStatus,
    legalStructure: input.legalStructure,
    registrationNumber: input.registrationNumber,
    registrationAuthority: input.registrationAuthority,
    establishmentReference: input.establishmentReference,
    organizationSubtype: input.organizationSubtype,
    description: input.description,
  });
  const countryCode = typeof input.countryCode === 'string' && /^[A-Za-z]{2}$/.test(input.countryCode.trim()) ? input.countryCode.trim().toUpperCase() : 'KE';
  return {
    representativeFirstName: first,
    representativeLastName: last,
    representativeEmail,
    representativePosition: position,
    registrationRelationship: relationship,
    organizationData: {
      displayName,
      organizationType: registrationRules.organizationType,
      registrationStatus: registrationRules.registrationStatus,
      organizationRulesVersion: registrationRules.rulesVersion,
      establishmentReference: registrationRules.establishmentReference,
      organizationSubtype: optional(input.organizationSubtype, 120),
      governanceDescription: optional(input.governanceDescription, 500),
      legalName: optional(input.legalName, 250),
      industrySector: optional(input.industrySector, 120),
      legalStructure: registrationRules.legalStructure,
      registrationNumber: registrationRules.registrationNumber,
      registrationAuthority: registrationRules.registrationAuthority,
      registrationDate,
      contactEmail,
      alternativeEmail,
      contactPhone,
      website,
      description: optional(input.description, 10000),
      countryCode,
      county: optional(input.county, 160),
      city: optional(input.city, 160),
      physicalAddress,
      postalAddress: optional(input.postalAddress, 200),
      postalCode: optional(input.postalCode, 30),
      taxIdentifier: optional(input.taxIdentifier, 100),
    },
  };
}
function optional(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const result = value.trim();
  if (result.length > max) throw new BadRequestException('One or more fields exceed the allowed length.');
  return result;
}
function normalizePhone(value: unknown): string { return typeof value === 'string' ? value.trim().replace(/[\s()-]/g, '') : ''; }
function isPhone(value: string): boolean { return /^\+?[0-9]{9,15}$/.test(value); }
function isEmail(value: string): boolean { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function hashToken(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function evidenceFileSignatureMatches(contentType: string, bytes: Buffer): boolean {
  if (contentType === 'application/pdf') {
    return bytes.subarray(0, 1024).includes(Buffer.from('%PDF-', 'ascii'));
  }
  if (contentType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (contentType === 'image/png') {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  return false;
}

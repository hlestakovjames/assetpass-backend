import { ConflictException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { OrganizationMembershipRole } from '../access-control/entities/organization-membership-role.entity';
import { User, UserApprovalStatus, UserStatus } from '../identity/entities/user.entity';
import { Organization, OrganizationStatus } from './entities/organization.entity';
import { OrganizationMembership } from './entities/organization-membership.entity';
import { OrganizationRole } from '../access-control/entities/organization-role.entity';
import { OrganizationMembershipEvent } from './entities/organization-membership-event.entity';
import {
  OrganizationGovernanceAppointment,
  OrganizationGovernanceAppointmentStatus,
  OrganizationGovernanceAppointmentType,
} from './entities/organization-governance-appointment.entity';
import { OrganizationOnboardingApplication, OrganizationOnboardingStatus } from './entities/organization-onboarding-application.entity';
import { OrganizationOnboardingSession } from './entities/organization-onboarding-session.entity';
import { OrganizationOnboardingEvidence } from './entities/organization-onboarding-evidence.entity';
import { OrganizationOnboardingService } from './organization-onboarding.service';
import { LocationsService } from '../locations/locations.service';
import { OrganizationEvidenceStorageService } from './organization-evidence-storage.service';

describe('OrganizationOnboardingService', () => {
  const application = {
    id: 'application-1',
    representativeFirstName: 'Amina',
    representativeLastName: 'Director',
    representativeEmail: 'amina@example.org',
    representativePosition: 'Director',
    registrationRelationship: 'Director',
    authorityConfirmedAt: new Date(),
    privacyNoticeAcknowledgedAt: new Date(),
    privacyNoticeVersion: '2026-11-09',
    organizationData: {
      displayName: 'Example Foundation',
      organizationType: 'NGO',
      industrySector: 'Community development',
      contactEmail: 'info@example.org',
      contactPhone: '+254700000000',
      physicalAddress: 'Nairobi, Kenya',
      countryCode: 'KE',
    },
    verificationTokenHash: 'hash',
    verificationExpiresAt: new Date(Date.now() + 60_000),
    emailVerifiedAt: null,
    organizationId: null,
    claimedByUserId: null,
    claimedAt: null,
    status: OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION,
    updatedAt: new Date(0),
  };

  function setup() {
    const appRepo = { save: jest.fn(async (value) => ({ ...value, id: value.id ?? 'application-1' })), findOneBy: jest.fn(), find: jest.fn() };
    const orgRepo = { save: jest.fn(async (value) => ({ ...value, id: 'organization-1', status: 'pending_review' })), findOneBy: jest.fn() };
    const membershipQueryBuilder = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
    };
    const membershipRepo = {
      findOneBy: jest.fn(),
      createQueryBuilder: jest.fn().mockReturnValue(membershipQueryBuilder),
      save: jest.fn(async (value) => ({ ...value, id: 'membership-1' })),
    };
    const membershipRoleRepo = { create: jest.fn((value) => value), save: jest.fn(async (value) => ({ ...value, id: 'asset-manager-assignment-1' })), update: jest.fn(), delete: jest.fn() };
    const organizationRoleRepo = { findOneBy: jest.fn().mockResolvedValue({ id: 'asset-manager-role-1', key: 'asset_manager', organizationId: null, isActive: true }) };
    const membershipEventRepo = { create: jest.fn((value) => value), save: jest.fn(async (value) => value) };
    const appointmentRepo = {
      create: jest.fn((value) => value),
      findOneBy: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (value) => ({ ...value, id: 'founding-owner-appointment-1' })),
    };
    const userRepo = { findOneBy: jest.fn(), findOne: jest.fn().mockResolvedValue(null), save: jest.fn(async (value) => value) };
    const auditRepo = { save: jest.fn() };
    const sessionRepo = { create: jest.fn((value) => value), save: jest.fn(async (value) => value), update: jest.fn(), findOneBy: jest.fn().mockResolvedValue({ id: 'session-1', applicationId: 'application-1', revokedAt: null }) };
    const evidenceRepo = { create: jest.fn((value) => value), save: jest.fn(async (value) => ({ ...value })), find: jest.fn().mockResolvedValue([]), findOne: jest.fn(), findOneBy: jest.fn(), count: jest.fn().mockResolvedValue(0) };
    const evidenceStorage = {
      createPresignedUpload: jest.fn().mockReturnValue({ uploadUrl: 'https://storage.example/upload', method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, expiresAt: new Date(Date.now() + 300_000) }),
      createPresignedDownload: jest.fn().mockReturnValue({ downloadUrl: 'https://storage.example/download', expiresAt: new Date(Date.now() + 300_000) }),
      headObject: jest.fn(),
      readObjectPrefix: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.7\\n', 'ascii')),
      readObject: jest.fn().mockResolvedValue(Buffer.alloc(2048, 1)),
      copyObject: jest.fn().mockResolvedValue(undefined),
      deleteObject: jest.fn().mockResolvedValue(undefined),
    };
    const repos = new Map<unknown, unknown>([
      [OrganizationOnboardingApplication, appRepo],
      [OrganizationOnboardingSession, sessionRepo],
      [OrganizationOnboardingEvidence, evidenceRepo],
      [Organization, orgRepo],
      [OrganizationMembership, membershipRepo],
      [OrganizationMembershipRole, membershipRoleRepo],
      [OrganizationRole, organizationRoleRepo],
      [OrganizationMembershipEvent, membershipEventRepo],
      [OrganizationGovernanceAppointment, appointmentRepo],
      [User, userRepo],
      [PlatformAuditLog, auditRepo],
    ]);
    const manager = {
      query: jest.fn(),
      getRepository: jest.fn((entity: unknown) => repos.get(entity)),
    };
    const dataSource = {
      getRepository: jest.fn((entity: unknown) => repos.get(entity)),
      query: jest.fn(),
      transaction: jest.fn(async (callback: (value: EntityManager) => unknown) => callback(manager as unknown as EntityManager)),
    };
    const fileSecurity = { scanBuffer: jest.fn().mockResolvedValue({ status: 'clean', engine: 'ClamAV', engineVersion: 'ClamAV 1.4.3/28234', scannedAt: new Date().toISOString(), signature: null }) };
    const email = { sendOrganizationOnboardingVerificationEmail: jest.fn().mockResolvedValue(undefined), sendOrganizationClaimInvitationEmail: jest.fn().mockResolvedValue(undefined) };
    const locations = { resolveSelection: jest.fn(async (_manager: unknown, input: { countryCode?: string; countryName?: string; county?: string; city?: string }) => ({ countryCode: input.countryCode ?? 'KE', countryName: input.countryName ?? 'Kenya', regionId: input.county ? 'region-1' : null, cityId: input.city ? 'city-1' : null, county: input.county ?? null, city: input.city ?? null })) };
    const service = new OrganizationOnboardingService(
      dataSource as unknown as DataSource,
      appRepo as never,
      evidenceRepo as never,
      evidenceStorage as unknown as OrganizationEvidenceStorageService,
      fileSecurity as never,
      email as never,
      locations as unknown as LocationsService,
    );
    return { service, manager, repos, appRepo, orgRepo, membershipRepo, membershipQueryBuilder, membershipRoleRepo, organizationRoleRepo, appointmentRepo, userRepo, auditRepo, sessionRepo, evidenceRepo, evidenceStorage, fileSecurity, dataSource, email, locations };
  }

  it('preserves the organization onboarding steps and keeps the application pending until representative email verification', async () => {
    const { service, appRepo, email, repos, dataSource, orgRepo, sessionRepo } = setup();
    const result = await service.submit({
      representativeFirstName: 'Amina',
      representativeLastName: 'Director',
      representativeEmail: 'amina@example.org',
      representativePosition: 'Director',
      registrationRelationship: 'Director',
      authorityConfirmation: 'yes',
      privacyNoticeAcknowledged: true,
      organizationDisplayName: 'Example Foundation',
      organizationType: 'NGO',
      registrationStatus: 'not_registered',
      contactEmail: 'info@example.org',
      contactPhone: '+254700000000',
      physicalAddress: 'Nairobi, Kenya',
    }, 'assetpass_app');
    expect(result.status).toBe(OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION);
    expect(result.organizationId).toBe('organization-1');
    expect(result.onboardingSessionToken).toEqual(expect.any(String));
    expect(result.onboardingSessionExpiresAt).toEqual(expect.any(Date));
    expect(appRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      representativeEmail: 'amina@example.org',
      status: OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION,
      organizationId: 'organization-1',
    }));
    expect(orgRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      displayName: 'Example Foundation', status: OrganizationStatus.PENDING_REVIEW,
    }));
    expect(sessionRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      applicationId: 'application-1', tokenHash: expect.any(String), scopes: ['application.read', 'application.evidence.upload'],
    }));
    expect(email.sendOrganizationOnboardingVerificationEmail).toHaveBeenCalledWith(
      'amina@example.org', 'Amina', expect.any(String), undefined,
    );
    expect(repos.get(User)).toBeDefined();
    expect((repos.get(User) as { findOneBy: jest.Mock }).findOneBy).not.toHaveBeenCalled();
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('keeps the organization application pending when required verification email delivery fails', async () => {
    const { service, email } = setup();
    email.sendOrganizationOnboardingVerificationEmail.mockRejectedValue(new Error('mail unavailable'));
    const result = await service.submit({
      representativeFirstName: 'Amina',
      representativeLastName: 'Director',
      representativeEmail: 'amina@example.org',
      representativePosition: 'Director',
      registrationRelationship: 'Director',
      authorityConfirmation: 'yes',
      privacyNoticeAcknowledged: true,
      organizationDisplayName: 'Example Foundation',
      organizationType: 'NGO',
      registrationStatus: 'not_registered',
      contactEmail: 'info@example.org',
      contactPhone: '+254700000000',
      physicalAddress: 'Nairobi, Kenya',
    });
    expect(result.status).toBe(OrganizationOnboardingStatus.PENDING_EMAIL_VERIFICATION);
    expect(result.verificationEmailSent).toBe(false);
    expect(result.message).toContain('not yet submitted for review');
  });

  it('grants only Marketplace organisation access and stores separate terms/participation consent', async () => {
    const { service, appRepo, manager } = setup();
    const result = await service.submit({
      representativeFirstName: 'Amina',
      representativeLastName: 'Director',
      representativeEmail: 'amina@example.org',
      representativePosition: 'Director',
      registrationRelationship: 'Director',
      authorityConfirmation: 'yes',
      privacyNoticeAcknowledged: true,
      marketplaceTermsAccepted: true,
      marketplaceParticipationAccepted: true,
      organizationDisplayName: 'Example Foundation',
      organizationType: 'NGO',
      registrationStatus: 'not_registered',
      contactEmail: 'info@example.org',
      contactPhone: '+254700000000',
      physicalAddress: 'Nairobi, Kenya',
    }, 'marketplace');

    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO organization_application_entitlements'),
      ['organization-1', 'marketplace', 'marketplace_organization_onboarding'],
    );
    expect(appRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      sourceApplication: 'marketplace',
      privacyNoticeVersion: '2026-11-28',
      marketplaceTermsAcceptedAt: expect.any(Date),
      marketplaceTermsVersion: '2026-11-28.v1',
      marketplaceParticipationAcknowledgedAt: expect.any(Date),
      marketplaceConsentVersion: '2026-11-28.v1',
    }));
    expect(result.organizationId).toBe('organization-1');
  });

  it('rejects Marketplace organisation submission without Marketplace terms acceptance', async () => {
    const { service, dataSource } = setup();
    await expect(service.submit({
      representativeFirstName: 'Amina',
      representativeLastName: 'Director',
      representativeEmail: 'amina@example.org',
      representativePosition: 'Director',
      registrationRelationship: 'Director',
      authorityConfirmation: 'yes',
      privacyNoticeAcknowledged: true,
      marketplaceTermsAccepted: false,
      marketplaceParticipationAccepted: true,
      organizationDisplayName: 'Example Foundation',
      organizationType: 'NGO',
      registrationStatus: 'not_registered',
      contactEmail: 'info@example.org',
      contactPhone: '+254700000000',
      physicalAddress: 'Nairobi, Kenya',
    }, 'marketplace')).rejects.toThrow('Accept the Marketplace terms of service');
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects Marketplace organisation submission without explicit participation acknowledgement', async () => {
    const { service, dataSource } = setup();
    await expect(service.submit({
      representativeFirstName: 'Amina',
      representativeLastName: 'Director',
      representativeEmail: 'amina@example.org',
      representativePosition: 'Director',
      registrationRelationship: 'Director',
      authorityConfirmation: 'yes',
      privacyNoticeAcknowledged: true,
      marketplaceTermsAccepted: true,
      marketplaceParticipationAccepted: false,
      organizationDisplayName: 'Example Foundation',
      organizationType: 'NGO',
      registrationStatus: 'not_registered',
      contactEmail: 'info@example.org',
      contactPhone: '+254700000000',
      physicalAddress: 'Nairobi, Kenya',
    }, 'marketplace')).rejects.toThrow('Confirm Marketplace organisation participation');
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects email verification tokens that do not resolve to a pending application', async () => {
    const { service, manager, orgRepo } = setup();
    manager.query.mockResolvedValue([]);
    await expect(service.verify('v'.repeat(43))).rejects.toThrow('This organisation verification link is invalid or has expired.');
    expect(orgRepo.save).not.toHaveBeenCalled();
  });

  it('verifies the representative email and moves the application into organisation review without recreating the organisation', async () => {
    const { service, manager, appRepo, orgRepo, sessionRepo } = setup();
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({
      ...application,
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      organizationId: 'organization-1',
      emailVerifiedAt: null,
    });
    const result = await service.verify('v'.repeat(43));
    expect(orgRepo.save).not.toHaveBeenCalled();
    expect(appRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      organizationId: 'organization-1',
      emailVerifiedAt: expect.any(Date),
    }));
    expect(result.status).toBe(OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW);
    expect(result.message).toContain('entered the Platform Administration review process');
    expect(sessionRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      applicationId: 'application-1', tokenHash: expect.any(String), scopes: ['application.read', 'application.evidence.upload'],
    }));
  });

  it('activates an existing eligible central identity when the representative verifies the same email', async () => {
    const { service, manager, appRepo, userRepo } = setup();
    const representative = {
      id: 'user-1',
      email: 'amina@example.org',
      status: UserStatus.INACTIVE,
      approvalStatus: UserApprovalStatus.PENDING_REVIEW,
      emailVerifiedAt: null,
      emailVerificationRequired: false,
      deactivatedAt: null,
    };
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({ ...application, organizationId: 'organization-1' });
    userRepo.findOne.mockResolvedValue(representative);

    await service.verify('v'.repeat(43));

    expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      id: 'user-1',
      status: UserStatus.ACTIVE,
      approvalStatus: UserApprovalStatus.APPROVED,
      emailVerifiedAt: expect.any(Date),
    }));
  });

  it('keeps legacy pending-email applications compatible with mandatory representative verification', async () => {
    const { service, manager, appRepo, orgRepo, sessionRepo } = setup();
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({ ...application });
    const result = await service.verify('v'.repeat(43));
    expect(orgRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      displayName: 'Example Foundation',
      status: 'pending_review',
      createdByUserId: null,
    }));
    expect(appRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      organizationId: 'organization-1',
      emailVerifiedAt: expect.any(Date),
    }));
    expect(result.organizationId).toBe('organization-1');
    expect(result.onboardingSessionToken).toEqual(expect.any(String));
    expect(result.onboardingSessionExpiresAt).toEqual(expect.any(Date));
    expect(sessionRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      applicationId: 'application-1', tokenHash: expect.any(String), scopes: ['application.read', 'application.evidence.upload'],
      expiresAt: expect.any(Date), revokedAt: null,
    }));
  });

  it('requires an active account with the matching representative email and valid claim code', async () => {
    const { service, manager, dataSource, appRepo, userRepo, orgRepo, membershipRepo } = setup();
    dataSource.query.mockResolvedValue([{ organizationId: 'organization-1' }]);
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({ ...application, status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW, organizationId: 'organization-1', emailVerifiedAt: new Date() });
    userRepo.findOneBy.mockResolvedValue({ id: 'user-1', email: 'other@example.org', emailVerifiedAt: null, status: 'active', approvalStatus: 'approved' });
    dataSource.query.mockResolvedValue([{ organizationId: 'organization-1' }]);
    await expect(service.claimWithToken('user-1', 'c'.repeat(43))).rejects.toBeInstanceOf(ConflictException);
    expect(orgRepo.findOneBy).not.toHaveBeenCalled();
    expect(membershipRepo.save).not.toHaveBeenCalled();
  });

  it('appoints the verified representative as Founding Owner and assigns the initial Asset Manager operational role', async () => {
    const { service, manager, dataSource, appRepo, userRepo, orgRepo, membershipRepo, membershipRoleRepo, organizationRoleRepo, appointmentRepo, auditRepo } = setup();
    dataSource.query.mockResolvedValue([{ organizationId: 'organization-1' }]);
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({ ...application, status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW, organizationId: 'organization-1', emailVerifiedAt: new Date() });
    userRepo.findOneBy.mockResolvedValue({ id: 'user-1', email: 'amina@example.org', emailVerifiedAt: new Date(), status: 'active', approvalStatus: 'approved' });
    orgRepo.findOneBy.mockResolvedValue({ id: 'organization-1', status: 'active' });
    membershipRepo.findOneBy.mockResolvedValue(null);
    const result = await service.claimWithToken('user-1', 'c'.repeat(43));
    expect(membershipRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: 'organization-1', userId: 'user-1', status: 'active',
    }));
    expect(appointmentRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: 'organization-1',
      userId: 'user-1',
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
      appointedByUserId: null,
      reason: expect.stringContaining('platform approval'),
    }));
    expect(organizationRoleRepo.findOneBy).toHaveBeenCalledWith({ organizationId: expect.anything(), key: 'asset_manager', isActive: true });
    expect(membershipRoleRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      membershipId: 'membership-1', roleId: 'asset-manager-role-1', assignedByUserId: 'user-1', revokedAt: null,
    }));
    expect(membershipRoleRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      membershipId: 'membership-1', roleId: 'asset-manager-role-1', assignedByUserId: 'user-1',
    }));
    expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'organization.operational_role.assigned', entityType: 'organization_membership_role',
    }));
    expect(appRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      status: OrganizationOnboardingStatus.CLAIMED, claimedByUserId: 'user-1',
    }));
    expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'organization.onboarding.claimed', actorUserId: 'user-1',
    }));
    expect(result.status).toBe('active');
  });
  it('refuses an initial claim when an active Founding Owner already exists', async () => {
    const { service, manager, dataSource, appRepo, userRepo, orgRepo, membershipRepo, appointmentRepo, membershipRoleRepo } = setup();
    dataSource.query.mockResolvedValue([{ organizationId: 'organization-1' }]);
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({
      ...application,
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      organizationId: 'organization-1',
      emailVerifiedAt: new Date(),
      claimTokenHash: 'hash',
    });
    userRepo.findOneBy.mockResolvedValue({
      id: 'user-1', email: 'amina@example.org', emailVerifiedAt: new Date(), status: 'active', approvalStatus: 'approved',
    });
    orgRepo.findOneBy.mockResolvedValue({ id: 'organization-1', status: 'active' });
    membershipRepo.findOneBy.mockResolvedValue(null);
    appointmentRepo.findOneBy.mockResolvedValue({
      id: 'existing-founding-owner', organizationId: 'organization-1', userId: 'prior-owner',
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
    });

    await expect(service.claimWithToken('user-1', 'c'.repeat(43))).rejects.toBeInstanceOf(ConflictException);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(membershipRepo.save).toHaveBeenCalled();
    expect(membershipRoleRepo.save).toHaveBeenCalled();
    expect(appointmentRepo.save).not.toHaveBeenCalled();
    expect(appRepo.save).not.toHaveBeenCalled();
  });

  it('fails the organization claim atomically when the system Asset Manager role is unavailable', async () => {
    const { service, manager, dataSource, appRepo, userRepo, orgRepo, membershipRepo, organizationRoleRepo, appointmentRepo } = setup();
    dataSource.query.mockResolvedValue([{ organizationId: 'organization-1' }]);
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({
      ...application,
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      organizationId: 'organization-1',
      emailVerifiedAt: new Date(),
    });
    userRepo.findOneBy.mockResolvedValue({
      id: 'user-1',
      email: 'amina@example.org',
      emailVerifiedAt: new Date(),
      status: 'active',
      approvalStatus: 'approved',
    });
    orgRepo.findOneBy.mockResolvedValue({ id: 'organization-1', status: 'active' });
    membershipRepo.findOneBy.mockResolvedValue(null);
    organizationRoleRepo.findOneBy.mockResolvedValue(null);

    await expect(service.claimWithToken('user-1', 'c'.repeat(43))).rejects.toBeInstanceOf(ConflictException);

    expect(organizationRoleRepo.findOneBy).toHaveBeenCalledWith({
      organizationId: expect.anything(), key: 'asset_manager', isActive: true,
    });
    expect(appointmentRepo.save).not.toHaveBeenCalled();
    expect(appRepo.save).not.toHaveBeenCalled();
  });

  it('preserves the original joined_at, revokes old grants and assigns the initial Asset Manager role when a removed membership rejoins through claim', async () => {
    const { service, manager, dataSource, appRepo, userRepo, orgRepo, membershipQueryBuilder, membershipRoleRepo, organizationRoleRepo, appointmentRepo, auditRepo, repos } = setup();
    const firstJoinedAt = new Date('2023-09-14T00:00:00.000Z');
    dataSource.query.mockResolvedValue([{ organizationId: 'organization-1' }]);
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({
      ...application,
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      organizationId: 'organization-1',
      emailVerifiedAt: new Date(),
    });
    userRepo.findOneBy.mockResolvedValue({
      id: 'user-1',
      email: 'amina@example.org',
      emailVerifiedAt: new Date(),
      status: 'active',
      approvalStatus: 'approved',
    });
    orgRepo.findOneBy.mockResolvedValue({ id: 'organization-1', status: 'active' });
    const removedMembership = {
      id: 'membership-1',
      organizationId: 'organization-1',
      userId: 'user-1',
      status: 'removed',
      joinedAt: firstJoinedAt,
    };
    membershipQueryBuilder.getOne.mockResolvedValue(removedMembership);

    const result = await service.claimWithToken('user-1', 'c'.repeat(43));

    expect(result.membershipId).toBe('membership-1');
    expect(removedMembership.joinedAt).toEqual(firstJoinedAt);
    expect(membershipRoleRepo.update).toHaveBeenCalledWith(
      { membershipId: 'membership-1', revokedAt: expect.anything() },
      expect.objectContaining({
        revokedAt: expect.any(Date),
        revokedByUserId: 'user-1',
        revocationReason: expect.stringContaining('rejoin'),
      }),
    );
    expect(membershipRoleRepo.delete).not.toHaveBeenCalled();
    expect(organizationRoleRepo.findOneBy).toHaveBeenCalledWith({ organizationId: expect.anything(), key: 'asset_manager', isActive: true });
    expect(membershipRoleRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      membershipId: 'membership-1', roleId: 'asset-manager-role-1', assignedByUserId: 'user-1',
    }));
    expect(appointmentRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: 'organization-1',
      userId: 'user-1',
      appointmentType: OrganizationGovernanceAppointmentType.FOUNDING_OWNER,
      status: OrganizationGovernanceAppointmentStatus.ACTIVE,
    }));
    expect((repos.get(OrganizationMembershipEvent) as { save: jest.Mock }).save).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: 'membership-1',
        eventType: 'membership_rejoined',
        previousStatus: 'removed',
        newStatus: 'active',
      }),
    );
    expect(auditRepo.save).toHaveBeenCalled();
  });

  it('returns only the application details needed by its restricted representative session', async () => {
    const { service, appRepo, orgRepo } = setup();
    appRepo.findOneBy.mockResolvedValue({
      ...application,
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      organizationId: 'organization-1',
    });
    orgRepo.findOneBy.mockResolvedValue({
      id: 'organization-1',
      displayName: 'Example Foundation',
      status: OrganizationStatus.PENDING_REVIEW,
      decisionNote: null,
    });
    const result = await service.getOnboardingSession('application-1');
    expect(result).toEqual(expect.objectContaining({
      applicationId: 'application-1',
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      representative: { firstName: 'Amina', lastName: 'Director', email: 'amina@example.org' },
      organization: expect.objectContaining({ id: 'organization-1', displayName: 'Example Foundation' }),
    }));
    expect(result).not.toHaveProperty('organizationData');
    expect(result).not.toHaveProperty('verificationTokenHash');
    expect(result).not.toHaveProperty('claimTokenHash');
  });

  it('creates a short-lived upload URL for an application-scoped evidence file', async () => {
    const { service, appRepo, evidenceRepo, evidenceStorage } = setup();
    appRepo.findOneBy.mockResolvedValue({
      ...application, organizationId: 'organization-1', status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
      organizationData: { ...application.organizationData, registrationStatus: 'registered' },
    });
    const result = await service.createEvidenceUpload('application-1', {
      evidenceType: 'registration_certificate', originalFileName: 'registration.pdf',
      contentType: 'application/pdf', fileSizeBytes: 2048,
    });
    expect(result).toMatchObject({ evidenceId: expect.any(String), uploadUrl: 'https://storage.example/upload', method: 'PUT' });
    expect(evidenceStorage.createPresignedUpload).toHaveBeenCalledWith(
      expect.stringContaining('organization-onboarding/pending/application-1/'),
      'application/pdf', 2048, expect.objectContaining({ applicationId: 'application-1', evidenceType: 'registration_certificate' }),
    );
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      applicationId: 'application-1', evidenceType: 'registration_certificate',
      uploadStatus: 'pending_upload', scanStatus: 'pending', reviewStatus: 'pending_review',
    }));
  });

  it('rejects representative-authority uploads while retaining other organisation document uploads', async () => {
    const { service, appRepo, evidenceStorage } = setup();
    appRepo.findOneBy.mockResolvedValue({ ...application, organizationId: 'organization-1', status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW });
    await expect(service.createEvidenceUpload('application-1', {
      evidenceType: 'representative_authority', originalFileName: 'appointment.pdf', contentType: 'application/pdf', fileSizeBytes: 2048,
    })).rejects.toThrow('Representative-authority evidence uploads are not part of organisation onboarding.');
    expect(evidenceStorage.createPresignedUpload).not.toHaveBeenCalled();
  });

  it('rejects unsupported evidence media types and oversized files before requesting storage URLs', async () => {
    const { service, appRepo, evidenceStorage } = setup();
    appRepo.findOneBy.mockResolvedValue({ ...application, organizationId: 'organization-1', status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW });
    await expect(service.createEvidenceUpload('application-1', {
      evidenceType: 'registration_certificate', originalFileName: 'bad.exe', contentType: 'application/x-msdownload', fileSizeBytes: 1024,
    })).rejects.toThrow('Evidence files must be PDF, JPEG or PNG.');
    await expect(service.createEvidenceUpload('application-1', {
      evidenceType: 'registration_certificate', originalFileName: 'large.pdf', contentType: 'application/pdf', fileSizeBytes: 10 * 1024 * 1024 + 1,
    })).rejects.toThrow('Evidence files must be between 1 byte and 10 MB.');
    expect(evidenceStorage.createPresignedUpload).not.toHaveBeenCalled();
  });

  it('marks evidence uploaded only after private object metadata and size are verified', async () => {
    const { service, evidenceRepo, evidenceStorage } = setup();
    evidenceRepo.findOneBy.mockResolvedValue({
      id: 'evidence-1', applicationId: 'application-1', evidenceType: 'registration_certificate',
      objectKey: 'organization-onboarding/pending/application-1/evidence-1', contentType: 'application/pdf',
      fileSizeBytes: 2048, uploadStatus: 'pending_upload', uploadedAt: null,
    });
    evidenceStorage.headObject.mockResolvedValue({
      contentLength: 2048, contentType: 'application/pdf',
      metadata: { applicationId: 'application-1', evidenceId: 'evidence-1', evidenceType: 'registration_certificate' },
    });
    const result = await service.completeEvidenceUpload('application-1', 'evidence-1');
    expect(result).toMatchObject({ evidenceId: 'evidence-1', uploadStatus: 'uploaded', alreadyCompleted: false });
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ uploadStatus: 'uploaded', uploadedAt: expect.any(Date) }));
    expect(evidenceStorage.readObjectPrefix).toHaveBeenCalledWith('organization-onboarding/pending/application-1/evidence-1');
    expect(evidenceStorage.copyObject).toHaveBeenCalledWith(
      'organization-onboarding/pending/application-1/evidence-1',
      expect.stringContaining('organization-onboarding/immutable/application-1/evidence-1/'),
    );
    expect(evidenceStorage.deleteObject).toHaveBeenCalledWith('organization-onboarding/pending/application-1/evidence-1');
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      objectKey: expect.stringContaining('organization-onboarding/immutable/application-1/evidence-1/'),
    }));
  });

  it('blocks infected evidence and never marks it uploaded', async () => {
    const { service, evidenceRepo, evidenceStorage, fileSecurity } = setup();
    evidenceRepo.findOneBy.mockResolvedValue({
      id: 'evidence-malware', applicationId: 'application-1', evidenceType: 'registration_certificate',
      objectKey: 'organization-onboarding/pending/application-1/evidence-malware', contentType: 'application/pdf',
      originalFileName: 'registration.pdf', fileSizeBytes: 2048, uploadStatus: 'pending_upload', uploadedAt: null,
    });
    evidenceStorage.headObject.mockResolvedValue({
      contentLength: 2048, contentType: 'application/pdf',
      metadata: { applicationId: 'application-1', evidenceId: 'evidence-malware', evidenceType: 'registration_certificate' },
    });
    fileSecurity.scanBuffer.mockResolvedValue({
      status: 'infected', engine: 'ClamAV', engineVersion: 'ClamAV 1.4.3/28234',
      scannedAt: new Date().toISOString(), signature: 'Eicar-Test-Signature',
    });
    await expect(service.completeEvidenceUpload('application-1', 'evidence-malware'))
      .rejects.toThrow('blocked by AssetPass security scanning');
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      uploadStatus: 'failed', scanStatus: 'infected', scanSignature: 'Eicar-Test-Signature', sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
  });

  it('keeps evidence quarantined when the scanner is unavailable and allows retry', async () => {
    const { service, evidenceRepo, evidenceStorage, fileSecurity } = setup();
    evidenceRepo.findOneBy.mockResolvedValue({
      id: 'evidence-retry', applicationId: 'application-1', evidenceType: 'registration_certificate',
      objectKey: 'organization-onboarding/pending/application-1/evidence-retry', contentType: 'application/pdf',
      originalFileName: 'registration.pdf', fileSizeBytes: 2048, uploadStatus: 'pending_upload', uploadedAt: null,
    });
    evidenceStorage.headObject.mockResolvedValue({
      contentLength: 2048, contentType: 'application/pdf',
      metadata: { applicationId: 'application-1', evidenceId: 'evidence-retry', evidenceType: 'registration_certificate' },
    });
    fileSecurity.scanBuffer.mockRejectedValue(new Error('scanner unavailable'));
    await expect(service.completeEvidenceUpload('application-1', 'evidence-retry'))
      .rejects.toThrow('security scan did not complete');
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      uploadStatus: 'pending_upload', scanStatus: 'error', objectKey: expect.stringContaining('organization-onboarding/immutable/'),
    }));
  });

  it('rescans legacy evidence before allowing it to be downloaded or reviewed', async () => {
    const { service, appRepo, evidenceRepo, evidenceStorage, fileSecurity } = setup();
    appRepo.find.mockResolvedValue([{ ...application, organizationId: 'organization-1' }]);
    evidenceRepo.findOneBy.mockResolvedValue({
      id: 'legacy-evidence', applicationId: 'application-1', evidenceType: 'registration_certificate',
      objectKey: 'organization-onboarding/immutable/application-1/legacy-evidence/version-1',
      contentType: 'application/pdf', originalFileName: 'registration.pdf', fileSizeBytes: 2048,
      uploadStatus: 'uploaded', scanStatus: 'unscanned',
    });
    const result = await service.rescanEvidence('organization-1', 'legacy-evidence', 'reviewer-1');
    expect(result).toMatchObject({ uploadStatus: 'uploaded', scanStatus: 'clean' });
    expect(evidenceStorage.readObject).toHaveBeenCalledWith(
      'organization-onboarding/immutable/application-1/legacy-evidence/version-1', 'application/pdf', 'registration.pdf', 2048,
    );
    expect(fileSecurity.scanBuffer).toHaveBeenCalled();
  });

  it('deletes and marks an evidence object failed when file bytes do not match the declared content type', async () => {
    const { service, evidenceRepo, evidenceStorage } = setup();
    evidenceRepo.findOneBy.mockResolvedValue({
      id: 'evidence-3', applicationId: 'application-1', evidenceType: 'registration_certificate',
      objectKey: 'organization-onboarding/pending/application-1/evidence-3', contentType: 'image/png',
      fileSizeBytes: 2048, uploadStatus: 'pending_upload', uploadedAt: null,
    });
    evidenceStorage.headObject.mockResolvedValue({
      contentLength: 2048, contentType: 'image/png',
      metadata: { applicationId: 'application-1', evidenceId: 'evidence-3', evidenceType: 'registration_certificate' },
    });
    evidenceStorage.readObjectPrefix.mockResolvedValue(Buffer.from('%PDF-1.7\\n', 'ascii'));

    await expect(service.completeEvidenceUpload('application-1', 'evidence-3'))
      .rejects.toThrow('The uploaded evidence file did not match the authorized upload request.');
    expect(evidenceStorage.deleteObject).toHaveBeenCalledWith('organization-onboarding/pending/application-1/evidence-3');
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ uploadStatus: 'failed' }));
  });

  it('deletes and marks an evidence object failed when uploaded metadata does not match', async () => {
    const { service, evidenceRepo, evidenceStorage } = setup();
    evidenceRepo.findOneBy.mockResolvedValue({
      id: 'evidence-2', applicationId: 'application-1', evidenceType: 'representative_authority',
      objectKey: 'organization-onboarding/pending/application-1/evidence-2', contentType: 'application/pdf',
      fileSizeBytes: 2048, uploadStatus: 'pending_upload', uploadedAt: null,
    });
    evidenceStorage.headObject.mockResolvedValue({
      contentLength: 100, contentType: 'application/pdf',
      metadata: { applicationId: 'application-1', evidenceId: 'evidence-2', evidenceType: 'representative_authority' },
    });
    await expect(service.completeEvidenceUpload('application-1', 'evidence-2')).rejects.toThrow('The uploaded evidence file did not match the authorized upload request.');
    expect(evidenceStorage.deleteObject).toHaveBeenCalledWith('organization-onboarding/pending/application-1/evidence-2');
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ uploadStatus: 'failed' }));
  });
  it('issues a private reviewer download URL only for uploaded evidence and records the reviewer', async () => {
    const { service, appRepo, evidenceRepo, evidenceStorage, auditRepo } = setup();
    appRepo.find.mockResolvedValue([{ ...application, organizationId: 'organization-1' }]);
    evidenceRepo.findOneBy.mockResolvedValue({
      id: 'evidence-1', applicationId: 'application-1', evidenceType: 'registration_certificate',
      objectKey: 'organization-onboarding/immutable/application-1/evidence-1', contentType: 'application/pdf',
      originalFileName: 'registration.pdf', uploadStatus: 'uploaded', scanStatus: 'clean',
    });
    const result = await service.createEvidenceDownloadUrl('organization-1', 'evidence-1', 'reviewer-1');
    expect(result.downloadUrl).toBe('https://storage.example/download');
    expect(evidenceStorage.createPresignedDownload).toHaveBeenCalledWith(
      'organization-onboarding/immutable/application-1/evidence-1', 'application/pdf', 'registration.pdf', 300,
    );
    expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 'reviewer-1' }));
  });

  it('forwards the grant-bounded expiry when preparing a private evidence download', async () => {
    const { service, appRepo, evidenceRepo, evidenceStorage } = setup();
    appRepo.find.mockResolvedValue([{ ...application, organizationId: 'organization-1' }]);
    evidenceRepo.findOneBy.mockResolvedValue({
      id: 'evidence-1', applicationId: 'application-1', evidenceType: 'registration_certificate',
      objectKey: 'organization-onboarding/immutable/application-1/evidence-1', contentType: 'application/pdf',
      originalFileName: 'registration.pdf', uploadStatus: 'uploaded',
    });
    await service.createEvidenceDownloadUrl('organization-1', 'evidence-1', 'reviewer-1', 23);
    expect(evidenceStorage.createPresignedDownload).toHaveBeenCalledWith(
      'organization-onboarding/immutable/application-1/evidence-1', 'application/pdf', 'registration.pdf', 23,
    );
  });

  it('records an attributable evidence decision and reviewer note atomically', async () => {
    const { service, appRepo, evidenceRepo, auditRepo, dataSource } = setup();
    appRepo.find.mockResolvedValue([{ ...application, organizationId: 'organization-1' }]);
    evidenceRepo.findOne.mockResolvedValue({
      id: 'evidence-1', applicationId: 'application-1', evidenceType: 'registration_certificate',
      originalFileName: 'registration.pdf', uploadStatus: 'uploaded', scanStatus: 'clean', reviewStatus: 'pending_review',
      reviewedAt: null, reviewedByUserId: null, reviewerNotes: null,
    });
    const result = await service.reviewEvidence('organization-1', 'evidence-1', 'reviewer-1', 'rejected', 'Certificate is not legible.');
    expect(dataSource.transaction).toHaveBeenCalled();
    expect(result).toMatchObject({ reviewStatus: 'rejected', reviewerNotes: 'Certificate is not legible.' });
    expect(evidenceRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      reviewStatus: 'rejected', reviewedByUserId: 'reviewer-1', reviewerNotes: 'Certificate is not legible.',
    }));
    expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 'reviewer-1', action: 'organization.onboarding.evidence.rejected' }));
  });

  it('requires a reason when rejecting evidence', async () => {
    const { service, appRepo, dataSource } = setup();
    appRepo.find.mockResolvedValue([{ ...application, organizationId: 'organization-1' }]);
    await expect(service.reviewEvidence('organization-1', 'evidence-1', 'reviewer-1', 'rejected')).rejects.toThrow('A rejection reason is required');
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('blocks organisation approval until every required evidence type is accepted', async () => {
    const { service, appRepo, evidenceRepo } = setup();
    appRepo.find.mockResolvedValue([{
      ...application, organizationId: 'organization-1', organizationData: { registrationStatus: 'registered' },
    }]);
    evidenceRepo.find.mockResolvedValue([]);
    await expect(service.assertRequiredEvidenceAccepted('organization-1')).rejects.toThrow('registration_certificate');
    evidenceRepo.find.mockResolvedValue([{ evidenceType: 'registration_certificate', uploadStatus: 'uploaded', scanStatus: 'clean', reviewStatus: 'accepted' }]);
    await expect(service.assertRequiredEvidenceAccepted('organization-1')).resolves.toBeUndefined();
  });
  it('closes a restricted onboarding session without affecting an AssetPass account', async () => {
    const { service, sessionRepo } = setup();
    await expect(service.closeOnboardingSession('session-1')).resolves.toEqual({ closed: true });
    expect(sessionRepo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'session-1', revokedAt: expect.any(Date) }));
  });

  it('issues a one-time claim invitation only for an approved organisation application', async () => {
    const { service, manager, appRepo, email } = setup();
    manager.query.mockResolvedValue([{ id: application.id }]);
    appRepo.findOneBy.mockResolvedValue({
      ...application,
      organizationId: 'organization-1',
      status: OrganizationOnboardingStatus.SUBMITTED_FOR_REVIEW,
    });
    const result = await service.issueClaimInvitation('organization-1', 'reviewer-1');
    expect(result).toEqual({ invitationIssued: true, emailSent: true });
    expect(appRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      claimTokenHash: expect.any(String),
      claimTokenIssuedAt: expect.any(Date),
      claimTokenExpiresAt: expect.any(Date),
    }));
    expect(email.sendOrganizationClaimInvitationEmail).toHaveBeenCalledWith(
      'amina@example.org', 'Amina', 'Example Foundation', expect.any(String),
    );
  });

  it('rejects invalid or expired claim tokens before opening a claim transaction', async () => {
    const { service, dataSource } = setup();
    dataSource.query.mockResolvedValue([]);
    await expect(service.claimWithToken('user-1', 'x'.repeat(43))).rejects.toThrow(
      'This organisation claim code is invalid or has expired.',
    );
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

});

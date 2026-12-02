import { RegistrationService } from './registration.service';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationMembership } from '../organizations/entities/organization-membership.entity';
import { UserProfile } from '../identity/entities/user-profile.entity';
import { UserConsent } from '../identity/entities/user-consent.entity';
import { User, UserApprovalStatus, UserStatus } from '../identity/entities/user.entity';
import { EmailVerification } from './email-verification.entity';
import { LocationsService } from '../locations/locations.service';

jest.mock('argon2', () => ({ hash: jest.fn().mockResolvedValue('hashed-password') }));

describe('RegistrationService email-verification registration', () => {
  const makeService = () => {
    const makeRepo = () => ({
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ ...value, id: value.id ?? 'record-1' })),
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(),
    });
    const repositories = new Map<unknown, ReturnType<typeof makeRepo>>([
      [User, makeRepo()],
      [UserProfile, makeRepo()],
      [UserConsent, makeRepo()],
      [Organization, makeRepo()],
      [OrganizationMembership, makeRepo()],
      [PlatformAuditLog, makeRepo()],
      [EmailVerification, makeRepo()],
    ]);
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: jest.fn((entity) => repositories.get(entity)!),
    };
    const dataSource = {
      transaction: jest.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)),
    };
    const email = { sendVerificationEmail: jest.fn().mockResolvedValue(undefined) };
    const locations = { resolveSelection: jest.fn(async (_manager: unknown, input: { countryCode?: string; countryName?: string; county?: string; city?: string }) => ({ countryCode: input.countryCode ?? 'KE', countryName: input.countryName ?? 'Kenya', regionId: input.county ? 'region-1' : null, cityId: input.city ? 'city-1' : null, county: input.county ?? null, city: input.city ?? null })) };
    const service = new RegistrationService(
      repositories.get(User) as never,
      repositories.get(EmailVerification) as never,
      dataSource as never,
      email as never,
      locations as unknown as LocationsService,
    );
    return { service, repositories, manager, dataSource, email };
  };

  it('creates an inactive account with a verification token and sends the verification email', async () => {
    const { service, repositories, email } = makeService();
    const userRepo = repositories.get(User)!;
    const profileRepo = repositories.get(UserProfile)!;
    const auditRepo = repositories.get(PlatformAuditLog)!;
    const verificationRepo = repositories.get(EmailVerification)!;
    const consentRepo = repositories.get(UserConsent)!;

    const result = await service.register({
      accountType: 'individual',
      firstName: 'New',
      middleName: 'AssetPass',
      lastName: 'User',
      email: 'new.user@example.com',
      password: 'a-secure-password-123',
      phoneNumber: '+254712345678',
      countryCode: 'KE',
      termsAccepted: true,
      privacyNoticeAcknowledged: true,
    }, 'assetpass_app');

    expect(userRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      fullName: 'New AssetPass User',
      status: UserStatus.INACTIVE,
      approvalStatus: UserApprovalStatus.APPROVED,
      emailVerifiedAt: null,
      emailVerificationRequired: true,
      approvalReviewedByUserId: null,
      approvalReviewedAt: null,
      approvalNote: null,
    }));
    expect(profileRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      firstName: 'New',
      middleName: 'AssetPass',
      lastName: 'User',
      phoneNumber: '+254712345678',
    }));
    expect(verificationRepo.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'record-1', tokenHash: expect.any(String), expiresAt: expect.any(Date), usedAt: null }));
    expect(consentRepo.save).toHaveBeenCalledWith([
      expect.objectContaining({ userId: 'record-1', consentType: 'terms_of_service', version: '2026-11-09', acceptedAt: expect.any(Date) }),
      expect.objectContaining({ userId: 'record-1', consentType: 'privacy_notice', version: '2026-11-09', acceptedAt: expect.any(Date) }),
    ]);
    expect(email.sendVerificationEmail).toHaveBeenCalledWith('new.user@example.com', 'New AssetPass User', expect.any(String), undefined);
    expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'auth.user.registered',
      outcome: 'success',
      metadata: expect.objectContaining({
        accountType: 'individual',
        accountStatus: UserStatus.INACTIVE,
        approvalStatus: UserApprovalStatus.APPROVED,
        emailVerifiedAt: false,
        emailVerificationTokenIssued: true,
        emailVerificationRequiredForLogin: true,
      }),
    }));
    expect(result.message).toContain('verification link');
  });


  it('reuses a previously verified organisation representative email without sending a second verification email', async () => {
    const { service, repositories, manager, email } = makeService();
    const userRepo = repositories.get(User)!;
    const verificationRepo = repositories.get(EmailVerification)!;
    manager.query
      .mockResolvedValueOnce([{ emailVerifiedAt: new Date('2026-12-01T10:00:00.000Z') }])
      .mockResolvedValue([]);

    const result = await service.register({
      accountType: 'individual',
      firstName: 'Amina',
      lastName: 'Director',
      email: 'amina@example.org',
      password: 'a-secure-password-123',
      phoneNumber: '+254712345678',
      countryCode: 'KE',
      termsAccepted: true,
      privacyNoticeAcknowledged: true,
    }, 'assetpass_app');

    expect(userRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      status: UserStatus.ACTIVE,
      approvalStatus: UserApprovalStatus.APPROVED,
      emailVerifiedAt: new Date('2026-12-01T10:00:00.000Z'),
      emailVerificationRequired: true,
    }));
    expect(verificationRepo.save).not.toHaveBeenCalled();
    expect(email.sendVerificationEmail).not.toHaveBeenCalled();
    expect(result.message).toContain('already verified during organisation onboarding');
  });

  it('requires explicit terms and privacy notice acceptance', async () => {
    const { service, dataSource } = makeService();
    await expect(service.register({
      accountType: 'individual',
      firstName: 'New',
      lastName: 'User',
      email: 'new.user@example.com',
      password: 'a-secure-password-123',
      phoneNumber: '+254712345678',
      termsAccepted: true,
      privacyNoticeAcknowledged: false,
    }, 'assetpass_app')).rejects.toThrow('You must accept the terms of service and acknowledge the privacy notice to create an account.');
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('requires organisation applications to use the separate organisation-first onboarding flow', async () => {
    const { service, dataSource, repositories } = makeService();
    await expect(service.register({
      accountType: 'organization',
      firstName: 'Jane',
      lastName: 'Director',
      email: 'jane@example.com',
      password: 'a-secure-password-123',
      phoneNumber: '+254712345678',
      organizationDisplayName: 'Example Foundation',
      organizationType: 'NGO',
      contactEmail: 'info@example.org',
      contactPhone: '+254700000000',
      physicalAddress: 'Nairobi, Kenya',
      termsAccepted: true,
      privacyNoticeAcknowledged: true,
      position: 'Director',
      registrationRelationship: 'Director',
      authorityConfirmation: 'YES',
    }, 'assetpass_app')).rejects.toThrow('Organisation applications must use the organisation-first onboarding process.');
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(repositories.get(Organization)!.save).not.toHaveBeenCalled();
  });

  it('grants only Marketplace access and records explicit Marketplace participation consent', async () => {
    const { service, repositories, manager } = makeService();
    const consentRepo = repositories.get(UserConsent)!;

    const result = await service.register({
      accountType: 'individual',
      firstName: 'Market',
      lastName: 'Participant',
      email: 'market.participant@example.com',
      password: 'a-secure-password-123',
      phoneNumber: '+254712345678',
      countryCode: 'KE',
      termsAccepted: true,
      privacyNoticeAcknowledged: true,
      marketplaceTermsAccepted: true,
      marketplaceParticipationAccepted: true,
    }, 'marketplace');

    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO user_application_entitlements'),
      ['record-1', 'marketplace', 'marketplace_self_service_registration'],
    );
    expect(consentRepo.save).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ userId: 'record-1', consentType: 'terms_of_service', version: '2026-11-28', source: 'marketplace' }),
      expect.objectContaining({ userId: 'record-1', consentType: 'privacy_notice', version: '2026-11-28', source: 'marketplace' }),
      expect.objectContaining({
        userId: 'record-1',
        consentType: 'marketplace_participation',
        version: '2026-11-28.v1',
        source: 'marketplace',
      }),
    ]));
    expect(result.message).toContain('verification link');
  });

  it('does not create a Marketplace account without acceptance of Marketplace terms', async () => {
    const { service, dataSource } = makeService();
    await expect(service.register({
      accountType: 'individual',
      firstName: 'Market',
      lastName: 'Participant',
      email: 'market.participant@example.com',
      password: 'a-secure-password-123',
      phoneNumber: '+254712345678',
      termsAccepted: true,
      privacyNoticeAcknowledged: true,
      marketplaceTermsAccepted: false,
      marketplaceParticipationAccepted: true,
    }, 'marketplace')).rejects.toThrow('Accept the Marketplace terms of service');
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('does not create a Marketplace account without explicit Marketplace participation acceptance', async () => {
    const { service, dataSource, manager } = makeService();
    await expect(service.register({
      accountType: 'individual',
      firstName: 'Market',
      lastName: 'Participant',
      email: 'market.participant@example.com',
      password: 'a-secure-password-123',
      phoneNumber: '+254712345678',
      termsAccepted: true,
      privacyNoticeAcknowledged: true,
      marketplaceTermsAccepted: true,
      marketplaceParticipationAccepted: false,
    }, 'marketplace')).rejects.toThrow('Confirm Marketplace participation');
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('activates an account after consuming a valid one-time email verification token', async () => {
    const { service, repositories, dataSource } = makeService();
    const verificationRepo = repositories.get(EmailVerification)!;
    const userRepo = repositories.get(User)!;
    const verification = { id: 'verification-1', userId: 'user-1', usedAt: null };
    const user = {
      id: 'user-1',
      status: UserStatus.INACTIVE,
      approvalStatus: UserApprovalStatus.APPROVED,
      emailVerifiedAt: null,
      deactivatedAt: null,
    };
    const readQuery = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(verification),
    };
    const updateQuery = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    verificationRepo.createQueryBuilder.mockReturnValueOnce(readQuery).mockReturnValueOnce(updateQuery);
    userRepo.findOne.mockResolvedValue(user);

    const result = await service.verify('b'.repeat(43));

    expect(dataSource.transaction).toHaveBeenCalled();
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.status).toBe(UserStatus.ACTIVE);
    expect(user.approvalStatus).toBe(UserApprovalStatus.APPROVED);
    expect(result.message).toContain('account is now active');
  });
});

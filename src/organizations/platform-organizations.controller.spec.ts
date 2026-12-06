import { PlatformOrganizationsController } from './platform-organizations.controller';
import { OrganizationStatus } from './entities/organization.entity';

describe('PlatformOrganizationsController evidence review', () => {
  const reviewer = { user: { id: 'reviewer-1' } };

  it('requires purpose-bound directory access before listing organization private profiles', async () => {
    const organizations = { list: jest.fn().mockResolvedValue([{ id: 'organization-1' }]) };
    const onboarding = {};
    const sensitiveAccess = { assertActiveGrant: jest.fn().mockResolvedValue({ id: 'directory-grant-1' }) };
    const controller = new PlatformOrganizationsController(organizations as never, onboarding as never, sensitiveAccess as never);

    await expect(controller.list(reviewer as never)).resolves.toEqual([{ id: 'organization-1' }]);
    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledWith(
      'reviewer-1', 'platform_organization_directory', '00000000-0000-4000-8000-000000000002', null,
    );
  });

  it('does not issue a private download URL after the access grant expires', async () => {
    const onboarding = { createEvidenceDownloadUrl: jest.fn() };
    const sensitiveAccess = {
      assertActiveGrant: jest.fn().mockResolvedValue({ id: 'grant-1', expiresAt: new Date(Date.now() - 1_000) }),
    };
    const controller = new PlatformOrganizationsController({} as never, onboarding as never, sensitiveAccess as never);
    await expect(controller.downloadEvidence('organization-1', 'evidence-1', reviewer as never))
      .rejects.toThrow('The sensitive evidence access grant has expired.');
    expect(onboarding.createEvidenceDownloadUrl).not.toHaveBeenCalled();
  });

  it('requires the organization-directory grant before changing registration status', async () => {
    const organizations = { review: jest.fn() };
    const sensitiveAccess = {
      assertActiveGrant: jest.fn().mockRejectedValue(new Error('Organization directory grant required.')),
    };
    const controller = new PlatformOrganizationsController(
      organizations as never,
      {} as never,
      sensitiveAccess as never,
    );

    await expect(controller.review(
      'organization-1',
      reviewer as never,
      { status: OrganizationStatus.ACTIVE },
    )).rejects.toThrow('Organization directory grant required.');

    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledWith(
      'reviewer-1',
      'platform_organization_directory',
      '00000000-0000-4000-8000-000000000002',
      null,
    );
    expect(organizations.review).not.toHaveBeenCalled();
  });

  it('requires accepted mandatory evidence before activating an organisation', async () => {
    const organizations = { review: jest.fn().mockResolvedValue({ id: 'organization-1', status: OrganizationStatus.ACTIVE }) };
    const onboarding = {
      assertRequiredEvidenceAccepted: jest.fn().mockResolvedValue(undefined),
      issueClaimInvitation: jest.fn().mockResolvedValue({ invitationId: 'invitation-1' }),
    };
    const controller = new PlatformOrganizationsController(organizations as never, onboarding as never, { assertActiveGrant: jest.fn().mockResolvedValue({}) } as never);
    const result = await controller.review('organization-1', reviewer as never, { status: OrganizationStatus.ACTIVE });
    expect(onboarding.assertRequiredEvidenceAccepted).toHaveBeenCalledWith('organization-1');
    expect(organizations.review).toHaveBeenCalledWith('organization-1', 'reviewer-1', OrganizationStatus.ACTIVE, undefined);
    expect(result).toMatchObject({ id: 'organization-1', claimInvitation: { invitationId: 'invitation-1' } });
  });

  it('does not activate an organisation when required evidence has not been accepted', async () => {
    const organizations = { review: jest.fn() };
    const onboarding = {
      assertRequiredEvidenceAccepted: jest.fn().mockRejectedValue(new Error('Required evidence is missing.')),
      issueClaimInvitation: jest.fn(),
    };
    const controller = new PlatformOrganizationsController(organizations as never, onboarding as never, { assertActiveGrant: jest.fn().mockResolvedValue({}) } as never);
    await expect(controller.review('organization-1', reviewer as never, { status: OrganizationStatus.ACTIVE })).rejects.toThrow('Required evidence is missing.');
    expect(organizations.review).not.toHaveBeenCalled();
  });

  it('denies evidence listing, download and review when the organization-scoped grant is absent', async () => {
    const onboarding = {
      listOrganizationEvidence: jest.fn(),
      createEvidenceDownloadUrl: jest.fn(),
      reviewEvidence: jest.fn(),
    };
    const sensitiveAccess = {
      assertActiveGrant: jest.fn().mockRejectedValue(new Error('Purpose-bound evidence grant required.')),
    };
    const controller = new PlatformOrganizationsController({} as never, onboarding as never, sensitiveAccess as never);

    await expect(controller.listEvidence('organization-1', reviewer as never))
      .rejects.toThrow('Purpose-bound evidence grant required.');
    await expect(controller.downloadEvidence('organization-1', 'evidence-1', reviewer as never))
      .rejects.toThrow('Purpose-bound evidence grant required.');
    await expect(controller.reviewEvidence(
      'organization-1', 'evidence-1', reviewer as never, { decision: 'accepted' },
    )).rejects.toThrow('Purpose-bound evidence grant required.');

    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledTimes(3);
    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledWith(
      'reviewer-1', 'organization_evidence', 'organization-1', 'organization-1',
    );
    expect(onboarding.listOrganizationEvidence).not.toHaveBeenCalled();
    expect(onboarding.createEvidenceDownloadUrl).not.toHaveBeenCalled();
    expect(onboarding.reviewEvidence).not.toHaveBeenCalled();
  });

  it('allows Global Administrator evidence access and private download without a separate grant', async () => {
    const onboarding = {
      listOrganizationEvidence: jest.fn().mockResolvedValue({ applicationId: 'application-1', requiredEvidenceTypes: ['representative_authority'], evidence: [] }),
      createEvidenceDownloadUrl: jest.fn().mockResolvedValue({ downloadUrl: 'https://private.example/download' }),
      reviewEvidence: jest.fn().mockResolvedValue({ id: 'evidence-1', reviewStatus: 'accepted' }),
    };
    const sensitiveAccess = { assertActiveGrant: jest.fn().mockResolvedValue(null) };
    const controller = new PlatformOrganizationsController({} as never, onboarding as never, sensitiveAccess as never);

    await expect(controller.listEvidence('organization-1', reviewer as never))
      .resolves.toMatchObject({ requiredEvidenceTypes: ['representative_authority'] });
    await expect(controller.downloadEvidence('organization-1', 'evidence-1', reviewer as never))
      .resolves.toMatchObject({ downloadUrl: 'https://private.example/download' });
    await expect(controller.reviewEvidence(
      'organization-1', 'evidence-1', reviewer as never, { decision: 'accepted' },
    )).resolves.toMatchObject({ reviewStatus: 'accepted' });

    expect(onboarding.createEvidenceDownloadUrl).toHaveBeenCalledWith(
      'organization-1', 'evidence-1', 'reviewer-1', 300,
    );
    expect(onboarding.reviewEvidence).toHaveBeenCalledWith(
      'organization-1', 'evidence-1', 'reviewer-1', 'accepted', undefined,
    );
  });

  it('exposes evidence list, private download and attributed review operations to the controller layer', async () => {
    const organizations = { review: jest.fn() };
    const onboarding = {
      listOrganizationEvidence: jest.fn().mockResolvedValue({ applicationId: 'application-1', requiredEvidenceTypes: [], evidence: [] }),
      createEvidenceDownloadUrl: jest.fn().mockResolvedValue({ downloadUrl: 'https://private.example/download' }),
      reviewEvidence: jest.fn().mockResolvedValue({ id: 'evidence-1', reviewStatus: 'accepted' }),
    };
    const sensitiveAccess = { assertActiveGrant: jest.fn().mockResolvedValue({ id: 'grant-1', expiresAt: new Date(Date.now() + 120_000) }) };
    const controller = new PlatformOrganizationsController(organizations as never, onboarding as never, sensitiveAccess as never);
    await expect(controller.listEvidence('organization-1', reviewer as never)).resolves.toMatchObject({ applicationId: 'application-1' });
    await expect(controller.downloadEvidence('organization-1', 'evidence-1', reviewer as never)).resolves.toMatchObject({ downloadUrl: 'https://private.example/download' });
    await expect(controller.reviewEvidence('organization-1', 'evidence-1', reviewer as never, { decision: 'accepted' })).resolves.toMatchObject({ reviewStatus: 'accepted' });
    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledTimes(3);
    expect(sensitiveAccess.assertActiveGrant).toHaveBeenCalledWith('reviewer-1', 'organization_evidence', 'organization-1', 'organization-1');
    const downloadCall = onboarding.createEvidenceDownloadUrl.mock.calls[0];
    expect(downloadCall.slice(0, 3)).toEqual(['organization-1', 'evidence-1', 'reviewer-1']);
    expect(downloadCall[3]).toBeGreaterThan(0);
    expect(downloadCall[3]).toBeLessThanOrEqual(120);
    expect(onboarding.reviewEvidence).toHaveBeenCalledWith('organization-1', 'evidence-1', 'reviewer-1', 'accepted', undefined);
  });
});

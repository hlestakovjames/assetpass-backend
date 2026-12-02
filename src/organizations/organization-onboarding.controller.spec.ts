import { ForbiddenException } from '@nestjs/common';
import { OrganizationOnboardingController } from './organization-onboarding.controller';

describe('OrganizationOnboardingController registration channel', () => {
  it('derives Marketplace from the trusted request Origin and does not accept a body-selected channel', () => {
    const service = { submit: jest.fn().mockResolvedValue({ applicationId: 'application-1' }) };
    const config = {
      getOrThrow: jest.fn().mockReturnValue('https://app.example.test'),
      get: jest.fn((key: string) => key === 'MARKETPLACE_ORIGIN'
        ? 'https://market.example.test'
        : 'https://app.example.test,https://market.example.test'),
    };
    const controller = new OrganizationOnboardingController(service as never, config as never);
    const body = { organizationType: 'Company', sourceApplication: 'assetpass_app' };
    controller.submit(body as never, {
      headers: { origin: 'https://market.example.test' },
    } as never);
    expect(service.submit).toHaveBeenCalledWith(body, 'marketplace', 'https://market.example.test');
  });
});

describe('OrganizationOnboardingController evidence scope', () => {
  const input = {
    evidenceType: 'registration_certificate',
    originalFileName: 'certificate.pdf',
    contentType: 'application/pdf',
    fileSizeBytes: 2048,
  };

  it('allows evidence uploads only when the onboarding session has the upload scope', async () => {
    const service = { createEvidenceUpload: jest.fn().mockResolvedValue({ evidenceId: 'evidence-1' }) };
    const controller = new OrganizationOnboardingController(service as never, {} as never);
    const request = {
      organizationOnboarding: {
        sessionId: 'session-1',
        applicationId: 'application-1',
        scopes: ['application.read', 'application.evidence.upload'],
      },
    };
    await expect(controller.createEvidenceUpload(request as never, input)).resolves.toEqual({ evidenceId: 'evidence-1' });
    expect(service.createEvidenceUpload).toHaveBeenCalledWith('application-1', input);
  });

  it('rejects read-only onboarding sessions from requesting evidence upload URLs', async () => {
    const service = { createEvidenceUpload: jest.fn() };
    const controller = new OrganizationOnboardingController(service as never, {} as never);
    const request = {
      organizationOnboarding: {
        sessionId: 'session-1',
        applicationId: 'application-1',
        scopes: ['application.read'],
      },
    };
    expect(() => controller.createEvidenceUpload(request as never, input)).toThrow(ForbiddenException);
    expect(service.createEvidenceUpload).not.toHaveBeenCalled();
  });
});

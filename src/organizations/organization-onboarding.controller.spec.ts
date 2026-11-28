import { ForbiddenException } from '@nestjs/common';
import { OrganizationOnboardingController } from './organization-onboarding.controller';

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

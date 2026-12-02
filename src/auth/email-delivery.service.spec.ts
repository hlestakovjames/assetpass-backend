import { ConfigService } from '@nestjs/config';
import { EmailDeliveryService } from './email-delivery.service';

describe('EmailDeliveryService Brevo delivery', () => {
  const configValues: Record<string, string> = {
    NODE_ENV: 'production',
    EMAIL_PROVIDER: 'brevo',
    APP_ORIGIN: 'https://assetpass-app.vercel.app',
    TRUSTED_ORIGINS:
      'https://assetpass-app.vercel.app,https://assetpass-marketplace.vercel.app',
    BREVO_API_KEY: 'test-api-key',
    BREVO_SENDER_EMAIL: 'assetpass.no-reply@nexushubgroup.co.ke',
    BREVO_SENDER_NAME: 'AssetPass',
  };

  let service: EmailDeliveryService;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true });
    jest.spyOn(global, 'fetch').mockImplementation(fetchMock as unknown as typeof fetch);

    const config = {
      get: jest.fn((key: string) => configValues[key]),
      getOrThrow: jest.fn((key: string) => {
        const value = configValues[key];
        if (value === undefined) throw new Error(`Missing test configuration: ${key}`);
        return value;
      }),
    };

    service = new EmailDeliveryService(config as unknown as ConfigService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends the reset link back to the exact trusted requesting application origin', async () => {
    await service.sendPasswordResetEmail(
      'person@example.com',
      'Test User',
      'a'.repeat(43),
      'https://assetpass-marketplace.vercel.app',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload.textContent).toContain(
      'https://assetpass-marketplace.vercel.app/reset-password#' + 'a'.repeat(43),
    );
    expect(payload.htmlContent).toContain(
      'https://assetpass-marketplace.vercel.app/reset-password#' + 'a'.repeat(43),
    );
  });

  it('falls back to APP_ORIGIN when the requesting origin is not trusted', async () => {
    await service.sendPasswordResetEmail(
      'person@example.com',
      'Test User',
      'b'.repeat(43),
      'https://attacker.example',
    );

    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload.textContent).toContain(
      'https://assetpass-app.vercel.app/reset-password#' + 'b'.repeat(43),
    );
    expect(payload.textContent).not.toContain('attacker.example');
  });
  it('sends an individual verification email from the configured Brevo sender to the exact trusted requesting origin', async () => {
    await service.sendVerificationEmail(
      'person@example.com',
      'Test User',
      'verification-token',
      'https://assetpass-marketplace.vercel.app',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(options.method).toBe('POST');
    expect(options.headers).toMatchObject({
      'api-key': 'test-api-key',
      'Content-Type': 'application/json',
    });
    const payload = JSON.parse(options.body as string);
    expect(payload.sender).toEqual({
      name: 'AssetPass',
      email: 'assetpass.no-reply@nexushubgroup.co.ke',
    });
    expect(payload.to).toEqual([{ email: 'person@example.com' }]);
    expect(payload.textContent).toContain(
      'https://assetpass-marketplace.vercel.app/verify-email?token=verification-token',
    );
    expect(payload.htmlContent).toContain(
      'https://assetpass-marketplace.vercel.app/verify-email?token=verification-token',
    );
  });

  it('sends organisation representative verification through Brevo using the shared sender', async () => {
    await service.sendOrganizationOnboardingVerificationEmail(
      'representative@example.com',
      'Test Representative',
      'organisation-verification-token',
      'https://assetpass-marketplace.vercel.app',
    );

    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload.sender.email).toBe('assetpass.no-reply@nexushubgroup.co.ke');
    expect(payload.textContent).toContain(
      'https://assetpass-marketplace.vercel.app/organization-onboarding/verify?token=organisation-verification-token',
    );
  });

  it('does not report a verification email as sent when Brevo rejects the request', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401 });

    await expect(
      service.sendVerificationEmail(
        'person@example.com',
        'Test User',
        'verification-token',
        'https://assetpass-app.vercel.app',
      ),
    ).rejects.toThrow('We could not send the verification email');
  });

});

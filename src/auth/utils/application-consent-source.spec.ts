import { ForbiddenException } from '@nestjs/common';
import { resolveApplicationConsentSource } from './application-consent-source';

describe('resolveApplicationConsentSource', () => {
  const appOrigin = 'https://app.example.test';
  const marketplaceOrigin = 'https://market.example.test';

  it('derives AssetPass App from the configured App origin', () => {
    expect(resolveApplicationConsentSource(appOrigin, appOrigin, marketplaceOrigin, [
      appOrigin,
      marketplaceOrigin,
    ])).toBe('assetpass_app');
  });

  it('derives Marketplace from the explicitly configured Marketplace origin', () => {
    expect(resolveApplicationConsentSource(marketplaceOrigin, appOrigin, marketplaceOrigin, [
      appOrigin,
      marketplaceOrigin,
      'https://public.example.test',
    ])).toBe('marketplace');
  });

  it('supports a single non-App trusted origin when no explicit Marketplace origin is configured', () => {
    expect(resolveApplicationConsentSource(marketplaceOrigin, appOrigin, undefined, [
      appOrigin,
      marketplaceOrigin,
    ])).toBe('marketplace');
  });

  it('rejects an ambiguous non-App origin when several trusted origins are configured', () => {
    expect(() => resolveApplicationConsentSource(
      marketplaceOrigin,
      appOrigin,
      undefined,
      [appOrigin, marketplaceOrigin, 'https://public.example.test'],
    )).toThrow(ForbiddenException);
  });

  it('rejects a missing or untrusted request origin', () => {
    expect(() => resolveApplicationConsentSource(undefined, appOrigin, marketplaceOrigin, [
      appOrigin,
      marketplaceOrigin,
    ])).toThrow(ForbiddenException);
    expect(() => resolveApplicationConsentSource('https://evil.example.test', appOrigin, marketplaceOrigin, [
      appOrigin,
      marketplaceOrigin,
    ])).toThrow(ForbiddenException);
  });
});

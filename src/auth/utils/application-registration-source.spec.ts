import { ForbiddenException } from '@nestjs/common';
import { resolveApplicationRegistrationSource } from './application-registration-source';

describe('resolveApplicationRegistrationSource', () => {
  const app = 'https://app.example.test';
  const market = 'https://market.example.test';

  it('maps the configured App origin to App registration', () => {
    expect(resolveApplicationRegistrationSource(app, app, market, [app, market])).toBe('assetpass_app');
  });

  it('maps only the configured Marketplace origin to Marketplace registration', () => {
    expect(resolveApplicationRegistrationSource(market, app, market, [app, market, 'https://public.example.test'])).toBe('marketplace');
  });

  it('supports one unambiguous non-App trusted origin without explicit configuration', () => {
    expect(resolveApplicationRegistrationSource(market, app, undefined, [app, market])).toBe('marketplace');
  });

  it('rejects ambiguous trusted origins and missing or untrusted origins', () => {
    expect(() => resolveApplicationRegistrationSource(market, app, undefined, [app, market, 'https://public.example.test'])).toThrow(ForbiddenException);
    expect(() => resolveApplicationRegistrationSource(undefined, app, market, [app, market])).toThrow(ForbiddenException);
    expect(() => resolveApplicationRegistrationSource('https://evil.example.test', app, market, [app, market])).toThrow(ForbiddenException);
  });
});

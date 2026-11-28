import { ForbiddenException } from '@nestjs/common';
import { resolveApplicationRegistrationSource } from './application-registration-source';

describe('resolveApplicationRegistrationSource', () => {
  it('maps the exact App and Marketplace origins to their own channels', () => {
    expect(resolveApplicationRegistrationSource('https://app.example.test', 'https://app.example.test', 'https://market.example.test', ['https://app.example.test', 'https://market.example.test'])).toBe('assetpass_app');
    expect(resolveApplicationRegistrationSource('https://market.example.test', 'https://app.example.test', 'https://market.example.test', ['https://app.example.test', 'https://market.example.test'])).toBe('marketplace');
  });

  it('rejects missing, untrusted and ambiguous origins', () => {
    expect(() => resolveApplicationRegistrationSource(undefined, 'https://app.example.test', 'https://market.example.test', ['https://app.example.test', 'https://market.example.test'])).toThrow(ForbiddenException);
    expect(() => resolveApplicationRegistrationSource('https://evil.example.test', 'https://app.example.test', 'https://market.example.test', ['https://app.example.test', 'https://market.example.test'])).toThrow(ForbiddenException);
    expect(() => resolveApplicationRegistrationSource('https://market.example.test', 'https://app.example.test', undefined, ['https://app.example.test', 'https://market.example.test', 'https://public.example.test'])).toThrow(ForbiddenException);
  });
});

import 'reflect-metadata';
import {
  PLATFORM_ANY_PERMISSIONS_KEY,
  PLATFORM_PERMISSION_KEY,
} from './platform-permission.decorator';
import { PlatformSensitiveAccessController } from './platform-sensitive-access.controller';

describe('PlatformSensitiveAccessController permission metadata', () => {
  const method = (name: keyof PlatformSensitiveAccessController) =>
    Object.getOwnPropertyDescriptor(PlatformSensitiveAccessController.prototype, name)?.value;

  it('allows the requester or an authorized approver to revoke an approved grant', () => {
    expect(Reflect.getMetadata(PLATFORM_ANY_PERMISSIONS_KEY, method('revoke'))).toEqual([
      'platform.sensitive_access.request',
      'platform.sensitive_access.approve',
    ]);
  });

  it('keeps approval and denial restricted to the explicit approval permission', () => {
    expect(Reflect.getMetadata(PLATFORM_PERMISSION_KEY, method('approve'))).toBe('platform.sensitive_access.approve');
    expect(Reflect.getMetadata(PLATFORM_PERMISSION_KEY, method('deny'))).toBe('platform.sensitive_access.approve');
  });
});

import { SetMetadata } from '@nestjs/common';

export const MARKETPLACE_PERMISSION_KEY = 'marketplace_permission';

/**
 * Protects Marketplace control-plane operations with a Marketplace-scoped
 * permission. The backend resolves the actor's appointment; clients cannot
 * supply roles, scopes or permission claims.
 */
export const RequireMarketplacePermission = (permission: string) =>
  SetMetadata(MARKETPLACE_PERMISSION_KEY, permission);

import { SetMetadata } from '@nestjs/common';

export const MARKETPLACE_PERMISSION_KEY = 'marketplace_permission';

/** Requires a registered Marketplace-scoped permission resolved by the backend. */
export const RequireMarketplacePermission = (permission: string) =>
  SetMetadata(MARKETPLACE_PERMISSION_KEY, permission);

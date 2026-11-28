import { ForbiddenException } from '@nestjs/common';

export type ApplicationRegistrationSource = 'assetpass_app' | 'marketplace';

export function resolveApplicationRegistrationSource(
  requestOrigin: string | undefined,
  appOrigin: string,
  marketplaceOrigin: string | undefined,
  trustedOrigins: string[],
): ApplicationRegistrationSource {
  if (!requestOrigin) {
    throw new ForbiddenException('A trusted browser origin is required for registration.');
  }
  if (requestOrigin === appOrigin) return 'assetpass_app';
  if (marketplaceOrigin && requestOrigin === marketplaceOrigin) return 'marketplace';

  const nonAppOrigins = trustedOrigins.filter((origin) => origin !== appOrigin);
  if (!marketplaceOrigin && nonAppOrigins.length === 1 && requestOrigin === nonAppOrigins[0]) {
    return 'marketplace';
  }
  throw new ForbiddenException('The requesting origin is not mapped to an AssetPass application.');
}

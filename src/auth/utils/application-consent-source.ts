import { ForbiddenException } from '@nestjs/common';

export type ApplicationConsentSource = 'assetpass_app' | 'marketplace';

export function resolveApplicationConsentSource(
  requestOrigin: string | undefined,
  appOrigin: string,
  marketplaceOrigin: string | undefined,
  trustedOrigins: string[],
): ApplicationConsentSource {
  if (!requestOrigin) {
    throw new ForbiddenException('A trusted browser origin is required for this consent action.');
  }
  if (requestOrigin === appOrigin) {
    return 'assetpass_app';
  }
  if (marketplaceOrigin && requestOrigin === marketplaceOrigin) {
    return 'marketplace';
  }

  const nonAppTrustedOrigins = trustedOrigins.filter((origin) => origin !== appOrigin);
  if (nonAppTrustedOrigins.length === 1 && requestOrigin === nonAppTrustedOrigins[0]) {
    return 'marketplace';
  }

  throw new ForbiddenException('The requesting origin is not mapped to an AssetPass application.');
}

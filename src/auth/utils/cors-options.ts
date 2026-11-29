import { ConfigService } from '@nestjs/config';
import { getTrustedOrigins } from './trusted-origins';

export function getApplicationCorsOptions(config: ConfigService) {
  return {
    origin: getTrustedOrigins(config),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'X-Organization-Onboarding-Session',
    ],
    maxAge: 600,
  };
}

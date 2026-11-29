import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';

import { IdentityModule } from '../identity/identity.module';
import { UserProfile } from '../identity/entities/user-profile.entity';
import { UserConsent } from '../identity/entities/user-consent.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationMembership } from '../organizations/entities/organization-membership.entity';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { AuthSession } from './auth-session.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { PasswordResetRequestEvent } from './entities/password-reset-request-event.entity';
import { EmailVerification } from './email-verification.entity';
import { AccessTokenService } from './access-token.service';
import { AuthController } from './controllers/auth.controller';
import { AuthService } from './auth.service';
import { IdentityResolutionService } from './identity-resolution.service';
import { RegistrationService } from './registration.service';
import { EmailDeliveryService } from './email-delivery.service';
import { BrowserOriginGuard } from './guards/browser-origin.guard';
import { CookieCsrfGuard } from './guards/cookie-csrf.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { JwtStrategy } from './strategies/jwt.strategy';
import { RefreshTokenService } from './refresh-token.service';
import { AuthCookies } from './utils/auth-cookies';
import { PasswordRecoveryService } from './password-recovery.service';
import { ApplicationEntitlementsService } from './application-entitlements.service';
import { ProfileService } from './profile.service';
import { LocationsModule } from '../locations/locations.module';

@Module({
  imports: [
    ConfigModule,
    IdentityModule,
    LocationsModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        signOptions: {
          algorithm: 'HS256' as const,
          expiresIn: configService.getOrThrow<number>('JWT_ACCESS_TTL_SECONDS'),
          issuer: configService.getOrThrow<string>('JWT_ACCESS_ISSUER'),
          audience: configService.getOrThrow<string>('JWT_ACCESS_AUDIENCE'),
        },
      }),
    }),
    TypeOrmModule.forFeature([
      AuthSession,
      EmailVerification,
      PasswordResetToken,
      PasswordResetRequestEvent,
      UserProfile,
      UserConsent,
      Organization,
      OrganizationMembership,
      PlatformAuditLog,
    ]),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordRecoveryService,
    ApplicationEntitlementsService,
    ProfileService,
    IdentityResolutionService,
    RegistrationService,
    EmailDeliveryService,
    RefreshTokenService,
    AccessTokenService,
    AuthCookies,
    BrowserOriginGuard,
    CookieCsrfGuard,
    JwtStrategy,
    JwtAuthGuard,
  ],
  exports: [
    AuthService,
    PasswordRecoveryService,
    ApplicationEntitlementsService,
    RegistrationService,
    RefreshTokenService,
    AccessTokenService,
    JwtAuthGuard,
    CookieCsrfGuard,
    BrowserOriginGuard,
    EmailDeliveryService,
  ],
})
export class AuthModule {}

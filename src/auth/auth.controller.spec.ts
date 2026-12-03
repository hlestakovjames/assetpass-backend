import {
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { AuthController } from './controllers/auth.controller';
import { AuthService, AuthenticatedIdentity } from './auth.service';
import { AccessTokenService } from './access-token.service';
import { RefreshTokenService } from './refresh-token.service';
import { AuthCookies } from './utils/auth-cookies';
import { RegistrationService } from './registration.service';
import { PasswordRecoveryService } from './password-recovery.service';
import { ApplicationEntitlementsService } from './application-entitlements.service';
import { IdentityResolutionService } from './identity-resolution.service';
import { ProfileService } from './profile.service';
import { UserStatus } from '../identity/entities/user.entity';

describe('AuthController', () => {
  let controller: AuthController;

  let authService: {
    validateCredentials: jest.Mock;
  };

  let accessTokenService: {
    issueAccessToken: jest.Mock;
  };

  let refreshTokenService: {
    createSession: jest.Mock;
    rotate: jest.Mock;
    revoke: jest.Mock;
    listActiveSessions: jest.Mock;
    revokeSession: jest.Mock;
    revokeAllForUser: jest.Mock;
  };

  let identityResolution: { resolve: jest.Mock };
  let applicationEntitlements: { optInIndividualApp: jest.Mock; optInIndividualMarketplace: jest.Mock };
  let registrationService: { register: jest.Mock };
  let configService: { getOrThrow: jest.Mock; get: jest.Mock };
  let profileService: { updateProfile: jest.Mock };
  let passwordRecovery: {
    requestPasswordReset: jest.Mock;
    resetPassword: jest.Mock;
    changePassword: jest.Mock;
  };

  let authCookies: {
    refreshCookieName: string;
    csrfCookieName: string;
    csrfScopeCookieName: string;
    createCsrfToken: jest.Mock;
    isValidCsrfToken: jest.Mock;
    setCsrfCookie: jest.Mock;
    setAuthCookies: jest.Mock;
    clearAuthCookies: jest.Mock;
    getAccessTokenTtlSeconds: jest.Mock;
  };

  let response: {
    setHeader: jest.Mock;
    cookie: jest.Mock;
    clearCookie: jest.Mock;
  };

  const identity = {
    id: '9fed3a07-5a17-4b94-8437-552edeebf5a6',
    fullName: 'Test User',
    email: 'test@example.com',
    status: UserStatus.ACTIVE,
  } as AuthenticatedIdentity;

  const resolvedIdentity = {
    ...identity,
    profile: null,
    platformRoles: ['Platform Owner'],
    platformPermissions: ['platform.users.view'],
    organizations: [],
    availableWorkspaces: [
      { type: 'platform', label: 'Platform administration', href: '/platform/overview' },
      { type: 'individual', label: 'Individual workspace', href: '/individual/overview' },
    ],
    defaultWorkspace: {
      type: 'platform',
      label: 'Platform administration',
      href: '/platform/overview',
    },
  };

  const csrfToken = 'a'.repeat(43);

  const makeRequest = (
    overrides: Record<string, unknown> = {},
  ) =>
    ({
      ip: '127.0.0.1',
      headers: {
        'user-agent': 'AssetPass test client',
      },
      cookies: {},
      ...overrides,
    }) as unknown as Request & {
      user: AuthenticatedIdentity;
      cookies?: Record<string, string>;
    };

  const makeResponse = () =>
    ({
      setHeader: jest.fn(),
      cookie: jest.fn(),
      clearCookie: jest.fn(),
    }) as unknown as Response;

  beforeEach(() => {
    authService = {
      validateCredentials: jest.fn().mockResolvedValue(identity),
    };

    accessTokenService = {
      issueAccessToken: jest.fn().mockResolvedValue('access-token'),
    };

    refreshTokenService = {
      createSession: jest.fn().mockResolvedValue({
        refreshToken: 'refresh-token',
        sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      }),
      rotate: jest.fn().mockResolvedValue({
        refreshToken: 'rotated-refresh-token',
        sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        user: identity,
      }),
      revoke: jest.fn().mockResolvedValue(undefined),
      listActiveSessions: jest.fn().mockResolvedValue([{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', isCurrent: true }]),
      revokeSession: jest.fn().mockResolvedValue(true),
      revokeAllForUser: jest.fn().mockResolvedValue(2),
    };

    identityResolution = { resolve: jest.fn().mockResolvedValue(resolvedIdentity) };
    applicationEntitlements = { optInIndividualApp: jest.fn().mockResolvedValue({ active: true }), optInIndividualMarketplace: jest.fn().mockResolvedValue({ active: true }) };
    registrationService = { register: jest.fn().mockResolvedValue({ message: 'Registration received.' }) };
    configService = { getOrThrow: jest.fn().mockReturnValue('https://app.example.test'), get: jest.fn((key: string) => key === 'MARKETPLACE_ORIGIN' ? 'https://market.example.test' : 'https://app.example.test,https://market.example.test') };
    profileService = { updateProfile: jest.fn().mockResolvedValue({ firstName: 'Test' }) };
    passwordRecovery = {
      requestPasswordReset: jest.fn().mockResolvedValue({ message: 'If an account exists for that email address, password reset instructions will be sent shortly.' }),
      resetPassword: jest.fn().mockResolvedValue(undefined),
      changePassword: jest.fn().mockResolvedValue(undefined),
    };

    authCookies = {
      refreshCookieName: 'assetpass_refresh',
      csrfCookieName: 'assetpass_csrf',
      csrfScopeCookieName: 'assetpass_csrf_scope',
      createCsrfToken: jest.fn().mockReturnValue(csrfToken),
      isValidCsrfToken: jest.fn(
        (token: unknown) =>
          typeof token === 'string' &&
          /^[A-Za-z0-9_-]{43}$/.test(token),
      ),
      setCsrfCookie: jest.fn(),
      setAuthCookies: jest.fn(),
      clearAuthCookies: jest.fn(),
      getAccessTokenTtlSeconds: jest.fn().mockReturnValue(900),
    };

    response = {
      setHeader: jest.fn(),
      cookie: jest.fn(),
      clearCookie: jest.fn(),
    };

    controller = new AuthController(
      authService as unknown as AuthService,
      accessTokenService as unknown as AccessTokenService,
      refreshTokenService as unknown as RefreshTokenService,
      authCookies as unknown as AuthCookies,
      configService as never,
      registrationService as unknown as RegistrationService,
      passwordRecovery as unknown as PasswordRecoveryService,
      applicationEntitlements as unknown as ApplicationEntitlementsService,
      identityResolution as unknown as IdentityResolutionService,
      profileService as unknown as ProfileService,
    );
  });

  describe('App entitlement activation', () => {
    it('forwards the authenticated user and profile completion payload to the entitlement service', async () => {
      const body = {
        profile: { firstName: 'Test', lastName: 'User', phoneNumber: '+254712345678', countryCode: 'KE', preferredContactMethod: 'email' },
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      };
      await expect(controller.optInAssetPassApp(makeRequest({ user: identity }), body)).resolves.toEqual({ active: true });
      expect(applicationEntitlements.optInIndividualApp).toHaveBeenCalledWith(identity.id, body);
    });
  });

  describe('account session management', () => {
    it('lists active sessions for the authenticated identity and marks its current session', async () => {
      const request = makeRequest({ user: { ...identity, sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } });
      const result = await controller.listSessions(request);
      expect(result).toEqual([{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', isCurrent: true }]);
      expect(refreshTokenService.listActiveSessions).toHaveBeenCalledWith(identity.id, request.user.sessionId);
    });

    it('revokes a selected session and clears cookies when it is the current session', async () => {
      const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const request = makeRequest({ user: { ...identity, sessionId } });
      const response = makeResponse();
      await expect(controller.revokeSession(sessionId, request, response)).resolves.toBeUndefined();
      expect(refreshTokenService.revokeSession).toHaveBeenCalledWith(identity.id, sessionId, {
        sourceIp: '127.0.0.1',
        userAgent: 'AssetPass test client',
      });
      expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(response);
      expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });

    it('rejects malformed session identifiers before calling the service', async () => {
      await expect(controller.revokeSession('not-a-uuid', makeRequest({ user: identity }), makeResponse()))
        .rejects.toThrow(BadRequestException);
      expect(refreshTokenService.revokeSession).not.toHaveBeenCalled();
    });
  });

  describe('registration channel attribution', () => {
    it('derives Marketplace registration from the trusted request Origin', () => {
      const body = { accountType: 'individual', firstName: 'Market', lastName: 'Participant', email: 'market@example.test', password: 'a-secure-password-123', termsAccepted: true, privacyNoticeAcknowledged: true, marketplaceTermsAccepted: true, marketplaceParticipationAccepted: true };
      controller.register(body as never, makeRequest({ headers: { origin: 'https://market.example.test' } }));
      expect(registrationService.register).toHaveBeenCalledWith(body, 'marketplace', 'https://market.example.test');
    });
    it('derives App registration from the configured App origin', () => {
      const body = { accountType: 'individual' };
      controller.register(body as never, makeRequest({ headers: { origin: 'https://app.example.test' } }));
      expect(registrationService.register).toHaveBeenCalledWith(body, 'assetpass_app', 'https://app.example.test');
    });
  });
  describe('individual Marketplace opt-in attribution', () => {
    it('derives the originating application and forwards both consent decisions', () => {
      const request = makeRequest({ headers: { origin: 'https://market.example.test' }, user: identity });
      const body = { acknowledgementAccepted: true, marketplaceTermsAccepted: true };
      controller.optInMarketplace(request, body);
      expect(applicationEntitlements.optInIndividualMarketplace).toHaveBeenCalledWith(identity.id, true, true, 'marketplace');
    });
  });

  describe('profile management', () => {
    it('updates only the authenticated user profile and forwards request metadata', async () => {
      const body = { firstName: 'Updated', preferredContactMethod: 'phone' };
      const request = makeRequest({ user: identity, ip: '192.0.2.10' });
      await expect(controller.updateProfile(request, body)).resolves.toEqual({ firstName: 'Test' });
      expect(profileService.updateProfile).toHaveBeenCalledWith(identity.id, body, {
        sourceIp: '192.0.2.10',
        userAgent: 'AssetPass test client',
      });
    });
  });

  describe('csrf bootstrap', () => {
    it('reuses a valid CSRF cookie only after its current API-wide scope is marked', () => {
      const request = makeRequest({
        cookies: {
          assetpass_csrf: csrfToken,
          assetpass_csrf_scope: 'v2',
        },
      });

      const result = controller.getCsrfToken(
        request,
        response as unknown as Response,
      );

      expect(result).toEqual({ csrfToken });
      expect(authCookies.isValidCsrfToken).toHaveBeenCalledWith(
        csrfToken,
      );
      expect(authCookies.createCsrfToken).not.toHaveBeenCalled();
      expect(authCookies.setCsrfCookie).not.toHaveBeenCalled();
      expect(response.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'no-store',
      );
    });

    it('replaces a legacy auth-path cookie when the current scope marker is absent', () => {
      const result = controller.getCsrfToken(
        makeRequest({
          cookies: { assetpass_csrf: csrfToken },
        }),
        response as unknown as Response,
      );

      expect(result).toEqual({ csrfToken });
      expect(authCookies.createCsrfToken).toHaveBeenCalledTimes(1);
      expect(authCookies.setCsrfCookie).toHaveBeenCalledWith(response, csrfToken);
    });

    it('creates and sets a CSRF cookie when one is missing', () => {
      const result = controller.getCsrfToken(
        makeRequest(),
        response as unknown as Response,
      );

      expect(result).toEqual({ csrfToken });
      expect(authCookies.createCsrfToken).toHaveBeenCalledTimes(1);
      expect(authCookies.setCsrfCookie).toHaveBeenCalledWith(
        response,
        csrfToken,
      );
      expect(response.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'no-store',
      );
    });

    it('replaces a malformed CSRF cookie', () => {
      const result = controller.getCsrfToken(
        makeRequest({
          cookies: {
            assetpass_csrf: 'malformed-token',
          },
        }),
        response as unknown as Response,
      );

      expect(result).toEqual({ csrfToken });
      expect(authCookies.createCsrfToken).toHaveBeenCalledTimes(1);
      expect(authCookies.setCsrfCookie).toHaveBeenCalledWith(
        response,
        csrfToken,
      );
    });
  });

  describe('login', () => {
    it('authenticates a user and creates browser authentication cookies', async () => {
      const request = makeRequest();

      const result = await controller.login(
        {
          email: 'test@example.com',
          password: 'correct-password',
        },
        request,
        response as unknown as Response,
      );

      expect(authService.validateCredentials).toHaveBeenCalledWith(
        'test@example.com',
        'correct-password',
      );

      expect(refreshTokenService.createSession).toHaveBeenCalledWith(
        identity.id,
        {
          sourceIp: '127.0.0.1',
          userAgent: 'AssetPass test client',
          clientOrigin: null,
        },
      );

      expect(identityResolution.resolve).toHaveBeenCalledWith(
        identity,
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      );

      expect(accessTokenService.issueAccessToken).toHaveBeenCalledWith(
        identity.id,
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      );

      expect(authCookies.setAuthCookies).toHaveBeenCalledWith(
        response,
        'refresh-token',
        csrfToken,
      );

      expect(response.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'no-store',
      );

      expect(result).toEqual({
        accessToken: 'access-token',
        tokenType: 'Bearer',
        expiresIn: 900,
        user: resolvedIdentity,
      });

      expect(result).not.toHaveProperty('refreshToken');
    });

    it.each([
      [undefined, 'missing body'],
      [{ email: 'test@example.com' }, 'missing password'],
      [{ email: 123, password: 'password' }, 'invalid email type'],
      [{ email: 'test@example.com', password: '' }, 'empty password'],
      [
        { email: 'a'.repeat(321), password: 'password' },
        'oversized email',
      ],
      [
        { email: 'test@example.com', password: 'p'.repeat(1025) },
        'oversized password',
      ],
    ])('rejects malformed login input: %s', async (body) => {
      await expect(
        controller.login(
          body as never,
          makeRequest(),
          response as unknown as Response,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(authService.validateCredentials).not.toHaveBeenCalled();
      expect(refreshTokenService.createSession).not.toHaveBeenCalled();
    });

    it('does not create a session when credentials are invalid', async () => {
      authService.validateCredentials.mockRejectedValue(
        new UnauthorizedException('Invalid email or password.'),
      );

      await expect(
        controller.login(
          {
            email: 'test@example.com',
            password: 'wrong-password',
          },
          makeRequest(),
          response as unknown as Response,
        ),
      ).rejects.toThrow(UnauthorizedException);

      expect(refreshTokenService.createSession).not.toHaveBeenCalled();
      expect(authCookies.setAuthCookies).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('rotates the refresh token and returns a new access token', async () => {
      const request = makeRequest({
        cookies: {
          assetpass_refresh: 'old-refresh-token',
          assetpass_csrf: csrfToken,
        },
      });

      const result = await controller.refresh(
        request,
        response as unknown as Response,
      );

      expect(refreshTokenService.rotate).toHaveBeenCalledWith(
        'old-refresh-token',
        {
          sourceIp: '127.0.0.1',
          userAgent: 'AssetPass test client',
          clientOrigin: null,
        },
      );

      expect(accessTokenService.issueAccessToken).toHaveBeenCalledWith(
        identity.id,
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      );

      expect(authCookies.setAuthCookies).toHaveBeenCalledWith(
        response,
        'rotated-refresh-token',
        csrfToken,
      );

      expect(response.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'no-store',
      );

      expect(result).toEqual({
        accessToken: 'access-token',
        tokenType: 'Bearer',
        expiresIn: 900,
      });

      expect(result).not.toHaveProperty('refreshToken');
    });

    it('rejects a missing refresh cookie', async () => {
      await expect(
        controller.refresh(
          makeRequest(),
          response as unknown as Response,
        ),
      ).rejects.toThrow(UnauthorizedException);

      expect(refreshTokenService.rotate).not.toHaveBeenCalled();
    });

    it('clears authentication cookies when rotation fails', async () => {
      refreshTokenService.rotate.mockRejectedValue(
        new UnauthorizedException('Invalid or expired refresh token.'),
      );

      await expect(
        controller.refresh(
          makeRequest({
            cookies: {
              assetpass_refresh: 'invalid-refresh-token',
              assetpass_csrf: csrfToken,
            },
          }),
          response as unknown as Response,
        ),
      ).rejects.toThrow(UnauthorizedException);

      expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(response);
    });
  });

  describe('logout', () => {
    it('revokes the current refresh session and clears cookies', async () => {
      await controller.logout(
        makeRequest({
          cookies: {
            assetpass_refresh: 'current-refresh-token',
          },
        }),
        response as unknown as Response,
      );

      expect(refreshTokenService.revoke).toHaveBeenCalledWith(
        'current-refresh-token',
      );

      expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(response);
    });

    it('clears cookies even when no refresh cookie is present', async () => {
      await controller.logout(
        makeRequest(),
        response as unknown as Response,
      );

      expect(refreshTokenService.revoke).not.toHaveBeenCalled();
      expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(response);
    });
  });

  describe('logoutAll', () => {
    it('revokes all sessions belonging to the authenticated user', async () => {
      await controller.logoutAll(
        makeRequest({
          user: identity,
        }),
        response as unknown as Response,
      );

      expect(refreshTokenService.revokeAllForUser).toHaveBeenCalledWith(
        identity.id,
      );

      expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(response);
    });
  });

  describe('getCurrentUser', () => {
    it('returns the resolved authenticated identity without sensitive fields', async () => {
      const result = await controller.getCurrentUser(
        makeRequest({
          user: identity,
        }),
        response as unknown as Response,
      );

      expect(identityResolution.resolve).toHaveBeenCalledWith(identity, undefined);
      expect(result).toEqual(resolvedIdentity);

      expect(response.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'no-store',
      );

      expect(result).not.toHaveProperty('passwordHash');
    });
  });

  describe('password recovery', () => {
    it('returns the same generic request response and passes request metadata', async () => {
      const request = makeRequest();
      const result = await controller.requestPasswordReset(
        { email: 'person@example.com' },
        request,
      );

      expect(passwordRecovery.requestPasswordReset).toHaveBeenCalledWith(
        'person@example.com',
        { sourceIp: '127.0.0.1', userAgent: 'AssetPass test client', clientOrigin: null },
      );
      expect(result).toEqual({
        message: 'If an account exists for that email address, password reset instructions will be sent shortly.',
      });
    });

    it('consumes a reset token and clears any browser session cookies', async () => {
      await controller.confirmPasswordReset(
        { token: 'a'.repeat(43), newPassword: 'a-strong-new-password-123' },
        makeRequest(),
        response as unknown as Response,
      );

      expect(passwordRecovery.resetPassword).toHaveBeenCalledWith(
        'a'.repeat(43),
        'a-strong-new-password-123',
        { sourceIp: '127.0.0.1', userAgent: 'AssetPass test client', clientOrigin: null },
      );
      expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(response);
      expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });

    it('changes a signed-in password and clears all browser session cookies', async () => {
      await controller.changePassword(
        { currentPassword: 'current-password', newPassword: 'a-strong-new-password-123' },
        makeRequest({ user: identity }),
        response as unknown as Response,
      );

      expect(passwordRecovery.changePassword).toHaveBeenCalledWith(
        identity.id,
        'current-password',
        'a-strong-new-password-123',
        { sourceIp: '127.0.0.1', userAgent: 'AssetPass test client', clientOrigin: null },
      );
      expect(authCookies.clearAuthCookies).toHaveBeenCalledWith(response);
      expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });
  });
});
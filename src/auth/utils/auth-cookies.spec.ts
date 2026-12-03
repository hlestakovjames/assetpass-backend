import { AuthCookies } from './auth-cookies';

describe('AuthCookies host-only browser session contract', () => {
  function createCookies(nodeEnv: 'development' | 'production') {
    const config = {
      get: jest.fn((key: string) => key === 'NODE_ENV' ? nodeEnv : undefined),
      getOrThrow: jest.fn((key: string) => key === 'REFRESH_TOKEN_TTL_DAYS' ? 30 : 900),
    };
    return new AuthCookies(config as never);
  }

  it('uses secure, host-only cookies in production', () => {
    const cookies = createCookies('production');

    expect(cookies.refreshCookieName).toBe('__Secure-assetpass_refresh');
    expect(cookies.csrfCookieName).toBe('assetpass_csrf');
    expect(cookies.refreshCookieOptions).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/api/v1/auth',
    });
    expect(cookies.csrfCookieOptions).toMatchObject({
      httpOnly: false,
      secure: true,
      sameSite: 'lax',
      path: '/api/v1',
    });
    expect(cookies.refreshCookieOptions).not.toHaveProperty('domain');
    expect(cookies.csrfCookieOptions).not.toHaveProperty('domain');
    expect(cookies.csrfCookieOptions.path).toBe('/api/v1');
    expect(cookies.csrfScopeCookieName).toBe('assetpass_csrf_scope');
    expect(cookies.csrfScopeCookieOptions).toMatchObject({
      httpOnly: false, secure: true, sameSite: 'lax', path: '/api/v1',
    });
    expect(cookies.legacyCsrfCookieOptions.path).toBe('/api/v1/auth');
    expect(cookies.refreshCookieOptions.path).toBe('/api/v1/auth');
  });

  it('keeps local development cookies host-only without requiring HTTPS', () => {
    const cookies = createCookies('development');

    expect(cookies.refreshCookieName).toBe('assetpass_refresh');
    expect(cookies.refreshCookieOptions.secure).toBe(false);
    expect(cookies.csrfCookieOptions.secure).toBe(false);
    expect(cookies.refreshCookieOptions).not.toHaveProperty('domain');
    expect(cookies.csrfCookieOptions).not.toHaveProperty('domain');
  });

  it('sets refresh and CSRF cookies with independent host-only options', () => {
    const cookies = createCookies('production');
    const response = { cookie: jest.fn(), clearCookie: jest.fn() } as never;

    cookies.setAuthCookies(response, 'opaque-refresh-token', 'a'.repeat(43));

    expect(response.cookie).toHaveBeenNthCalledWith(
      1,
      '__Secure-assetpass_refresh',
      'opaque-refresh-token',
      cookies.refreshCookieOptions,
    );
    expect(response.cookie).toHaveBeenNthCalledWith(
      2,
      'assetpass_csrf',
      'a'.repeat(43),
      cookies.csrfCookieOptions,
    );
    expect(response.cookie).toHaveBeenNthCalledWith(
      3,
      'assetpass_csrf_scope',
      'v2',
      cookies.csrfScopeCookieOptions,
    );
    expect(response.clearCookie).toHaveBeenCalledWith(
      'assetpass_csrf',
      cookies.legacyCsrfCookieOptions,
    );
  });
  it('clears current and legacy CSRF cookie scopes and the scope marker on logout', () => {
    const cookies = createCookies('production');
    const response = { clearCookie: jest.fn() } as never;

    cookies.clearAuthCookies(response);

    expect(response.clearCookie).toHaveBeenCalledWith(
      'assetpass_csrf',
      cookies.csrfCookieOptions,
    );
    expect(response.clearCookie).toHaveBeenCalledWith(
      'assetpass_csrf',
      cookies.legacyCsrfCookieOptions,
    );
    expect(response.clearCookie).toHaveBeenCalledWith(
      'assetpass_csrf_scope',
      cookies.csrfScopeCookieOptions,
    );
  });

});

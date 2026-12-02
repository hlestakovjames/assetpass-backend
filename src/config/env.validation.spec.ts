import { resolveMigrationDatabaseUrl, validateEnvironment } from './env.validation';

describe('validateEnvironment trusted origins', () => {
  const baseEnvironment = {
    NODE_ENV: 'development',
    EMAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'test-brevo-api-key',
    BREVO_SENDER_EMAIL: 'assetpass.no-reply@nexushubgroup.co.ke',
    DATABASE_URL: 'postgresql://assetpass:local@localhost:5432/assetpass',
    JWT_ACCESS_SECRET: 'a'.repeat(64),
    APP_ORIGIN: 'http://localhost:3000',
  };


  it('defaults trusted proxy hops to zero', () => {
    const result = validateEnvironment(baseEnvironment);

    expect(result.TRUST_PROXY_HOPS).toBe(0);
  });

  it('accepts an explicitly configured trusted proxy hop count', () => {
    const result = validateEnvironment({
      ...baseEnvironment,
      TRUST_PROXY_HOPS: '1',
    });

    expect(result.TRUST_PROXY_HOPS).toBe(1);
  });

  it('rejects invalid trusted proxy hop counts', () => {
    expect(() =>
      validateEnvironment({
        ...baseEnvironment,
        TRUST_PROXY_HOPS: 'all',
      }),
    ).toThrow(/TRUST_PROXY_HOPS must be an integer/i);
  });

  it('uses APP_ORIGIN as the default trusted origin', () => {
    const result = validateEnvironment(baseEnvironment);

    expect(result.TRUSTED_ORIGINS).toBe('http://localhost:3000');
  });

  it('normalizes and deduplicates configured trusted origins', () => {
    const result = validateEnvironment({
      ...baseEnvironment,
      TRUSTED_ORIGINS:
        'http://localhost:3000/, http://localhost:3000, https://app.example.com',
    });

    expect(result.TRUSTED_ORIGINS).toBe(
      'http://localhost:3000,https://app.example.com',
    );
  });

  it('rejects empty trusted-origin entries', () => {
    expect(() =>
      validateEnvironment({
        ...baseEnvironment,
        TRUSTED_ORIGINS: 'https://example.com,,https://app.example.com',
      }),
    ).toThrow(/empty entries/i);
  });

  it('rejects malformed trusted origins', () => {
    expect(() =>
      validateEnvironment({
        ...baseEnvironment,
        TRUSTED_ORIGINS: 'not-a-url',
      }),
    ).toThrow(/valid URL/i);
  });

  it('rejects trusted origins containing paths', () => {
    expect(() =>
      validateEnvironment({
        ...baseEnvironment,
        TRUSTED_ORIGINS: 'https://example.com/app',
      }),
    ).toThrow(/origins only/i);
  });

  it('accepts an explicit Marketplace origin only when it is trusted', () => {
    const result = validateEnvironment({
      ...baseEnvironment,
      TRUSTED_ORIGINS: 'http://localhost:3000,http://localhost:3002',
      MARKETPLACE_ORIGIN: 'http://localhost:3002',
    });
    expect(result.MARKETPLACE_ORIGIN).toBe('http://localhost:3002');
  });

  it('rejects an untrusted or ambiguous Marketplace origin', () => {
    expect(() => validateEnvironment({
      ...baseEnvironment,
      MARKETPLACE_ORIGIN: 'http://localhost:3002',
    })).toThrow(/included in TRUSTED_ORIGINS/i);
    expect(() => validateEnvironment({
      ...baseEnvironment,
      TRUSTED_ORIGINS: 'http://localhost:3000,http://localhost:3002,http://localhost:3003',
      MARKETPLACE_ORIGIN: 'http://localhost:3000',
    })).toThrow(/distinct origin/i);
  });

  it('rejects HTTP trusted origins in production', () => {
    expect(() =>
      validateEnvironment({
        ...baseEnvironment,
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://assetpass_runtime:secret@db.example.com/assetpass',
        SUCCESSION_DATABASE_URL: 'postgresql://assetpass_succession_executor:secret@db.example.com/assetpass',
        APP_ORIGIN: 'https://app.example.com',
        TRUSTED_ORIGINS: 'https://app.example.com,http://localhost:3000',
      }),
    ).toThrow(/HTTPS in production/i);
  });

  it('requires a dedicated succession executor credential in production', () => {
    expect(() => validateEnvironment({
      ...baseEnvironment,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://assetpass_runtime:secret@db.example.com/assetpass',
      APP_ORIGIN: 'https://app.example.com',
      TRUSTED_ORIGINS: 'https://app.example.com',
    })).toThrow(/SUCCESSION_DATABASE_URL is required in production/i);
  });

  it('requires the runtime and succession executor to use distinct production roles', () => {
    expect(() => validateEnvironment({
      ...baseEnvironment,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://assetpass_runtime:secret@db.example.com/assetpass',
      APP_ORIGIN: 'https://app.example.com',
      TRUSTED_ORIGINS: 'https://app.example.com',
      SUCCESSION_DATABASE_URL: 'postgresql://assetpass_runtime:secret@db.example.com/assetpass',
    })).toThrow(/assetpass_succession_executor/i);
  });

  it('rejects a non-PostgreSQL succession executor URL', () => {
    expect(() => validateEnvironment({
      ...baseEnvironment,
      SUCCESSION_DATABASE_URL: 'https://example.com/database',
    })).toThrow(/SUCCESSION_DATABASE_URL must use the postgres/i);
  });

  it('accepts HTTPS trusted origins in production', () => {
    const result = validateEnvironment({
      ...baseEnvironment,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://assetpass_runtime:secret@db.example.com/assetpass',
      SUCCESSION_DATABASE_URL: 'postgresql://assetpass_succession_executor:secret@db.example.com/assetpass',
      APP_ORIGIN: 'https://app.example.com',
      TRUSTED_ORIGINS: 'https://app.example.com,https://admin.example.com',
    });

    expect(result.TRUSTED_ORIGINS).toBe(
      'https://app.example.com,https://admin.example.com',
    );
  });
});



describe('validateEnvironment production email delivery', () => {
  const productionEnvironment = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://assetpass_runtime:secret@db.example.com/assetpass',
    SUCCESSION_DATABASE_URL: 'postgresql://assetpass_succession_executor:secret@db.example.com/assetpass',
    JWT_ACCESS_SECRET: 'a'.repeat(64),
    APP_ORIGIN: 'https://app.example.com',
    TRUSTED_ORIGINS: 'https://app.example.com',
    EMAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'test-brevo-api-key',
    BREVO_SENDER_EMAIL: 'assetpass.no-reply@nexushubgroup.co.ke',
  };

  it('requires the Brevo API key in production', () => {
    expect(() => validateEnvironment({
      ...productionEnvironment,
      BREVO_API_KEY: '',
    })).toThrow(/BREVO_API_KEY is required in production/i);
  });

  it('requires a valid Brevo sender address in production', () => {
    expect(() => validateEnvironment({
      ...productionEnvironment,
      BREVO_SENDER_EMAIL: 'not-an-email',
    })).toThrow(/BREVO_SENDER_EMAIL must be a valid sender email/i);
  });

  it('rejects an unsupported production email provider', () => {
    expect(() => validateEnvironment({
      ...productionEnvironment,
      EMAIL_PROVIDER: 'smtp',
    })).toThrow(/EMAIL_PROVIDER must be either brevo or resend/i);
  });
});

describe('resolveMigrationDatabaseUrl', () => {
  it('requires a dedicated migration database URL', () => {
    expect(() => resolveMigrationDatabaseUrl({})).toThrow(/MIGRATION_DATABASE_URL is required/i);
  });

  it('accepts a PostgreSQL migration connection URL', () => {
    expect(resolveMigrationDatabaseUrl({
      MIGRATION_DATABASE_URL: 'postgresql://assetpass_migrator:local@localhost:5432/assetpass',
    })).toBe('postgresql://assetpass_migrator:local@localhost:5432/assetpass');
  });

  it('rejects non-PostgreSQL migration URLs', () => {
    expect(() => resolveMigrationDatabaseUrl({
      MIGRATION_DATABASE_URL: 'https://example.com/database',
    })).toThrow(/postgres or postgresql protocol/i);
  });
});

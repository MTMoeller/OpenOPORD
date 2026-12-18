import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, readSecret } from './config';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  COLLAB_SECRET: 'a-collab-secret-that-is-long-enough-000',
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      host: '0.0.0.0',
      port: 3000,
      publicUrl: 'http://localhost:5173',
      cookieSecure: false,
      migrateOnStart: false,
      seedDemo: false,
      loginRateLimit: 10,
      oidc: null,
    });
  });

  it('requires a database URL and a long collaboration secret', () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: '' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, COLLAB_SECRET: 'short' })).toThrow(/at least 32 characters/);
  });

  it('reads the collaboration secret from a file', () => {
    const env = { DATABASE_URL: base.DATABASE_URL, COLLAB_SECRET_FILE: '/run/secrets/collab' };
    expect(readSecret(env, 'COLLAB_SECRET', () => `${base.COLLAB_SECRET}\n`)).toBe(base.COLLAB_SECRET);
    expect(() =>
      readSecret(env, 'COLLAB_SECRET', () => {
        throw new Error('ENOENT');
      }),
    ).toThrow(/cannot be read/);
    // The variable wins over the file.
    expect(readSecret({ ...env, COLLAB_SECRET: 'direct' }, 'COLLAB_SECRET', () => 'file')).toBe('direct');
    expect(readSecret({}, 'COLLAB_SECRET')).toBe('');
  });

  it('marks cookies secure behind HTTPS and rejects bad numbers', () => {
    expect(loadConfig({ ...base, PUBLIC_URL: 'https://plans.example.org/' })).toMatchObject({
      publicUrl: 'https://plans.example.org',
      cookieSecure: true,
    });
    expect(() => loadConfig({ ...base, PORT: 'eighty' })).toThrow(/PORT/);
  });

  it('trusts only the proxies it is told about for the client address', () => {
    const trust = (TRUST_PROXY?: string) => loadConfig({ ...base, TRUST_PROXY }).trustProxy;
    expect(trust()).toBe(false);
    expect(trust('false')).toBe(false);
    // The proxies' addresses: each address that connects from one of these may name the client in X-Forwarded-For.
    expect(trust('loopback, uniquelocal')).toBe('loopback,uniquelocal');
    expect(trust('10.0.0.0/8,172.16.0.0/12, 192.168.1.10,fd00::/8')).toBe(
      '10.0.0.0/8,172.16.0.0/12,192.168.1.10,fd00::/8',
    );
    // Every proxy: only safe when nothing but your own proxy can reach the server.
    expect(trust('true')).toBe(true);
    // Fastify ignores hop counts (it trusts nothing), so they are refused rather than silently doing nothing.
    expect(() => trust('1')).toThrow(/TRUST_PROXY/);
    expect(() => trust('yes please')).toThrow(/TRUST_PROXY/);
    expect(() => trust('10.0.0.0/99')).toThrow(/TRUST_PROXY/);
    expect(() => trust('10.0.0.0/8,')).toThrow(/TRUST_PROXY/);
  });
});

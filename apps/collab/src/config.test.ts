import { describe, expect, it } from 'vitest';
import { loadCollabConfig } from './config';

const secret = 'a-collab-secret-that-is-long-enough-000';

describe('loadCollabConfig', () => {
  it('reads settings with defaults', () => {
    expect(loadCollabConfig({ DATABASE_URL: 'postgres://x', COLLAB_SECRET: secret })).toEqual({
      databaseUrl: 'postgres://x',
      secret,
      host: '0.0.0.0',
      port: 3001,
    });
  });

  it('reads the secret from a file and refuses short or missing secrets', () => {
    const env = { DATABASE_URL: 'postgres://x', COLLAB_SECRET_FILE: '/secrets/collab' };
    expect(loadCollabConfig(env, () => ` ${secret}\n`).secret).toBe(secret);
    expect(() =>
      loadCollabConfig(env, () => {
        throw new Error('ENOENT');
      }),
    ).toThrow(/cannot be read/);
    expect(() => loadCollabConfig({ DATABASE_URL: 'postgres://x', COLLAB_SECRET: 'short' })).toThrow(/32\+/);
    expect(() => loadCollabConfig({ COLLAB_SECRET: secret })).toThrow(/DATABASE_URL/);
    expect(() => loadCollabConfig({ DATABASE_URL: 'postgres://x', COLLAB_SECRET: secret, PORT: '0' })).toThrow(/PORT/);
  });
});

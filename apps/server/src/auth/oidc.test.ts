/**
 * Sign-in through an in-process OpenID Connect provider (discovery, authorization code with PKCE, RS256 ID tokens).
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { grants } from '@openopord/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestServer, type TestServer } from '../testing';

interface Login {
  sub: string;
  email?: string;
  name?: string;
}

/** A minimal identity provider. `nextLogin` is the person who "signs in" at the next authorization request. */
class TestProvider {
  server!: Server;
  issuer = '';
  nextLogin: Login = { sub: 'user-1' };
  private readonly keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  private readonly codes = new Map<string, { login: Login; nonce: string; challenge: string; clientId: string }>();

  async start() {
    this.server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', this.issuer);
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/.well-known/openid-configuration') {
        return json(200, {
          issuer: this.issuer,
          authorization_endpoint: `${this.issuer}/authorize`,
          token_endpoint: `${this.issuer}/token`,
          jwks_uri: `${this.issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
        });
      }
      if (url.pathname === '/jwks') {
        return json(200, {
          keys: [{ ...this.keys.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }],
        });
      }
      if (url.pathname === '/authorize') {
        const q = url.searchParams;
        if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return json(400, { error: 'pkce' });
        const code = randomBytes(16).toString('hex');
        this.codes.set(code, {
          login: this.nextLogin,
          nonce: q.get('nonce') ?? '',
          challenge: q.get('code_challenge') ?? '',
          clientId: q.get('client_id') ?? '',
        });
        const back = new URL(q.get('redirect_uri') ?? '');
        back.searchParams.set('code', code);
        back.searchParams.set('state', q.get('state') ?? '');
        back.searchParams.set('iss', this.issuer);
        res.writeHead(302, { location: back.href });
        return res.end();
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => {
          body += c;
        });
        req.on('end', () => {
          const form = new URLSearchParams(body);
          const grant = this.codes.get(form.get('code') ?? '');
          this.codes.delete(form.get('code') ?? '');
          const verifier = form.get('code_verifier') ?? '';
          const challenge = createHash('sha256').update(verifier).digest('base64url');
          if (!grant || challenge !== grant.challenge) return json(400, { error: 'invalid_grant' });
          const now = Math.floor(Date.now() / 1000);
          const idToken = this.jwt({
            iss: this.issuer,
            aud: grant.clientId,
            sub: grant.login.sub,
            email: grant.login.email,
            name: grant.login.name,
            nonce: grant.nonce,
            iat: now,
            exp: now + 300,
          });
          json(200, { access_token: 'at', token_type: 'Bearer', expires_in: 300, id_token: idToken });
        });
        return;
      }
      json(404, { error: 'not_found' });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  private jwt(payload: Record<string, unknown>): string {
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const input = `${enc({ alg: 'RS256', typ: 'JWT', kid: 'k1' })}.${enc(payload)}`;
    return `${input}.${sign('RSA-SHA256', Buffer.from(input), this.keys.privateKey).toString('base64url')}`;
  }

  stop() {
    return new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

const provider = new TestProvider();
let t: TestServer;
let auto: TestServer;

beforeAll(async () => {
  await provider.start();
  const oidc = {
    issuer: provider.issuer,
    clientId: 'openopord',
    clientSecret: 'client-secret',
    redirectUri: 'http://openopord.test/api/auth/oidc/callback',
    autoProvision: false,
    label: 'Sign in with Test IdP',
    allowInsecure: true,
  };
  t = await createTestServer({ config: { oidc } });
  auto = await createTestServer({ config: { oidc: { ...oidc, autoProvision: true } } });
});
afterAll(async () => {
  await t.close();
  await auto.close();
  await provider.stop();
});

/** Runs the browser side of the flow and returns the callback response. */
async function signInThroughProvider(server: TestServer, query = '', cookie?: string) {
  const start = await server.app.inject({
    method: 'GET',
    url: `/api/auth/oidc/start${query}`,
    headers: cookie ? { cookie } : {},
  });
  expect(start.statusCode).toBe(302);
  const authorize = new URL(start.headers.location as string);
  expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
  expect(authorize.searchParams.get('state')).toBeTruthy();
  expect(authorize.searchParams.get('nonce')).toBeTruthy();
  const tx = start.cookies.find((c) => c.name === 'oo_oidc');
  expect(tx?.httpOnly).toBe(true);

  const atProvider = await fetch(authorize, { redirect: 'manual' });
  const callback = new URL(atProvider.headers.get('location') as string);
  const cookies = [`oo_oidc=${tx?.value}`, ...(cookie ? [cookie] : [])].join('; ');
  return server.app.inject({
    method: 'GET',
    url: `${callback.pathname}${callback.search}`,
    headers: { cookie: cookies },
  });
}

const sessionFrom = (res: Awaited<ReturnType<typeof signInThroughProvider>>) => {
  const c = res.cookies.find((x) => x.name === 'oo_session');
  return c ? `oo_session=${c.value}` : null;
};

describe('OIDC sign-in', () => {
  it('advertises the provider on the sign-in page', async () => {
    expect((await api(t.app).get('/api/config')).json().oidc).toEqual({ label: 'Sign in with Test IdP' });
  });

  it('creates an account from an invite and links the identity for later sign-ins', async () => {
    const admin = api(t.app, await t.cookieFor('admin'));
    const { url } = (
      await admin.post('/api/admin/invites', {
        role: 'observer',
        unitId: t.demo.unitIds.brigade,
        email: 'oidc.user@example.org',
      })
    ).json();
    const token = url.split('/').at(-1);

    provider.nextLogin = { sub: 'idp-123', email: 'oidc.user@example.org', name: 'Jordan Reyes' };
    const res = await signInThroughProvider(t, `?invite=${token}&returnTo=/plans`);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/plans');
    const cookie = sessionFrom(res);
    expect(cookie).toBeTruthy();
    const me = (await api(t.app, cookie as string).get('/api/auth/me')).json();
    expect(me.user).toMatchObject({ email: 'oidc.user@example.org', name: 'Jordan Reyes', hasPassword: false });
    expect(me.grants).toEqual([expect.objectContaining({ role: 'observer', unitId: t.demo.unitIds.brigade })]);

    // Second sign-in: no invite needed.
    const again = await signInThroughProvider(t);
    expect(again.headers.location).toBe('/');
    const me2 = (await api(t.app, sessionFrom(again) as string).get('/api/auth/me')).json();
    expect(me2.user.id).toBe(me.user.id);
  });

  it('refuses a first-time sign-in without an invite', async () => {
    provider.nextLogin = { sub: 'idp-unknown', email: 'walk.in@example.org', name: 'Walk In' };
    const res = await signInThroughProvider(t);
    expect(res.headers.location).toBe('/login?error=oidc_no_account');
    expect(sessionFrom(res)).toBeNull();
  });

  it('refuses an invite meant for another email', async () => {
    const admin = api(t.app, await t.cookieFor('admin'));
    const { url } = (
      await admin.post('/api/admin/invites', {
        role: 'observer',
        unitId: t.demo.unitIds.brigade,
        email: 'someone@example.org',
      })
    ).json();
    provider.nextLogin = { sub: 'idp-other', email: 'not.someone@example.org' };
    const res = await signInThroughProvider(t, `?invite=${url.split('/').at(-1)}`);
    expect(res.headers.location).toBe('/login?error=oidc_invite_email');
  });

  it('links an identity to a signed-in account', async () => {
    provider.nextLogin = { sub: 'idp-planner', email: 'planner@example.org' };
    const cookie = await t.cookieFor('planner');
    const res = await signInThroughProvider(t, '', cookie);
    expect(res.statusCode).toBe(302);
    const me = (await api(t.app, sessionFrom(res) as string).get('/api/auth/me')).json();
    expect(me.user.email).toBe('planner@example.org');
  });

  it('rejects a callback without the transaction cookie or with a tampered one', async () => {
    const noCookie = await t.app.inject({ method: 'GET', url: '/api/auth/oidc/callback?code=x&state=y' });
    expect(noCookie.headers.location).toBe('/login?error=oidc_expired');
    const tampered = await t.app.inject({
      method: 'GET',
      url: '/api/auth/oidc/callback?code=x&state=y',
      headers: { cookie: 'oo_oidc=eyJ2ZXJpZmllciI6IngifQ.AAAA' },
    });
    expect(tampered.headers.location).toBe('/login?error=oidc_expired');
  });

  it('rejects a callback whose state does not match', async () => {
    provider.nextLogin = { sub: 'idp-123' };
    const start = await t.app.inject({ method: 'GET', url: '/api/auth/oidc/start' });
    const tx = start.cookies.find((c) => c.name === 'oo_oidc');
    const atProvider = await fetch(new URL(start.headers.location as string), { redirect: 'manual' });
    const callback = new URL(atProvider.headers.get('location') as string);
    callback.searchParams.set('state', 'forged');
    const res = await t.app.inject({
      method: 'GET',
      url: `${callback.pathname}${callback.search}`,
      headers: { cookie: `oo_oidc=${tx?.value}` },
    });
    expect(res.headers.location).toBe('/login?error=oidc_failed');
  });

  it('does not redirect off-site after sign-in', async () => {
    provider.nextLogin = { sub: 'idp-123' };
    const res = await signInThroughProvider(t, '?returnTo=//evil.example/');
    expect(res.headers.location).toBe('/');
  });

  describe('an invite used by someone who already has an account', () => {
    const inviteFor = async (cookieKey: string, body: Record<string, unknown>) => {
      const res = await api(t.app, await t.cookieFor(cookieKey)).post('/api/admin/invites', body);
      expect(res.statusCode).toBe(200);
      return (res.json().url as string).split('/').at(-1) as string;
    };
    const grantsOf = async (userId: string) =>
      (await t.db.select().from(grants).where(eq(grants.userId, userId))).map((g) => g.role);

    it('refuses an invite meant for another email when linking a signed-in account', async () => {
      const token = await inviteFor('admin', {
        role: 'planner',
        unitId: t.demo.unitIds.brigade,
        email: 'someone.else@example.org',
      });
      const before = await grantsOf(t.ids.s2 as string);
      provider.nextLogin = { sub: 'idp-s2', email: 's2@example.org' };
      const res = await signInThroughProvider(t, `?invite=${token}`, await t.cookieFor('s2'));
      expect(res.headers.location).toBe('/login?error=oidc_invite_email');
      expect(await grantsOf(t.ids.s2 as string)).toEqual(before);
      // The invite is still open for the person it was meant for.
      expect((await api(t.app).get(`/api/invites/${token}`)).statusCode).toBe(200);
    });

    it('refuses an invite meant for another email at a later sign-in', async () => {
      provider.nextLogin = { sub: 'idp-s4', email: 's4@example.org' };
      const linked = await signInThroughProvider(t, '', await t.cookieFor('s4'));
      expect(sessionFrom(linked)).toBeTruthy();
      const before = await grantsOf(t.ids.s4 as string);

      const token = await inviteFor('admin', { role: 'org_admin', email: 'someone.else@example.org' });
      provider.nextLogin = { sub: 'idp-s4', email: 's4@example.org' };
      const res = await signInThroughProvider(t, `?invite=${token}`);
      expect(res.headers.location).toBe('/login?error=oidc_invite_email');
      expect(sessionFrom(res)).toBeNull();
      expect(await grantsOf(t.ids.s4 as string)).toEqual(before);
    });

    it('refuses an invite from another organization', async () => {
      // An admin of another organization invites people to theirs; the link must not work for this one.
      const token = await inviteFor('stranger', { role: 'org_admin' });
      provider.nextLogin = { sub: 'idp-s4', email: 's4@example.org' };
      const res = await signInThroughProvider(t, `?invite=${token}`);
      expect(res.headers.location).toBe('/login?error=oidc_invite_org');
      expect(await grantsOf(t.ids.s4 as string)).not.toContain('org_admin');

      const linking = await signInThroughProvider(t, `?invite=${token}`, await t.cookieFor('contributor'));
      expect(linking.headers.location).toBe('/login?error=oidc_invite_org');
      expect(await grantsOf(t.ids.contributor as string)).not.toContain('org_admin');
    });

    it('adds the role when the invite matches the account', async () => {
      const token = await inviteFor('admin', {
        role: 'observer',
        unitId: t.demo.unitIds.brigade,
        email: 's4@example.org',
      });
      provider.nextLogin = { sub: 'idp-s4', email: 's4@example.org' };
      const res = await signInThroughProvider(t, `?invite=${token}`);
      expect(sessionFrom(res)).toBeTruthy();
      expect(await grantsOf(t.ids.s4 as string)).toContain('observer');
    });
  });

  it('with auto-provisioning, creates an account with no roles', async () => {
    provider.nextLogin = { sub: 'idp-auto', email: 'new.person@example.org', name: 'New Person' };
    const res = await signInThroughProvider(auto);
    const me = (await api(auto.app, sessionFrom(res) as string).get('/api/auth/me')).json();
    expect(me.user.name).toBe('New Person');
    expect(me.grants).toEqual([]);
    expect((await api(auto.app, sessionFrom(res) as string).get('/api/plans')).json()).toEqual([]);
  });
});

/**
 * OpenID Connect sign-in: authorization code flow with PKCE, state and nonce (openid-client). Smart-card sign-in
 * works through the organization's identity provider. A first-time OIDC user needs an invite, unless
 * OIDC_AUTO_PROVISION is on (then they get an account with no roles until an admin grants some).
 */
import { createHmac } from 'node:crypto';
import { type Db, identities, organizations, recordActivity, users } from '@openopord/db';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import * as client from 'openid-client';
import type { AppDeps } from '../app';
import { safeEqual } from '../auth/crypto';
import { applyInvite, findOpenInvite, type InviteRow, inviteMismatch, signIn } from './auth';

const TX_COOKIE = 'oo_oidc';
const TX_PATH = '/api/auth/oidc';

interface OidcTransaction {
  verifier: string;
  state: string;
  nonce: string;
  invite: string | null;
  returnTo: string;
}

/** Only same-site relative paths, so the callback cannot be used as an open redirect. */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value.slice(0, 500);
}

function sign(value: string, secret: string): string {
  const mac = createHmac('sha256', `${secret}:oidc-transaction`).update(value).digest('base64url');
  return `${Buffer.from(value).toString('base64url')}.${mac}`;
}

function unsign(cookie: string | undefined, secret: string): string | null {
  if (!cookie) return null;
  const [payload, mac] = cookie.split('.');
  if (!payload || !mac) return null;
  const value = Buffer.from(payload, 'base64url').toString();
  const expected = createHmac('sha256', `${secret}:oidc-transaction`).update(value).digest('base64url');
  return safeEqual(mac, expected) ? value : null;
}

function displayName(claims: Record<string, unknown>): string {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const given = [str(claims.given_name), str(claims.family_name)].filter(Boolean).join(' ');
  return (
    str(claims.name) ??
    (given || null) ??
    str(claims.preferred_username) ??
    str(claims.email) ??
    'New user'
  ).slice(0, 120);
}

export async function oidcRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const cfg = deps.config.oidc;
  if (!cfg) return;
  const { db } = deps;
  const secure = deps.config.cookieSecure;

  let discovered: Promise<client.Configuration> | null = null;
  const getConfig = () => {
    discovered ??= client
      .discovery(
        new URL(cfg.issuer),
        cfg.clientId,
        cfg.clientSecret,
        undefined,
        cfg.allowInsecure ? { execute: [client.allowInsecureRequests] } : undefined,
      )
      .catch((error: unknown) => {
        discovered = null;
        throw error;
      });
    return discovered;
  };

  app.get<{ Querystring: { invite?: string; returnTo?: string } }>('/api/auth/oidc/start', async (req, reply) => {
    let config: client.Configuration;
    try {
      config = await getConfig();
    } catch (error) {
      req.log.error(error, 'OIDC discovery failed');
      return reply.redirect('/login?error=oidc_unavailable');
    }
    const tx: OidcTransaction = {
      verifier: client.randomPKCECodeVerifier(),
      state: client.randomState(),
      nonce: client.randomNonce(),
      invite: typeof req.query.invite === 'string' ? req.query.invite.slice(0, 100) : null,
      returnTo: safeReturnTo(req.query.returnTo),
    };
    reply.setCookie(TX_COOKIE, sign(JSON.stringify(tx), deps.config.collabSecret), {
      path: TX_PATH,
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: 600,
    });
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: cfg.redirectUri,
      scope: 'openid email profile',
      code_challenge: await client.calculatePKCECodeChallenge(tx.verifier),
      code_challenge_method: 'S256',
      state: tx.state,
      nonce: tx.nonce,
    });
    return reply.redirect(url.href);
  });

  app.get('/api/auth/oidc/callback', async (req, reply) => {
    const raw = unsign(req.cookies[TX_COOKIE], deps.config.collabSecret);
    reply.clearCookie(TX_COOKIE, { path: TX_PATH, httpOnly: true, sameSite: 'lax', secure });
    const fail = (code: string) => reply.redirect(`/login?error=${code}`);
    if (!raw) return fail('oidc_expired');
    const tx = JSON.parse(raw) as OidcTransaction;

    let claims: Record<string, unknown>;
    let issuer: string;
    try {
      const config = await getConfig();
      const currentUrl = new URL(req.url, cfg.redirectUri);
      const tokens = await client.authorizationCodeGrant(config, currentUrl, {
        pkceCodeVerifier: tx.verifier,
        expectedState: tx.state,
        expectedNonce: tx.nonce,
        idTokenExpected: true,
      });
      const idClaims = tokens.claims();
      if (!idClaims) return fail('oidc_failed');
      claims = idClaims as Record<string, unknown>;
      issuer = String(idClaims.iss);
    } catch (error) {
      req.log.warn(error, 'OIDC callback failed');
      return fail('oidc_failed');
    }
    const subject = String(claims.sub);

    const userId = await resolveOidcUser(deps, db, {
      issuer,
      subject,
      claims,
      inviteToken: tx.invite,
      signedInUserId: req.auth?.user.id ?? null,
    });
    if (typeof userId !== 'string') return fail(userId.error);

    await signIn(deps, reply, userId);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    if (user) {
      await recordActivity(db, {
        orgId: user.orgId,
        actorUserId: user.id,
        action: 'auth.login',
        summary: `${user.name} signed in with the organization's identity provider`,
      });
    }
    return reply.redirect(tx.returnTo);
  });
}

interface OidcLogin {
  issuer: string;
  subject: string;
  claims: Record<string, unknown>;
  inviteToken: string | null;
  signedInUserId: string | null;
}

/** Finds or creates the account for an OIDC login. Returns the user id, or an error code for the sign-in page. */
async function resolveOidcUser(deps: AppDeps, db: Db, login: OidcLogin): Promise<string | { error: string }> {
  const [identity] = await db
    .select({ userId: identities.userId, disabled: users.disabled })
    .from(identities)
    .innerJoin(users, eq(users.id, identities.userId))
    .where(and(eq(identities.issuer, login.issuer), eq(identities.subject, login.subject)));
  const invite = login.inviteToken ? await findOpenInvite(db, login.inviteToken) : null;

  if (identity) {
    if (identity.disabled) return { error: 'disabled' };
    if (invite) {
      const refused = await refuseInvite(db, invite, identity.userId);
      if (refused) return refused;
      await applyInvite(db, invite, identity.userId);
    }
    return identity.userId;
  }

  if (login.signedInUserId) {
    // A signed-in person links their organization account. A refused invite changes nothing, the link included.
    if (invite) {
      const refused = await refuseInvite(db, invite, login.signedInUserId);
      if (refused) return refused;
    }
    await db.insert(identities).values({ userId: login.signedInUserId, issuer: login.issuer, subject: login.subject });
    if (invite) await applyInvite(db, invite, login.signedInUserId);
    return login.signedInUserId;
  }

  let orgId: string | null = invite?.orgId ?? null;
  if (!orgId && deps.config.oidc?.autoProvision) {
    const [org] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .orderBy(organizations.createdAt)
      .limit(1);
    orgId = org?.id ?? null;
  }
  if (!orgId) return { error: 'oidc_no_account' };

  const email = typeof login.claims.email === 'string' ? login.claims.email.trim().toLowerCase() : null;
  if (invite?.email && invite.email !== email) return { error: 'oidc_invite_email' };
  if (email) {
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (taken) return { error: 'oidc_email_in_use' };
  }
  const [user] = await db
    .insert(users)
    .values({ orgId, email, name: displayName(login.claims), passwordHash: null })
    .returning();
  if (!user) throw new Error('user insert failed');
  await db.insert(identities).values({ userId: user.id, issuer: login.issuer, subject: login.subject });
  if (invite) await applyInvite(db, invite, user.id);
  await recordActivity(db, {
    orgId,
    actorUserId: user.id,
    action: invite ? 'invite.accepted' : 'auth.provisioned',
    summary: invite ? `${user.name} joined through an invite` : `${user.name} signed in for the first time`,
  });
  return user.id;
}

/** The invite page's checks for an existing account (routes/auth.ts), as an error code for the sign-in page. */
async function refuseInvite(db: Db, invite: InviteRow, userId: string): Promise<{ error: string } | null> {
  const [user] = await db.select({ orgId: users.orgId, email: users.email }).from(users).where(eq(users.id, userId));
  const mismatch = user ? inviteMismatch(invite, user) : 'organization';
  if (mismatch === 'organization') return { error: 'oidc_invite_org' };
  if (mismatch === 'email') return { error: 'oidc_invite_email' };
  return null;
}

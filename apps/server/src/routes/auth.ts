/**
 * Password sign-in, sessions, invites and admin-issued password resets (no email needed: admins copy the links).
 */
import {
  type Db,
  getOrgSettings,
  grants,
  invites,
  organizations,
  passwordResets,
  plans,
  recordActivity,
  units,
  users,
} from '@openopord/db';
import {
  AcceptInviteBody,
  ChangePasswordBody,
  isOrgAdmin,
  LoginBody,
  ROLE_LABELS,
  type Role,
  SetPasswordBody,
  systemMarking,
} from '@openopord/domain';
import { and, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { requireUser } from '../access';
import type { AppDeps } from '../app';
import { hashPassword, sha256Hex, verifyPassword } from '../auth/crypto';
import {
  clearSessionCookie,
  createSession,
  destroySession,
  destroyUserSessions,
  setSessionCookie,
} from '../auth/session';
import { badRequest, conflict, forbidden, notFound, parse, unauthorized } from '../errors';
import { grantView, userView } from './views';

export type InviteRow = typeof invites.$inferSelect;

/**
 * Why an invite cannot be added to an existing account: it belongs to another organization, or it names another
 * email address. Both the invite page and organization sign-in (oidc.ts) apply it.
 */
export function inviteMismatch(
  invite: Pick<InviteRow, 'orgId' | 'email'>,
  user: { orgId: string; email: string | null },
): 'organization' | 'email' | null {
  if (user.orgId !== invite.orgId) return 'organization';
  if (invite.email && invite.email !== user.email) return 'email';
  return null;
}

export async function findOpenInvite(db: Db, token: string, now = new Date()): Promise<InviteRow | null> {
  if (!token || token.length > 100) return null;
  const [row] = await db
    .select()
    .from(invites)
    .where(and(eq(invites.tokenHash, sha256Hex(token)), gt(invites.expiresAt, now), isNull(invites.acceptedAt)));
  return row ?? null;
}

/** Adds the invite's grant to a user and marks the invite used. Returns false if someone used it first. */
export async function applyInvite(db: Db, invite: InviteRow, userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const used = await tx
      .update(invites)
      .set({ acceptedAt: new Date(), acceptedBy: userId })
      .where(and(eq(invites.id, invite.id), isNull(invites.acceptedAt)))
      .returning({ id: invites.id });
    if (used.length === 0) return false;
    await tx.insert(grants).values({
      orgId: invite.orgId,
      userId,
      role: invite.role,
      unitId: invite.unitId,
      planId: invite.planId,
      staffSection: invite.staffSection,
      releasabilityGroup: invite.releasabilityGroup,
      createdBy: invite.createdBy,
    });
    return true;
  });
}

export async function signIn(deps: AppDeps, reply: FastifyReply, userId: string): Promise<void> {
  const { token, expiresAt } = await createSession(deps.db, userId, deps.config.sessionTtlHours);
  setSessionCookie(reply, token, expiresAt, deps.config.cookieSecure);
}

async function firstOrg(db: Db) {
  const [org] = await db.select().from(organizations).orderBy(organizations.createdAt).limit(1);
  return org ?? null;
}

export function authRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  /** Public settings the sign-in pages need: the system marking banner and the sign-in options. */
  app.get('/api/config', async () => {
    const org = await firstOrg(db);
    const settings = org ? await getOrgSettings(db, org.id) : null;
    return {
      systemMarking: settings ? systemMarking(settings.markings) : null,
      oidc: deps.config.oidc ? { label: deps.config.oidc.label } : null,
    };
  });

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: deps.config.loginRateLimit, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(LoginBody, req.body);
      const [user] = await db.select().from(users).where(eq(users.email, body.email));
      const ok = await verifyPassword(user?.passwordHash ?? null, body.password);
      if (!user || !ok || user.disabled) throw unauthorized('Email or password is incorrect.');
      await signIn(deps, reply, user.id);
      await recordActivity(db, {
        orgId: user.orgId,
        actorUserId: user.id,
        action: 'auth.login',
        summary: `${user.name} signed in`,
      });
      return { ok: true };
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.auth) await destroySession(db, req.auth.sessionId);
    clearSessionCookie(reply, deps.config.cookieSecure);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const auth = requireUser(req);
    const [org] = await db.select().from(organizations).where(eq(organizations.id, auth.user.orgId));
    const myGrants = await db
      .select()
      .from(grants)
      .where(and(eq(grants.userId, auth.user.id), eq(grants.orgId, auth.user.orgId)));
    const settings = await getOrgSettings(db, auth.user.orgId);
    return {
      user: { ...userView(auth.user), hasPassword: auth.user.hasPassword },
      org: { id: org?.id, name: org?.name },
      isOrgAdmin: isOrgAdmin(myGrants.map((g) => ({ role: g.role as Role }))),
      grants: myGrants.map(grantView),
      markings: settings.markings,
      aiPolicy: settings.aiPolicy,
    };
  });

  app.post('/api/auth/password', async (req) => {
    const auth = requireUser(req);
    const body = parse(ChangePasswordBody, req.body);
    const [user] = await db.select().from(users).where(eq(users.id, auth.user.id));
    if (!user?.passwordHash) throw badRequest('Your account signs in through your organization; it has no password.');
    if (!(await verifyPassword(user.passwordHash, body.currentPassword))) {
      throw badRequest('Check the highlighted fields.', { currentPassword: 'Current password is incorrect.' });
    }
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(body.newPassword) })
      .where(eq(users.id, user.id));
    // Sign out every other session.
    await db.execute(sql`delete from sessions where user_id = ${user.id} and id <> ${auth.sessionId}`);
    await recordActivity(db, {
      orgId: user.orgId,
      actorUserId: user.id,
      action: 'auth.password_changed',
      summary: `${user.name} changed their password`,
    });
    return { ok: true };
  });

  // ---- Invites -------------------------------------------------------------------------------------------------

  app.get<{ Params: { token: string } }>('/api/invites/:token', async (req) => {
    const invite = await findOpenInvite(db, req.params.token);
    if (!invite) throw notFound('This invite link has expired or was already used. Ask your admin for a new one.');
    const [org] = await db.select().from(organizations).where(eq(organizations.id, invite.orgId));
    const [unit] = invite.unitId ? await db.select().from(units).where(eq(units.id, invite.unitId)) : [];
    const [plan] = invite.planId ? await db.select().from(plans).where(eq(plans.id, invite.planId)) : [];
    return {
      orgName: org?.name ?? '',
      email: invite.email,
      role: invite.role,
      roleLabel: ROLE_LABELS[invite.role as Role] ?? invite.role,
      unitName: unit?.name ?? null,
      planTitle: plan?.title ?? null,
      staffSection: invite.staffSection,
      expiresAt: invite.expiresAt.toISOString(),
    };
  });

  app.post<{ Params: { token: string } }>('/api/invites/:token/accept', async (req, reply) => {
    const invite = await findOpenInvite(db, req.params.token);
    if (!invite) throw notFound('This invite link has expired or was already used. Ask your admin for a new one.');

    if (req.auth) {
      const { user } = req.auth;
      const mismatch = inviteMismatch(invite, user);
      if (mismatch === 'organization') throw forbidden('This invite is for another organization.');
      if (mismatch === 'email') throw forbidden('This invite is for another email address.');
      if (!(await applyInvite(db, invite, user.id))) throw conflict('This invite was already used.');
      await recordActivity(db, {
        orgId: invite.orgId,
        actorUserId: user.id,
        action: 'invite.accepted',
        targetType: 'invite',
        targetId: invite.id,
        summary: `${user.name} accepted an invite as ${ROLE_LABELS[invite.role as Role] ?? invite.role}`,
      });
      return { ok: true };
    }

    const body = parse(AcceptInviteBody, req.body);
    const email = invite.email ?? body.email;
    if (!email) throw badRequest('Check the highlighted fields.', { email: 'Enter your email address.' });
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (existing) {
      throw conflict('An account with this email already exists. Sign in first, then open the invite link again.');
    }
    const [user] = await db
      .insert(users)
      .values({
        orgId: invite.orgId,
        email,
        name: body.name,
        rankOrTitle: body.rankOrTitle,
        passwordHash: await hashPassword(body.password),
      })
      .returning();
    if (!user) throw new Error('user insert failed');
    if (!(await applyInvite(db, invite, user.id))) {
      await db.delete(users).where(eq(users.id, user.id));
      throw conflict('This invite was already used.');
    }
    await recordActivity(db, {
      orgId: invite.orgId,
      actorUserId: user.id,
      action: 'invite.accepted',
      targetType: 'invite',
      targetId: invite.id,
      summary: `${user.name} joined as ${ROLE_LABELS[invite.role as Role] ?? invite.role}`,
    });
    await signIn(deps, reply, user.id);
    return { ok: true };
  });

  // ---- Password reset links ------------------------------------------------------------------------------------

  const findReset = async (token: string) => {
    if (!token || token.length > 100) return null;
    const [row] = await db
      .select({ id: passwordResets.id, userId: passwordResets.userId, name: users.name, email: users.email })
      .from(passwordResets)
      .innerJoin(users, eq(users.id, passwordResets.userId))
      .where(
        and(
          eq(passwordResets.tokenHash, sha256Hex(token)),
          gt(passwordResets.expiresAt, new Date()),
          isNull(passwordResets.usedAt),
          eq(users.disabled, false),
        ),
      );
    return row ?? null;
  };

  app.get<{ Params: { token: string } }>('/api/reset/:token', async (req) => {
    const reset = await findReset(req.params.token);
    if (!reset) throw notFound('This reset link has expired or was already used. Ask your admin for a new one.');
    return { name: reset.name, email: reset.email };
  });

  app.post<{ Params: { token: string } }>('/api/reset/:token', async (req, reply) => {
    const reset = await findReset(req.params.token);
    if (!reset) throw notFound('This reset link has expired or was already used. Ask your admin for a new one.');
    const body = parse(SetPasswordBody, req.body);
    const passwordHash = await hashPassword(body.password);
    const used = await db
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(passwordResets.id, reset.id), isNull(passwordResets.usedAt)))
      .returning({ id: passwordResets.id });
    if (used.length === 0) throw conflict('This reset link was already used.');
    await db.update(users).set({ passwordHash }).where(eq(users.id, reset.userId));
    await destroyUserSessions(db, reset.userId);
    // Any other open reset links for this user stop working too.
    await db
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(
        and(eq(passwordResets.userId, reset.userId), isNull(passwordResets.usedAt), ne(passwordResets.id, reset.id)),
      );
    const [user] = await db.select().from(users).where(eq(users.id, reset.userId));
    if (user) {
      await recordActivity(db, {
        orgId: user.orgId,
        actorUserId: user.id,
        action: 'auth.password_reset',
        summary: `${user.name} set a new password from a reset link`,
      });
    }
    await signIn(deps, reply, reset.userId);
    return { ok: true };
  });
}

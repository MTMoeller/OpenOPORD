/**
 * Sessions: a random token in an httpOnly cookie, stored as a SHA-256 hash with an absolute expiry.
 */
import { type Db, sessions, users } from '@openopord/db';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { randomToken, sha256Hex } from './crypto';

export const SESSION_COOKIE = 'oo_session';

export interface SessionUser {
  id: string;
  orgId: string;
  email: string | null;
  name: string;
  rankOrTitle: string | null;
  hasPassword: boolean;
}

export interface AuthContext {
  user: SessionUser;
  sessionId: string;
}

export async function createSession(db: Db, userId: string, ttlHours: number, now = new Date()) {
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + ttlHours * 3600_000);
  await db.insert(sessions).values({ id: sha256Hex(token), userId, createdAt: now, expiresAt, lastSeenAt: now });
  await db.update(users).set({ lastLoginAt: now }).where(eq(users.id, userId));
  // Housekeeping: drop this user's expired sessions.
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)));
  return { token, expiresAt };
}

/** The signed-in user for a session token, or null when the token is unknown, expired or the user is disabled. */
export async function resolveSession(db: Db, token: string, now = new Date()): Promise<AuthContext | null> {
  if (!token || token.length > 100) return null;
  const id = sha256Hex(token);
  const [row] = await db
    .select({
      sessionId: sessions.id,
      lastSeenAt: sessions.lastSeenAt,
      id: users.id,
      orgId: users.orgId,
      email: users.email,
      name: users.name,
      rankOrTitle: users.rankOrTitle,
      passwordHash: users.passwordHash,
      disabled: users.disabled,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)));
  if (!row || row.disabled) return null;
  if (now.getTime() - row.lastSeenAt.getTime() > 60_000) {
    await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, id));
  }
  return {
    sessionId: row.sessionId,
    user: {
      id: row.id,
      orgId: row.orgId,
      email: row.email,
      name: row.name,
      rankOrTitle: row.rankOrTitle,
      hasPassword: row.passwordHash !== null,
    },
  };
}

export async function destroySession(db: Db, sessionId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

export async function destroyUserSessions(db: Db, userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date, secure: boolean): void {
  reply.setCookie(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure, expires: expiresAt });
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure });
}

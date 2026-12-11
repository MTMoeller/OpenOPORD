/**
 * First start: create the organization and a one-time invite link for its first admin (no email needed).
 */
import { type Db, DEFAULT_ORG_SETTINGS, invites, organizations } from '@openopord/db';
import { randomToken, sha256Hex } from './auth/crypto';

const ADMIN_INVITE_DAYS = 7;

/** Creates an org-admin invite for the (first) organization, creating the organization if there is none. */
export async function createAdminInvite(db: Db, publicUrl: string, orgName: string): Promise<string> {
  let [org] = await db.select().from(organizations).orderBy(organizations.createdAt).limit(1);
  if (!org) {
    [org] = await db.insert(organizations).values({ name: orgName, settings: DEFAULT_ORG_SETTINGS }).returning();
  }
  if (!org) throw new Error('organization insert failed');
  const token = randomToken();
  await db.insert(invites).values({
    orgId: org.id,
    tokenHash: sha256Hex(token),
    role: 'org_admin',
    expiresAt: new Date(Date.now() + ADMIN_INVITE_DAYS * 86400_000),
  });
  return `${publicUrl}/invite/${token}`;
}

/** On an empty database, returns a link that creates the first admin account; otherwise null. */
export async function bootstrap(db: Db, publicUrl: string, orgName: string): Promise<string | null> {
  const [org] = await db.select({ id: organizations.id }).from(organizations).limit(1);
  if (org) return null;
  return createAdminInvite(db, publicUrl, orgName);
}

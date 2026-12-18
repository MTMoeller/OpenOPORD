/**
 * Queries shared by the API server and the collaboration server.
 */
import {
  DEFAULT_MARKING_SETTINGS,
  type EffectiveRole,
  effectivePlanRole,
  type Grant,
  type MarkingSettings,
  type Role,
  unitAncestry,
} from '@openopord/domain';
import { and, eq } from 'drizzle-orm';
import type { DbOrTx } from './client';
import { activity, grants, organizations, plans, units, users } from './schema';

export type AiPolicy = 'off' | 'assist' | 'agent';

export interface OrgSettings {
  markings: MarkingSettings;
  aiPolicy: AiPolicy;
}

export const DEFAULT_ORG_SETTINGS: OrgSettings = { markings: DEFAULT_MARKING_SETTINGS, aiPolicy: 'off' };

export function parseOrgSettings(value: unknown): OrgSettings {
  const v = (value ?? {}) as Partial<OrgSettings>;
  return {
    markings: v.markings ?? DEFAULT_ORG_SETTINGS.markings,
    aiPolicy: v.aiPolicy ?? 'off',
  };
}

export async function getOrgSettings(db: DbOrTx, orgId: string): Promise<OrgSettings> {
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  return parseOrgSettings(org?.settings);
}

export async function unitParents(db: DbOrTx, orgId: string): Promise<Map<string, string | null>> {
  const rows = await db.select({ id: units.id, parentId: units.parentId }).from(units).where(eq(units.orgId, orgId));
  return new Map(rows.map((r) => [r.id, r.parentId]));
}

/** The user's grants in their own organization. A grant that names another organization counts for nothing. */
export async function userGrants(db: DbOrTx, userId: string): Promise<(Grant & { id: string })[]> {
  const rows = await db
    .select({ grant: grants })
    .from(grants)
    .innerJoin(users, and(eq(users.id, grants.userId), eq(users.orgId, grants.orgId)))
    .where(eq(grants.userId, userId));
  return rows.map(({ grant: r }) => ({
    id: r.id,
    role: r.role as Role,
    unitId: r.unitId,
    planId: r.planId,
    staffSection: r.staffSection,
    releasabilityGroup: r.releasabilityGroup,
  }));
}

export type PlanRow = typeof plans.$inferSelect;

export interface PlanAccess {
  plan: PlanRow;
  access: EffectiveRole | null;
}

/** Loads a plan and the user's effective role on it. Returns null when the plan does not exist or the user is
 * disabled or in another organization. */
export async function planAccessFor(db: DbOrTx, userId: string, planId: string): Promise<PlanAccess | null> {
  const [user] = await db
    .select({ orgId: users.orgId, disabled: users.disabled })
    .from(users)
    .where(eq(users.id, userId));
  if (!user || user.disabled) return null;
  const [plan] = await db.select().from(plans).where(eq(plans.id, planId));
  if (!plan || plan.orgId !== user.orgId) return null;
  const parents = await unitParents(db, plan.orgId);
  const access = effectivePlanRole(await userGrants(db, userId), {
    unitAncestry: unitAncestry(plan.unitId, parents),
    planId: plan.id,
  });
  return { plan, access };
}

export interface ActivityEntry {
  orgId: string;
  planId?: string | null;
  actorUserId?: string | null;
  actorKind?: 'user' | 'system' | 'ai' | 'import';
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  summary: string;
  details?: Record<string, unknown>;
}

export async function recordActivity(db: DbOrTx, entry: ActivityEntry): Promise<void> {
  await db.insert(activity).values({
    orgId: entry.orgId,
    planId: entry.planId ?? null,
    actorUserId: entry.actorUserId ?? null,
    actorKind: entry.actorKind ?? 'user',
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    summary: entry.summary,
    details: entry.details ?? {},
  });
}

/**
 * Plans: create from a doctrine pack, list, update key times and status, collaboration tokens, members, activity
 * and the partner (releasable-only) view.
 */
import {
  getOrgSettings,
  grants,
  plans,
  recordActivity,
  savePlanDoc,
  unitParents,
  userGrants,
  users,
} from '@openopord/db';
import {
  type AnyPlanView,
  CreatePlanBody,
  canPlan,
  effectivePlanRole,
  type Grant,
  highestMarking,
  PLAN_ROLES,
  type PlanMemberView,
  type Role,
  readCards,
  releasableCards,
  signCollabToken,
  UpdatePlanBody,
  unitAncestry,
} from '@openopord/domain';
import { and, eq, inArray, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { requirePlan, requirePlanMember, requireUnitAction, requireUser } from '../access';
import type { AppDeps } from '../app';
import { badRequest, forbidden, parse } from '../errors';
import { initialPlanDoc } from '../planInit';
import { loadDoc } from '../planStore';
import { listActivity } from './admin';
import { planView, planViewFor } from './views';

const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));

const FIELD_LABELS: Record<string, string> = {
  title: 'title',
  type: 'type',
  status: 'status',
  missionReceivedAt: 'mission received time',
  executionAt: 'execution time',
  endAt: 'end time',
  timeZone: 'time zone',
  areaOfOperations: 'area of operations',
  staffFraction: 'staff planning share',
};

export function planRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;
  type IdParams = { Params: { id: string } };

  app.get('/api/plans', async (req) => {
    const auth = requireUser(req);
    const myGrants: Grant[] = await userGrants(db, auth.user.id);
    if (myGrants.length === 0) return [];
    const parents = await unitParents(db, auth.user.orgId);
    const rows = await db.select().from(plans).where(eq(plans.orgId, auth.user.orgId)).orderBy(plans.updatedAt);
    const out: AnyPlanView[] = [];
    for (const p of rows.reverse()) {
      const access = effectivePlanRole(myGrants, { unitAncestry: unitAncestry(p.unitId, parents), planId: p.id });
      if (access) out.push(planViewFor(p, access.role, access.grant.staffSection ?? null));
    }
    return out;
  });

  app.post('/api/plans', async (req) => {
    const body = parse(CreatePlanBody, req.body);
    const { auth, access } = await requireUnitAction(db, req, body.unitId, 'plan.create');
    const pack = deps.packs.get(body.packId, body.packVersion);
    if (!pack) throw badRequest('Choose a doctrine pack.', { packId: 'Unknown doctrine pack.' });
    if (body.parentPlanId) await requirePlan(db, req, body.parentPlanId, 'plan.read');

    const plan = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(plans)
        .values({
          orgId: auth.user.orgId,
          unitId: body.unitId,
          parentPlanId: body.parentPlanId ?? null,
          title: body.title,
          type: body.type,
          packId: body.packId,
          packVersion: body.packVersion,
          missionReceivedAt: toDate(body.missionReceivedAt) ?? null,
          executionAt: toDate(body.executionAt) ?? null,
          endAt: toDate(body.endAt) ?? null,
          timeZone: body.timeZone,
          staffFraction: pack.manifest.planningTime.staffFraction,
          areaOfOperations: body.areaOfOperations,
          createdBy: auth.user.id,
        })
        .returning();
      if (!row) throw new Error('plan insert failed');
      // Nobody has the plan open yet, so its first state goes straight to the database.
      await savePlanDoc(tx, row.id, initialPlanDoc(pack, { userId: auth.user.id }));
      await recordActivity(tx, {
        orgId: auth.user.orgId,
        planId: row.id,
        actorUserId: auth.user.id,
        action: 'plan.created',
        targetType: 'plan',
        targetId: row.id,
        summary: `Created plan ${row.title} (${pack.manifest.name})`,
      });
      return row;
    });
    return planView(plan, access.role, access.grant.staffSection ?? null);
  });

  app.get<IdParams>('/api/plans/:id', async (req) => {
    const ctx = await requirePlanMember(db, req, req.params.id);
    return planViewFor(ctx.plan, ctx.role, ctx.access.grant.staffSection ?? null);
  });

  app.patch<IdParams>('/api/plans/:id', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.updateMeta');
    const body = parse(UpdatePlanBody, req.body);
    const patch: Partial<typeof plans.$inferInsert> = {};
    if (body.title !== undefined) patch.title = body.title;
    if (body.type !== undefined) patch.type = body.type;
    if (body.status !== undefined) patch.status = body.status;
    if (body.timeZone !== undefined) patch.timeZone = body.timeZone;
    if (body.staffFraction !== undefined) patch.staffFraction = body.staffFraction;
    if (body.areaOfOperations !== undefined && 'areaOfOperations' in (req.body as object)) {
      patch.areaOfOperations = body.areaOfOperations;
    }
    for (const key of ['missionReceivedAt', 'executionAt', 'endAt'] as const) {
      const d = toDate(body[key]);
      if (d !== undefined) patch[key] = d;
    }
    const changed = Object.keys(patch);
    if (changed.length === 0) return planView(ctx.plan, ctx.role, ctx.access.grant.staffSection ?? null);
    const [plan] = await db
      .update(plans)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(plans.id, ctx.plan.id))
      .returning();
    if (!plan) throw new Error('plan update failed');
    await recordActivity(db, {
      orgId: plan.orgId,
      planId: plan.id,
      actorUserId: ctx.auth.user.id,
      action: 'plan.updated',
      targetType: 'plan',
      targetId: plan.id,
      summary: `Changed the plan's ${changed.map((k) => FIELD_LABELS[k] ?? k).join(', ')}`,
      details: { fields: changed },
    });
    return planView(plan, ctx.role, ctx.access.grant.staffSection ?? null);
  });

  /** A short-lived token for the collaboration server. Partners never join live editing. */
  app.post<IdParams>('/api/plans/:id/collab-token', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.read');
    const token = await signCollabToken({ uid: ctx.auth.user.id, pid: ctx.plan.id }, deps.config.collabSecret);
    const canWrite = canPlan(ctx.role, 'plan.edit') || canPlan(ctx.role, 'plan.editRestricted');
    return { token, documentName: `plan:${ctx.plan.id}`, readOnly: !canWrite };
  });

  /** People with a role on the plan, for assignee and owner pickers. */
  app.get<IdParams>('/api/plans/:id/members', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.read');
    const ancestry = unitAncestry(ctx.plan.unitId, await unitParents(db, ctx.plan.orgId));
    const rows = await db
      .select({ grant: grants, user: users })
      .from(grants)
      .innerJoin(users, eq(users.id, grants.userId))
      .where(
        and(
          eq(grants.orgId, ctx.plan.orgId),
          eq(users.disabled, false),
          or(inArray(grants.unitId, ancestry), eq(grants.planId, ctx.plan.id)),
        ),
      );
    const byUser = new Map<string, { user: (typeof rows)[number]['user']; grants: Grant[] }>();
    for (const r of rows) {
      const entry = byUser.get(r.user.id) ?? { user: r.user, grants: [] };
      entry.grants.push({ ...r.grant, role: r.grant.role as Role });
      byUser.set(r.user.id, entry);
    }
    const members: PlanMemberView[] = [];
    for (const { user, grants: g } of byUser.values()) {
      const access = effectivePlanRole(g, { unitAncestry: ancestry, planId: ctx.plan.id });
      if (!access) continue;
      members.push({
        id: user.id,
        email: null,
        name: user.name,
        rankOrTitle: user.rankOrTitle,
        role: access.role,
        staffSection: access.grant.staffSection ?? null,
      });
    }
    const order = (r: string) => PLAN_ROLES.indexOf(r as (typeof PLAN_ROLES)[number]);
    return members.sort((a, b) => order(a.role) - order(b.role) || a.name.localeCompare(b.name));
  });

  app.get<IdParams & { Querystring: { before?: string } }>('/api/plans/:id/activity', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.read');
    const before = Number(req.query.before);
    return listActivity(db, ctx.plan.orgId, ctx.plan.id, Number.isInteger(before) && before > 0 ? before : undefined);
  });

  /**
   * The releasable-only view: Cards releasable to the partner's group, with references to anything else removed.
   * Planners and others with full read access can preview it for any group.
   */
  app.get<IdParams & { Querystring: { group?: string } }>('/api/plans/:id/releasable', async (req) => {
    const ctx = await requirePlanMember(db, req, req.params.id);
    const settings = await getOrgSettings(db, ctx.plan.orgId);
    let group: string;
    if (ctx.role === 'partner') {
      group = ctx.access.grant.releasabilityGroup ?? '';
    } else if (canPlan(ctx.role, 'plan.read')) {
      group = typeof req.query.group === 'string' ? req.query.group : '';
      if (!settings.markings.releasability.some((r) => r.id === group)) {
        throw badRequest('Choose a releasability group.');
      }
    } else {
      throw forbidden();
    }
    const doc = await loadDoc(deps.planStore, ctx.plan.id);
    const cards = releasableCards(readCards(doc), group);
    const overall = highestMarking(
      settings.markings,
      cards.map((c) => c.marking),
    );
    return {
      group,
      groupLabel: settings.markings.releasability.find((r) => r.id === group)?.label ?? group,
      overallMarking: overall.id,
      cards,
    };
  });
}

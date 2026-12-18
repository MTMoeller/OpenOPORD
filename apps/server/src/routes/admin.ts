/**
 * Organization administration: units, members, grants, invites, reset links, markings and the activity log.
 * Org admins manage the organization but see no plan content unless they also hold a role on a unit.
 */
import {
  activity,
  type Db,
  getOrgSettings,
  grants,
  invites,
  organizations,
  parseOrgSettings,
  passwordResets,
  plans,
  recordActivity,
  unitParents,
  units,
  userGrants,
  users,
} from '@openopord/db';
import {
  type ActivityView,
  effectivePlanRole,
  GrantBody,
  InviteBody,
  MemberPatch,
  type MemberView,
  OrgPatch,
  ROLE_LABELS,
  type Role,
  UnitBody,
  type UnitView,
  unitAncestry,
  validateGrantScope,
  validateMarkingSettings,
} from '@openopord/domain';
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isUuid, requireOrgAdmin, requireUser } from '../access';
import type { AppDeps } from '../app';
import { randomToken, sha256Hex } from '../auth/crypto';
import { destroyUserSessions } from '../auth/session';
import { badRequest, conflict, notFound, parse } from '../errors';
import { grantView, userView } from './views';

const INVITE_DAYS = 7;
const RESET_HOURS = 24;

const unitView = (u: typeof units.$inferSelect): UnitView => ({
  id: u.id,
  parentId: u.parentId,
  name: u.name,
  shortName: u.shortName,
  echelon: u.echelon,
});

async function unitInOrg(db: Db, orgId: string, unitId: string | null | undefined): Promise<boolean> {
  if (!unitId) return false;
  if (!isUuid(unitId)) return false;
  const [u] = await db
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.id, unitId), eq(units.orgId, orgId)));
  return Boolean(u);
}

async function planInOrg(db: Db, orgId: string, planId: string | null | undefined): Promise<boolean> {
  if (!planId || !isUuid(planId)) return false;
  const [p] = await db
    .select({ id: plans.id })
    .from(plans)
    .where(and(eq(plans.id, planId), eq(plans.orgId, orgId)));
  return Boolean(p);
}

/** Checks a grant's scope and that its unit, plan and releasability group belong to the organization. */
async function checkGrant(db: Db, orgId: string, g: GrantBody): Promise<void> {
  const scopeError = validateGrantScope(g);
  if (scopeError) throw badRequest(scopeError);
  if (g.unitId && !(await unitInOrg(db, orgId, g.unitId))) throw badRequest('Unknown unit.');
  if (g.planId && !(await planInOrg(db, orgId, g.planId))) throw badRequest('Unknown plan.');
  if (g.releasabilityGroup) {
    const settings = await getOrgSettings(db, orgId);
    if (!settings.markings.releasability.some((r) => r.id === g.releasabilityGroup)) {
      throw badRequest('Unknown releasability group.');
    }
  }
}

const roleLabel = (role: string) => ROLE_LABELS[role as Role] ?? role;

export function adminRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config } = deps;
  type IdParams = { Params: { id: string } };

  // ---- Organization ----------------------------------------------------------------------------------------------

  app.get('/api/admin/org', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const [org] = await db.select().from(organizations).where(eq(organizations.id, auth.user.orgId));
    if (!org) throw notFound();
    return { id: org.id, name: org.name, settings: parseOrgSettings(org.settings) };
  });

  app.patch('/api/admin/org', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const body = parse(OrgPatch, req.body);
    const settings = await getOrgSettings(db, auth.user.orgId);
    if (body.markings) {
      const errors = validateMarkingSettings(body.markings);
      if (errors.length > 0) throw badRequest(errors.join(' '));
      settings.markings = body.markings;
    }
    await db
      .update(organizations)
      .set({ ...(body.name ? { name: body.name } : {}), settings })
      .where(eq(organizations.id, auth.user.orgId));
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'org.updated',
      summary: body.markings ? 'Updated the organization and its marking settings' : 'Updated the organization',
    });
    return { ok: true };
  });

  // ---- Units -----------------------------------------------------------------------------------------------------

  /**
   * Every signed-in member can see the unit tree (names only); it is needed to create and find plans. Partners come
   * from outside the command, so they see only the units that hold their plans, without the tree around them.
   */
  app.get('/api/units', async (req) => {
    const auth = requireUser(req);
    const rows = await db.select().from(units).where(eq(units.orgId, auth.user.orgId)).orderBy(units.name);
    const myGrants = await userGrants(db, auth.user.id);
    if (myGrants.length === 0 || myGrants.some((g) => g.role !== 'partner')) return rows.map(unitView);
    const parents = new Map(rows.map((u) => [u.id, u.parentId]));
    const planRows = await db
      .select({ id: plans.id, unitId: plans.unitId })
      .from(plans)
      .where(eq(plans.orgId, auth.user.orgId));
    const holding = new Set(
      planRows
        .filter((p) => effectivePlanRole(myGrants, { unitAncestry: unitAncestry(p.unitId, parents), planId: p.id }))
        .map((p) => p.unitId),
    );
    return rows.filter((u) => holding.has(u.id)).map((u) => ({ ...unitView(u), parentId: null }));
  });

  app.post('/api/admin/units', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const body = parse(UnitBody, req.body);
    if (body.parentId && !(await unitInOrg(db, auth.user.orgId, body.parentId)))
      throw badRequest('Unknown parent unit.');
    const [unit] = await db
      .insert(units)
      .values({ orgId: auth.user.orgId, ...body })
      .returning();
    if (!unit) throw new Error('unit insert failed');
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'unit.created',
      targetType: 'unit',
      targetId: unit.id,
      summary: `Created unit ${unit.name}`,
    });
    return unitView(unit);
  });

  app.patch<IdParams>('/api/admin/units/:id', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    if (!(await unitInOrg(db, auth.user.orgId, req.params.id))) throw notFound('Unit not found.');
    const body = parse(UnitBody.partial(), req.body);
    if (Object.values(body).every((value) => value === undefined)) throw badRequest('Nothing to change.');
    if (body.parentId) {
      if (!(await unitInOrg(db, auth.user.orgId, body.parentId))) throw badRequest('Unknown parent unit.');
      const ancestry = unitAncestry(body.parentId, await unitParents(db, auth.user.orgId));
      if (ancestry.includes(req.params.id)) throw badRequest('A unit cannot be placed under itself or its subunits.');
    }
    const [unit] = await db.update(units).set(body).where(eq(units.id, req.params.id)).returning();
    if (!unit) throw notFound('Unit not found.');
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'unit.updated',
      targetType: 'unit',
      targetId: unit.id,
      summary: `Updated unit ${unit.name}`,
    });
    return unitView(unit);
  });

  app.delete<IdParams>('/api/admin/units/:id', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const [unit] = isUuid(req.params.id)
      ? await db
          .select()
          .from(units)
          .where(and(eq(units.id, req.params.id), eq(units.orgId, auth.user.orgId)))
      : [];
    if (!unit) throw notFound('Unit not found.');
    const [child] = await db.select({ id: units.id }).from(units).where(eq(units.parentId, unit.id)).limit(1);
    if (child) throw conflict('Move or delete its subunits first.');
    const [plan] = await db.select({ id: plans.id }).from(plans).where(eq(plans.unitId, unit.id)).limit(1);
    if (plan) throw conflict('This unit has plans, so it cannot be deleted.');
    await db.delete(units).where(eq(units.id, unit.id));
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'unit.deleted',
      targetType: 'unit',
      targetId: unit.id,
      summary: `Deleted unit ${unit.name}`,
    });
    return { ok: true };
  });

  /** Plan titles only, so an admin can grant per-plan access to observers and partners. */
  app.get('/api/admin/plans', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    return db
      .select({ id: plans.id, title: plans.title, unitId: plans.unitId })
      .from(plans)
      .where(eq(plans.orgId, auth.user.orgId))
      .orderBy(plans.title);
  });

  // ---- Members and grants ----------------------------------------------------------------------------------------

  app.get('/api/admin/members', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const rows = await db.select().from(users).where(eq(users.orgId, auth.user.orgId)).orderBy(users.name);
    const allGrants = await db.select().from(grants).where(eq(grants.orgId, auth.user.orgId));
    return rows.map(
      (u): MemberView => ({
        ...userView(u),
        disabled: u.disabled,
        hasPassword: u.passwordHash !== null,
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
        grants: allGrants.filter((g) => g.userId === u.id).map(grantView),
      }),
    );
  });

  const findMember = async (orgId: string, id: string) => {
    if (!isUuid(id)) return null;
    const [u] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, id), eq(users.orgId, orgId)));
    return u ?? null;
  };

  const countAdmins = async (orgId: string) => {
    const [row] = await db
      .select({ n: sql<number>`count(distinct ${grants.userId})::int` })
      .from(grants)
      .innerJoin(users, eq(users.id, grants.userId))
      .where(
        and(eq(grants.orgId, orgId), eq(users.orgId, orgId), eq(grants.role, 'org_admin'), eq(users.disabled, false)),
      );
    return row?.n ?? 0;
  };

  app.patch<IdParams>('/api/admin/members/:id', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const member = await findMember(auth.user.orgId, req.params.id);
    if (!member) throw notFound('Member not found.');
    const body = parse(MemberPatch, req.body);
    if (body.disabled === true && member.id === auth.user.id) throw badRequest('You cannot disable your own account.');
    const patch: Partial<typeof users.$inferInsert> = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.rankOrTitle !== undefined) patch.rankOrTitle = body.rankOrTitle;
    if (body.disabled !== undefined) patch.disabled = body.disabled;
    if (Object.keys(patch).length > 0) await db.update(users).set(patch).where(eq(users.id, member.id));
    if (body.disabled === true) await destroyUserSessions(db, member.id);
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action:
        body.disabled === true ? 'member.disabled' : body.disabled === false ? 'member.enabled' : 'member.updated',
      targetType: 'user',
      targetId: member.id,
      summary:
        body.disabled === true
          ? `Disabled ${member.name}`
          : body.disabled === false
            ? `Enabled ${member.name}`
            : `Updated ${body.name ?? member.name}`,
    });
    return { ok: true };
  });

  app.post<IdParams>('/api/admin/members/:id/grants', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const member = await findMember(auth.user.orgId, req.params.id);
    if (!member) throw notFound('Member not found.');
    const body = parse(GrantBody, req.body);
    await checkGrant(db, auth.user.orgId, body);
    const [grant] = await db
      .insert(grants)
      .values({
        orgId: auth.user.orgId,
        userId: member.id,
        role: body.role,
        unitId: body.unitId ?? null,
        planId: body.planId ?? null,
        staffSection: body.staffSection,
        releasabilityGroup: body.releasabilityGroup,
        createdBy: auth.user.id,
      })
      .returning();
    if (!grant) throw new Error('grant insert failed');
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'grant.created',
      targetType: 'user',
      targetId: member.id,
      summary: `Gave ${member.name} the ${roleLabel(body.role)} role`,
      details: { grantId: grant.id, role: body.role, unitId: grant.unitId, planId: grant.planId },
    });
    return grantView(grant);
  });

  app.delete<IdParams>('/api/admin/grants/:id', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const [grant] = isUuid(req.params.id)
      ? await db
          .select()
          .from(grants)
          .where(and(eq(grants.id, req.params.id), eq(grants.orgId, auth.user.orgId)))
      : [];
    if (!grant) throw notFound('Grant not found.');
    if (grant.role === 'org_admin' && (await countAdmins(auth.user.orgId)) <= 1) {
      throw conflict('The organization needs at least one admin.');
    }
    await db.delete(grants).where(eq(grants.id, grant.id));
    const member = await findMember(auth.user.orgId, grant.userId);
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'grant.deleted',
      targetType: 'user',
      targetId: grant.userId,
      summary: `Removed the ${roleLabel(grant.role)} role from ${member?.name ?? 'a member'}`,
      details: { grantId: grant.id },
    });
    return { ok: true };
  });

  app.post<IdParams>('/api/admin/members/:id/reset-link', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const member = await findMember(auth.user.orgId, req.params.id);
    if (!member) throw notFound('Member not found.');
    if (member.disabled) throw badRequest('Enable the account first.');
    const token = randomToken();
    const expiresAt = new Date(Date.now() + RESET_HOURS * 3600_000);
    await db
      .insert(passwordResets)
      .values({ tokenHash: sha256Hex(token), userId: member.id, createdBy: auth.user.id, expiresAt });
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'member.reset_link',
      targetType: 'user',
      targetId: member.id,
      summary: `Created a password reset link for ${member.name}`,
    });
    return { url: `${config.publicUrl}/reset/${token}`, expiresAt: expiresAt.toISOString() };
  });

  // ---- Invites ---------------------------------------------------------------------------------------------------

  app.get('/api/admin/invites', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const rows = await db
      .select()
      .from(invites)
      .where(and(eq(invites.orgId, auth.user.orgId), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())))
      .orderBy(desc(invites.createdAt));
    return rows.map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      unitId: i.unitId,
      planId: i.planId,
      staffSection: i.staffSection,
      releasabilityGroup: i.releasabilityGroup,
      createdAt: i.createdAt.toISOString(),
      expiresAt: i.expiresAt.toISOString(),
    }));
  });

  app.post('/api/admin/invites', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const body = parse(InviteBody, req.body);
    await checkGrant(db, auth.user.orgId, body);
    const token = randomToken();
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86400_000);
    const [invite] = await db
      .insert(invites)
      .values({
        orgId: auth.user.orgId,
        tokenHash: sha256Hex(token),
        email: body.email ?? null,
        role: body.role,
        unitId: body.unitId ?? null,
        planId: body.planId ?? null,
        staffSection: body.staffSection,
        releasabilityGroup: body.releasabilityGroup,
        createdBy: auth.user.id,
        expiresAt,
      })
      .returning();
    if (!invite) throw new Error('invite insert failed');
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'invite.created',
      targetType: 'invite',
      targetId: invite.id,
      summary: `Created an invite for the ${roleLabel(body.role)} role${body.email ? ` (${body.email})` : ''}`,
    });
    return { id: invite.id, url: `${config.publicUrl}/invite/${token}`, expiresAt: expiresAt.toISOString() };
  });

  app.delete<IdParams>('/api/admin/invites/:id', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    if (!isUuid(req.params.id)) throw notFound('Invite not found.');
    const deleted = await db
      .delete(invites)
      .where(and(eq(invites.id, req.params.id), eq(invites.orgId, auth.user.orgId), isNull(invites.acceptedAt)))
      .returning({ id: invites.id });
    if (deleted.length === 0) throw notFound('Invite not found.');
    await recordActivity(db, {
      orgId: auth.user.orgId,
      actorUserId: auth.user.id,
      action: 'invite.revoked',
      targetType: 'invite',
      targetId: req.params.id,
      summary: 'Revoked an invite',
    });
    return { ok: true };
  });

  // ---- Activity --------------------------------------------------------------------------------------------------

  /** Organization-level activity. Plan activity is shown in each plan, to people with access to it. */
  app.get<{ Querystring: { before?: string } }>('/api/admin/activity', async (req) => {
    const auth = await requireOrgAdmin(db, req);
    const before = z.coerce.number().int().positive().optional().safeParse(req.query.before);
    return listActivity(db, auth.user.orgId, null, before.success ? before.data : undefined);
  });
}

export async function listActivity(
  db: Db,
  orgId: string,
  planId: string | null,
  before?: number,
  limit = 100,
): Promise<ActivityView[]> {
  const rows = await db
    .select({
      id: activity.id,
      actorKind: activity.actorKind,
      actorId: activity.actorUserId,
      actorName: users.name,
      action: activity.action,
      summary: activity.summary,
      planId: activity.planId,
      createdAt: activity.createdAt,
    })
    .from(activity)
    .leftJoin(users, eq(users.id, activity.actorUserId))
    .where(
      and(
        eq(activity.orgId, orgId),
        planId ? eq(activity.planId, planId) : isNull(activity.planId),
        before ? lt(activity.id, before) : undefined,
      ),
    )
    .orderBy(desc(activity.id))
    .limit(limit);
  return rows.map((r) => ({
    id: String(r.id),
    actorKind: r.actorKind,
    actorId: r.actorId,
    actorName: r.actorName,
    action: r.action,
    summary: r.summary,
    planId: r.planId,
    createdAt: r.createdAt.toISOString(),
  }));
}

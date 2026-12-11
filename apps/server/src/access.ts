/**
 * Permission checks for routes. Every route that touches a plan resolves the caller's effective role on it and checks
 * the action against the role matrix in packages/domain (ADR-0001: permissions are enforced in the API, not the UI).
 */
import { type Db, getOrgSettings, type PlanRow, planAccessFor, unitParents, units, userGrants } from '@openopord/db';
import {
  canPlan,
  type EffectiveRole,
  effectiveUnitRole,
  isOrgAdmin,
  type PlanAction,
  type PlanRole,
  unitAncestry,
} from '@openopord/domain';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { AuthContext } from './auth/session';
import { forbidden, notFound, unauthorized } from './errors';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

export function requireUser(req: FastifyRequest): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

export async function requireOrgAdmin(db: Db, req: FastifyRequest): Promise<AuthContext> {
  const auth = requireUser(req);
  if (!isOrgAdmin(await userGrants(db, auth.user.id))) throw forbidden('Only organization admins can do that.');
  return auth;
}

export interface PlanContext {
  auth: AuthContext;
  plan: PlanRow;
  role: PlanRole;
  access: EffectiveRole;
}

/**
 * Loads the plan and checks that the caller may perform `action` on it. A caller with no role on the plan gets 404,
 * so plan ids do not reveal that a plan exists; a caller with a role that does not allow the action gets 403.
 */
export async function requirePlan(
  db: Db,
  req: FastifyRequest,
  planId: string,
  action: PlanAction,
): Promise<PlanContext> {
  const auth = requireUser(req);
  if (!isUuid(planId)) throw notFound('Plan not found.');
  const found = await planAccessFor(db, auth.user.id, planId);
  if (!found?.access) throw notFound('Plan not found.');
  if (!canPlan(found.access.role, action)) throw forbidden('Your role on this plan does not allow that.');
  return { auth, plan: found.plan, role: found.access.role, access: found.access };
}

/** Loads the plan for any caller with a role on it, including partners. */
export async function requirePlanMember(db: Db, req: FastifyRequest, planId: string): Promise<PlanContext> {
  const auth = requireUser(req);
  if (!isUuid(planId)) throw notFound('Plan not found.');
  const found = await planAccessFor(db, auth.user.id, planId);
  if (!found?.access) throw notFound('Plan not found.');
  return { auth, plan: found.plan, role: found.access.role, access: found.access };
}

/** The caller's role on a unit (for unit-level actions such as creating a plan). */
export async function requireUnitAction(
  db: Db,
  req: FastifyRequest,
  unitId: string,
  action: PlanAction,
): Promise<{ auth: AuthContext; access: EffectiveRole }> {
  const auth = requireUser(req);
  if (!isUuid(unitId)) throw notFound('Unit not found.');
  const [unit] = await db
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.id, unitId), eq(units.orgId, auth.user.orgId)));
  if (!unit) throw notFound('Unit not found.');
  const role = effectiveUnitRole(
    await userGrants(db, auth.user.id),
    unitAncestry(unitId, await unitParents(db, auth.user.orgId)),
  );
  if (!role || !canPlan(role.role, action)) throw forbidden('Your role on this unit does not allow that.');
  return { auth, access: role };
}

export const orgSettingsFor = (db: Db, auth: AuthContext) => getOrgSettings(db, auth.user.orgId);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string): boolean => UUID.test(value);

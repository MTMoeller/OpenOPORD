/**
 * Roles, the permission matrix and role inheritance down the unit tree (SPEC section 2).
 * Pure functions: callers pass grants and the unit ancestry they loaded.
 */

export const PLAN_ROLES = ['commander', 'planner', 'section_lead', 'contributor', 'observer', 'partner'] as const;
export type PlanRole = (typeof PLAN_ROLES)[number];

export const ROLES = ['org_admin', ...PLAN_ROLES] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  org_admin: 'Org admin',
  commander: 'Commander',
  planner: 'Planner',
  section_lead: 'Section lead',
  contributor: 'Contributor',
  observer: 'Observer',
  partner: 'Partner',
};

/** Higher number = more access. Used to pick the strongest of several grants. */
const PLAN_ROLE_STRENGTH: Record<PlanRole, number> = {
  commander: 6,
  planner: 5,
  section_lead: 4,
  contributor: 3,
  observer: 2,
  partner: 1,
};

export const ORG_ACTIONS = ['org.manage'] as const;
export type OrgAction = (typeof ORG_ACTIONS)[number];

export const PLAN_ACTIONS = [
  'plan.create',
  'plan.read',
  'plan.readReleasable',
  'plan.updateMeta',
  'plan.edit',
  'plan.editRestricted',
  'plan.comment',
  'plan.snapshot',
  'plan.restore',
  'plan.issue',
  'plan.approveCoa',
  'plan.setAiMode',
] as const;
export type PlanAction = (typeof PLAN_ACTIONS)[number];

/**
 * The permission matrix. `plan.edit` is unrestricted live editing; `plan.editRestricted` is live editing limited by
 * the update write policy (assigned documents, Cards and steps; see updatePolicy.ts).
 */
const PLAN_MATRIX: Record<PlanRole, readonly PlanAction[]> = {
  commander: [
    'plan.create',
    'plan.read',
    'plan.updateMeta',
    'plan.edit',
    'plan.comment',
    'plan.snapshot',
    'plan.restore',
    'plan.issue',
    'plan.approveCoa',
    'plan.setAiMode',
  ],
  planner: [
    'plan.create',
    'plan.read',
    'plan.updateMeta',
    'plan.edit',
    'plan.comment',
    'plan.snapshot',
    'plan.restore',
  ],
  section_lead: ['plan.read', 'plan.editRestricted', 'plan.comment'],
  contributor: ['plan.read', 'plan.editRestricted', 'plan.comment'],
  observer: ['plan.read'],
  partner: ['plan.readReleasable'],
};

export function canPlan(role: PlanRole | null | undefined, action: PlanAction): boolean {
  if (!role) return false;
  return PLAN_MATRIX[role].includes(action);
}

export function isPlanRole(role: string): role is PlanRole {
  return (PLAN_ROLES as readonly string[]).includes(role);
}

export function isRole(role: string): role is Role {
  return (ROLES as readonly string[]).includes(role);
}

/** A role granted to a user on a unit (inherited downward) or on a single plan. */
export interface Grant {
  id?: string;
  role: Role;
  unitId?: string | null;
  planId?: string | null;
  staffSection?: string | null;
  releasabilityGroup?: string | null;
}

export function isOrgAdmin(grants: readonly Grant[]): boolean {
  return grants.some((g) => g.role === 'org_admin');
}

export interface EffectiveRole {
  role: PlanRole;
  grant: Grant;
}

/**
 * The user's role on a plan: the strongest grant on the plan itself or on the plan's unit or any ancestor unit.
 * `unitAncestry` lists the plan's unit first, then its parent, up to the root. `org_admin` gives no plan access.
 */
export function effectivePlanRole(
  grants: readonly Grant[],
  target: { unitAncestry: readonly string[]; planId?: string | null },
): EffectiveRole | null {
  let best: EffectiveRole | null = null;
  for (const grant of grants) {
    if (!isPlanRole(grant.role)) continue;
    const applies =
      (grant.unitId != null && target.unitAncestry.includes(grant.unitId)) ||
      (grant.planId != null && target.planId != null && grant.planId === target.planId);
    if (!applies) continue;
    if (!best || PLAN_ROLE_STRENGTH[grant.role] > PLAN_ROLE_STRENGTH[best.role]) {
      best = { role: grant.role, grant };
    }
  }
  return best;
}

/** The user's role on a unit, for unit-level actions such as creating a plan. Plan-scoped grants do not count. */
export function effectiveUnitRole(grants: readonly Grant[], unitAncestry: readonly string[]): EffectiveRole | null {
  return effectivePlanRole(
    grants.filter((g) => g.planId == null),
    { unitAncestry },
  );
}

/** Roles a grant may use, by scope. Partners and observers may be granted on one plan; others on a unit. */
export function validateGrantScope(grant: Grant): string | null {
  if (grant.role === 'org_admin') {
    return grant.unitId == null && grant.planId == null
      ? null
      : 'An org admin grant applies to the whole organization.';
  }
  const hasUnit = grant.unitId != null;
  const hasPlan = grant.planId != null;
  if (hasUnit === hasPlan) return 'A grant applies to exactly one unit or one plan.';
  if (hasPlan && grant.role !== 'observer' && grant.role !== 'partner') {
    return 'Only observers and partners can be granted access to a single plan.';
  }
  if (grant.role === 'partner' && !grant.releasabilityGroup) {
    return 'A partner grant needs a releasability group.';
  }
  return null;
}

/** Ancestry of a unit from a parent map: the unit itself first, then each parent up to the root. */
export function unitAncestry(unitId: string, parentOf: ReadonlyMap<string, string | null>): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | null | undefined = unitId;
  while (current != null && !seen.has(current)) {
    chain.push(current);
    seen.add(current);
    current = parentOf.get(current);
  }
  return chain;
}

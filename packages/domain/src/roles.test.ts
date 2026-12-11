import { describe, expect, it } from 'vitest';
import {
  canPlan,
  effectivePlanRole,
  effectiveUnitRole,
  type Grant,
  isOrgAdmin,
  PLAN_ACTIONS,
  PLAN_ROLES,
  type PlanAction,
  type PlanRole,
  unitAncestry,
  validateGrantScope,
} from './roles';

// The full expected matrix: every role × every action has an explicit answer.
const EXPECTED: Record<PlanRole, Record<PlanAction, boolean>> = {
  commander: {
    'plan.create': true,
    'plan.read': true,
    'plan.readReleasable': false,
    'plan.updateMeta': true,
    'plan.edit': true,
    'plan.editRestricted': false,
    'plan.comment': true,
    'plan.snapshot': true,
    'plan.restore': true,
    'plan.issue': true,
    'plan.approveCoa': true,
    'plan.setAiMode': true,
  },
  planner: {
    'plan.create': true,
    'plan.read': true,
    'plan.readReleasable': false,
    'plan.updateMeta': true,
    'plan.edit': true,
    'plan.editRestricted': false,
    'plan.comment': true,
    'plan.snapshot': true,
    'plan.restore': true,
    'plan.issue': false,
    'plan.approveCoa': false,
    'plan.setAiMode': false,
  },
  section_lead: {
    'plan.create': false,
    'plan.read': true,
    'plan.readReleasable': false,
    'plan.updateMeta': false,
    'plan.edit': false,
    'plan.editRestricted': true,
    'plan.comment': true,
    'plan.snapshot': false,
    'plan.restore': false,
    'plan.issue': false,
    'plan.approveCoa': false,
    'plan.setAiMode': false,
  },
  contributor: {
    'plan.create': false,
    'plan.read': true,
    'plan.readReleasable': false,
    'plan.updateMeta': false,
    'plan.edit': false,
    'plan.editRestricted': true,
    'plan.comment': true,
    'plan.snapshot': false,
    'plan.restore': false,
    'plan.issue': false,
    'plan.approveCoa': false,
    'plan.setAiMode': false,
  },
  observer: {
    'plan.create': false,
    'plan.read': true,
    'plan.readReleasable': false,
    'plan.updateMeta': false,
    'plan.edit': false,
    'plan.editRestricted': false,
    'plan.comment': false,
    'plan.snapshot': false,
    'plan.restore': false,
    'plan.issue': false,
    'plan.approveCoa': false,
    'plan.setAiMode': false,
  },
  partner: {
    'plan.create': false,
    'plan.read': false,
    'plan.readReleasable': true,
    'plan.updateMeta': false,
    'plan.edit': false,
    'plan.editRestricted': false,
    'plan.comment': false,
    'plan.snapshot': false,
    'plan.restore': false,
    'plan.issue': false,
    'plan.approveCoa': false,
    'plan.setAiMode': false,
  },
};

describe('permission matrix', () => {
  for (const role of PLAN_ROLES) {
    for (const action of PLAN_ACTIONS) {
      it(`${role} ${EXPECTED[role][action] ? 'can' : 'cannot'} ${action}`, () => {
        expect(canPlan(role, action)).toBe(EXPECTED[role][action]);
      });
    }
  }

  it('no role grants nothing', () => {
    expect(canPlan(null, 'plan.read')).toBe(false);
  });
});

describe('role inheritance', () => {
  // division > brigade > battalion > company
  const parents = new Map<string, string | null>([
    ['div', null],
    ['bde', 'div'],
    ['bn', 'bde'],
    ['co', 'bn'],
    ['other-bn', 'bde'],
  ]);

  it('builds ancestry from the unit up to the root', () => {
    expect(unitAncestry('co', parents)).toEqual(['co', 'bn', 'bde', 'div']);
  });

  it('survives a cycle in bad data', () => {
    const cyclic = new Map<string, string | null>([
      ['a', 'b'],
      ['b', 'a'],
    ]);
    expect(unitAncestry('a', cyclic)).toEqual(['a', 'b']);
  });

  it('a role on a brigade applies to plans of its battalions and companies', () => {
    const grants: Grant[] = [{ role: 'planner', unitId: 'bde' }];
    expect(effectivePlanRole(grants, { unitAncestry: unitAncestry('co', parents) })?.role).toBe('planner');
  });

  it('a role on a battalion does not apply to its brigade or a sibling battalion', () => {
    const grants: Grant[] = [{ role: 'commander', unitId: 'bn' }];
    expect(effectivePlanRole(grants, { unitAncestry: unitAncestry('bde', parents) })).toBeNull();
    expect(effectivePlanRole(grants, { unitAncestry: unitAncestry('other-bn', parents) })).toBeNull();
  });

  it('picks the strongest of several grants', () => {
    const grants: Grant[] = [
      { role: 'observer', unitId: 'div' },
      { role: 'commander', unitId: 'bn' },
      { role: 'contributor', unitId: 'bde' },
    ];
    expect(effectivePlanRole(grants, { unitAncestry: unitAncestry('co', parents) })?.role).toBe('commander');
  });

  it('plan-scoped grants apply only to that plan', () => {
    const grants: Grant[] = [{ role: 'observer', planId: 'plan-1' }];
    const ancestry = unitAncestry('bn', parents);
    expect(effectivePlanRole(grants, { unitAncestry: ancestry, planId: 'plan-1' })?.role).toBe('observer');
    expect(effectivePlanRole(grants, { unitAncestry: ancestry, planId: 'plan-2' })).toBeNull();
    expect(effectiveUnitRole(grants, ancestry)).toBeNull();
  });

  it('org admin gives no plan access by itself', () => {
    const grants: Grant[] = [{ role: 'org_admin' }];
    expect(isOrgAdmin(grants)).toBe(true);
    expect(effectivePlanRole(grants, { unitAncestry: ['div'] })).toBeNull();
  });
});

describe('grant scope validation', () => {
  it('accepts valid grants', () => {
    expect(validateGrantScope({ role: 'org_admin' })).toBeNull();
    expect(validateGrantScope({ role: 'planner', unitId: 'bn' })).toBeNull();
    expect(validateGrantScope({ role: 'observer', planId: 'p' })).toBeNull();
    expect(validateGrantScope({ role: 'partner', planId: 'p', releasabilityGroup: 'COALITION' })).toBeNull();
  });

  it('rejects invalid grants', () => {
    expect(validateGrantScope({ role: 'org_admin', unitId: 'bn' })).not.toBeNull();
    expect(validateGrantScope({ role: 'planner' })).not.toBeNull();
    expect(validateGrantScope({ role: 'planner', unitId: 'bn', planId: 'p' })).not.toBeNull();
    expect(validateGrantScope({ role: 'planner', planId: 'p' })).not.toBeNull();
    expect(validateGrantScope({ role: 'partner', unitId: 'bn' })).not.toBeNull();
  });
});

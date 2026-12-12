/**
 * Row → response-shape mappers shared by routes.
 */
import type { grants, plans, snapshots, users } from '@openopord/db';
import type { AnyPlanView, GrantView, PlanStatus, PlanType, PlanView, Role, UserView } from '@openopord/domain';

type UserRow = Pick<typeof users.$inferSelect, 'id' | 'email' | 'name' | 'rankOrTitle'>;
type GrantRow = typeof grants.$inferSelect;
type PlanRow = typeof plans.$inferSelect;

export const userView = (u: UserRow): UserView => ({
  id: u.id,
  email: u.email,
  name: u.name,
  rankOrTitle: u.rankOrTitle,
});

export const grantView = (g: GrantRow): GrantView => ({
  id: g.id,
  role: g.role as Role,
  unitId: g.unitId,
  planId: g.planId,
  staffSection: g.staffSection,
  releasabilityGroup: g.releasabilityGroup,
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const planView = (p: PlanRow, myRole: string, myStaffSection: string | null): PlanView => ({
  id: p.id,
  unitId: p.unitId,
  title: p.title,
  type: p.type as PlanType,
  status: p.status as PlanStatus,
  packId: p.packId,
  packVersion: p.packVersion,
  missionReceivedAt: iso(p.missionReceivedAt),
  executionAt: iso(p.executionAt),
  endAt: iso(p.endAt),
  timeZone: p.timeZone,
  staffFraction: p.staffFraction,
  areaOfOperations: p.areaOfOperations,
  parentPlanId: p.parentPlanId,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
  myRole,
  myStaffSection,
});

/** A plan for the caller: the reduced view for partners (SPEC section 2), the full one for everyone else. */
export const planViewFor = (p: PlanRow, myRole: string, myStaffSection: string | null): AnyPlanView =>
  myRole === 'partner'
    ? {
        id: p.id,
        unitId: p.unitId,
        title: p.title,
        type: p.type as PlanType,
        status: p.status as PlanStatus,
        packId: p.packId,
        packVersion: p.packVersion,
        timeZone: p.timeZone,
        myRole: 'partner',
      }
    : planView(p, myRole, myStaffSection);

export type SnapshotRow = typeof snapshots.$inferSelect;

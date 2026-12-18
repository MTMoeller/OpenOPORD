/**
 * REST request schemas shared by the server (validation) and the web client (forms), plus response shapes.
 */
import { z } from 'zod';
import { ROLES } from './roles';
import { isValidTimeZone } from './time';

export const PLAN_TYPES = ['operation', 'exercise', 'contingency', 'support'] as const;
export type PlanType = (typeof PLAN_TYPES)[number];
export const PLAN_STATUSES = ['draft', 'issued', 'executing', 'complete'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export const ORDER_TYPES = ['WARNO', 'OPORD', 'FRAGO', 'ANNEX', 'OTHER'] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export const MIN_PASSWORD_LENGTH = 12;

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'));
const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
  .max(256, 'Use at most 256 characters.');
const name = z.string().trim().min(1, 'Required.').max(120);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const uuid = z.uuid();
const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Enter a valid date and time.')
  .nullable()
  .optional();

export const LoginBody = z.object({ email, password: z.string().min(1, 'Enter your password.').max(256) });
export type LoginBody = z.infer<typeof LoginBody>;

export const AcceptInviteBody = z.object({
  name,
  rankOrTitle: optionalText(60),
  email: email.optional(),
  password,
});
export type AcceptInviteBody = z.infer<typeof AcceptInviteBody>;

export const SetPasswordBody = z.object({ password });
export const ChangePasswordBody = z.object({ currentPassword: z.string().min(1).max(256), newPassword: password });

export const UnitBody = z.object({
  name,
  shortName: optionalText(40),
  echelon: optionalText(40),
  parentId: uuid.nullable(),
});
export type UnitBody = z.infer<typeof UnitBody>;

const role = z.enum(ROLES);

export const GrantBody = z.object({
  role,
  unitId: uuid.nullable().optional(),
  planId: uuid.nullable().optional(),
  staffSection: optionalText(40),
  releasabilityGroup: optionalText(40),
});
export type GrantBody = z.infer<typeof GrantBody>;

export const InviteBody = GrantBody.extend({ email: email.optional().nullable() });
export type InviteBody = z.infer<typeof InviteBody>;

export const MemberPatch = z.object({
  name: name.optional(),
  rankOrTitle: optionalText(60),
  disabled: z.boolean().optional(),
});

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use #RRGGBB.');
export const MarkingSettingsBody = z.object({
  systemMarkingId: z.string().min(1),
  ceilingId: z.string().min(1).nullable().optional(),
  markings: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(20),
        label: z.string().trim().min(1).max(60),
        abbrev: z.string().trim().min(1).max(20),
        rank: z.number().int().min(0).max(100),
        bannerColor: color,
        textColor: color,
      }),
    )
    .min(1)
    .max(20),
  releasability: z
    .array(z.object({ id: z.string().trim().min(1).max(40), label: z.string().trim().min(1).max(80) }))
    .max(50),
});

export const OrgPatch = z.object({ name: name.optional(), markings: MarkingSettingsBody.optional() });

const timeZone = z.string().refine(isValidTimeZone, 'Unknown time zone.');

export const CreatePlanBody = z.object({
  unitId: uuid,
  title: name,
  type: z.enum(PLAN_TYPES),
  packId: z.string().min(1).max(80),
  packVersion: z.string().min(1).max(40),
  missionReceivedAt: isoDate,
  executionAt: isoDate,
  endAt: isoDate,
  timeZone: timeZone.default('UTC'),
  areaOfOperations: optionalText(2000),
  parentPlanId: uuid.nullable().optional(),
});
export type CreatePlanBody = z.infer<typeof CreatePlanBody>;

export const UpdatePlanBody = z.object({
  title: name.optional(),
  type: z.enum(PLAN_TYPES).optional(),
  status: z.enum(PLAN_STATUSES).optional(),
  missionReceivedAt: isoDate,
  executionAt: isoDate,
  endAt: isoDate,
  timeZone: timeZone.optional(),
  areaOfOperations: optionalText(2000),
  staffFraction: z.number().gt(0).lt(1).optional(),
});
export type UpdatePlanBody = z.infer<typeof UpdatePlanBody>;

export const SnapshotBody = z.object({ label: optionalText(120) });
export const IssueOrderBody = z.object({ documentId: z.string().min(1).max(80) });
export const CreateDocumentBody = z.object({
  templateId: z.string().min(1).max(80),
  title: optionalText(200),
});

// ---------------------------------------------------------------------------------------------------------------
// Response shapes

export interface GrantView {
  id: string;
  role: (typeof ROLES)[number];
  unitId: string | null;
  planId: string | null;
  staffSection: string | null;
  releasabilityGroup: string | null;
}

export interface UserView {
  id: string;
  email: string | null;
  name: string;
  rankOrTitle: string | null;
}

export interface MemberView extends UserView {
  disabled: boolean;
  hasPassword: boolean;
  lastLoginAt: string | null;
  grants: GrantView[];
}

export interface UnitView {
  id: string;
  parentId: string | null;
  name: string;
  shortName: string | null;
  echelon: string | null;
}

export interface PlanView {
  id: string;
  unitId: string;
  title: string;
  type: PlanType;
  status: PlanStatus;
  packId: string;
  packVersion: string;
  missionReceivedAt: string | null;
  executionAt: string | null;
  endAt: string | null;
  timeZone: string;
  staffFraction: number;
  areaOfOperations: string | null;
  parentPlanId: string | null;
  createdAt: string;
  updatedAt: string;
  /** The caller's effective role on this plan. */
  myRole: string;
  myStaffSection: string | null;
}

/**
 * What a partner sees of a plan: enough to find it and to read the items released to them. Times, the area of
 * operations, the planning share and related plans are plan content, which partners do not get (SPEC section 2).
 */
export type PartnerPlanView = Pick<
  PlanView,
  'id' | 'unitId' | 'title' | 'type' | 'status' | 'packId' | 'packVersion' | 'timeZone'
> & { myRole: 'partner' };

/** A plan as the API returns it: in full to people with a role on it, reduced for partners. */
export type AnyPlanView = PlanView | PartnerPlanView;

export function isPartnerPlanView(plan: AnyPlanView): plan is PartnerPlanView {
  return plan.myRole === 'partner';
}

export interface ExportView {
  id: string;
  documentId: string;
  format: 'pdf' | 'docx';
  filename: string;
  size: number;
}

export interface SnapshotView {
  id: string;
  number: number;
  kind: 'issue' | 'manual' | 'pre-restore';
  label: string | null;
  orderType: string | null;
  orderNumber: string | null;
  overallMarking: string;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  exports: ExportView[];
}

export interface ActivityView {
  id: string;
  actorKind: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  summary: string;
  planId: string | null;
  createdAt: string;
}

export interface PlanMemberView extends UserView {
  role: string;
  staffSection: string | null;
}

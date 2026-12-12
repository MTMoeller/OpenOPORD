import type { DoctrinePack, PackSummary } from '@openopord/doctrine';
import type {
  ActivityView,
  AnyPlanView,
  CardData,
  GrantView,
  MarkingDef,
  MarkingSettings,
  MemberView,
  PartnerPlanView,
  PlanComparisonView,
  PlanContent,
  PlanMemberView,
  PlanView,
  ReleasableCard,
  SnapshotView,
  UnitView,
  UserView,
} from '@openopord/domain';

export type {
  ActivityView,
  AnyPlanView,
  CardData,
  DoctrinePack,
  GrantView,
  MarkingDef,
  MarkingSettings,
  MemberView,
  PackSummary,
  PartnerPlanView,
  PlanComparisonView,
  PlanContent,
  PlanMemberView,
  PlanView,
  ReleasableCard,
  SnapshotView,
  UnitView,
  UserView,
};

export interface PublicConfig {
  systemMarking: MarkingDef | null;
  oidc: { label: string } | null;
}

export interface Me {
  user: UserView & { hasPassword: boolean };
  org: { id: string; name: string };
  isOrgAdmin: boolean;
  grants: GrantView[];
  markings: MarkingSettings;
  aiPolicy: string;
}

export interface InviteInfo {
  orgName: string;
  email: string | null;
  role: string;
  roleLabel: string;
  unitName: string | null;
  planTitle: string | null;
  staffSection: string | null;
  expiresAt: string;
}

export interface InviteView {
  id: string;
  email: string | null;
  role: string;
  unitId: string | null;
  planId: string | null;
  staffSection: string | null;
  releasabilityGroup: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface OrgView {
  id: string;
  name: string;
  settings: { markings: MarkingSettings; aiPolicy: string };
}

export interface ReleasableView {
  group: string;
  groupLabel: string;
  overallMarking: string;
  cards: ReleasableCard[];
}

export interface CollabToken {
  token: string;
  documentName: string;
  readOnly: boolean;
}

export interface SnapshotDetail {
  snapshot: SnapshotView;
  content: PlanContent;
}

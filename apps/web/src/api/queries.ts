import { queryOptions, useQuery } from '@tanstack/react-query';
import { ApiError, api } from './client';
import type {
  ActivityView,
  AnyPlanView,
  DoctrinePack,
  InviteView,
  Me,
  MemberView,
  OrgView,
  PackSummary,
  PlanMemberView,
  PublicConfig,
  SnapshotView,
  UnitView,
} from './types';

export const configQuery = queryOptions({
  queryKey: ['config'],
  queryFn: () => api.get<PublicConfig>('/api/config'),
  staleTime: 5 * 60_000,
});

/** The signed-in person, or null when signed out. */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async () => {
    try {
      return await api.get<Me>('/api/auth/me');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },
  staleTime: 60_000,
});

export const unitsQuery = queryOptions({
  queryKey: ['units'],
  queryFn: () => api.get<UnitView[]>('/api/units'),
});

export const packsQuery = queryOptions({
  queryKey: ['packs'],
  queryFn: () => api.get<PackSummary[]>('/api/packs'),
  staleTime: Number.POSITIVE_INFINITY,
});

export const packQuery = (id: string, version: string) =>
  queryOptions({
    queryKey: ['pack', id, version],
    queryFn: () => api.get<DoctrinePack>(`/api/packs/${encodeURIComponent(id)}/${encodeURIComponent(version)}`),
    staleTime: Number.POSITIVE_INFINITY,
  });

export const plansQuery = queryOptions({
  queryKey: ['plans'],
  queryFn: () => api.get<AnyPlanView[]>('/api/plans'),
});

export const planQuery = (id: string) =>
  queryOptions({
    queryKey: ['plan', id],
    queryFn: () => api.get<AnyPlanView>(`/api/plans/${id}`),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
  });

export const planMembersQuery = (id: string) =>
  queryOptions({
    queryKey: ['plan', id, 'members'],
    queryFn: () => api.get<PlanMemberView[]>(`/api/plans/${id}/members`),
  });

export const planActivityQuery = (id: string) =>
  queryOptions({
    queryKey: ['plan', id, 'activity'],
    queryFn: () => api.get<ActivityView[]>(`/api/plans/${id}/activity`),
  });

export const snapshotsQuery = (id: string) =>
  queryOptions({
    queryKey: ['plan', id, 'snapshots'],
    queryFn: () => api.get<SnapshotView[]>(`/api/plans/${id}/snapshots`),
  });

export const orgQuery = queryOptions({
  queryKey: ['admin', 'org'],
  queryFn: () => api.get<OrgView>('/api/admin/org'),
});

export const membersQuery = queryOptions({
  queryKey: ['admin', 'members'],
  queryFn: () => api.get<MemberView[]>('/api/admin/members'),
});

export const invitesQuery = queryOptions({
  queryKey: ['admin', 'invites'],
  queryFn: () => api.get<InviteView[]>('/api/admin/invites'),
});

export const adminPlansQuery = queryOptions({
  queryKey: ['admin', 'plans'],
  queryFn: () => api.get<{ id: string; title: string; unitId: string }[]>('/api/admin/plans'),
});

export const adminActivityQuery = queryOptions({
  queryKey: ['admin', 'activity'],
  queryFn: () => api.get<ActivityView[]>('/api/admin/activity'),
});

/** The signed-in person; only call inside the signed-in part of the app. */
export function useMe(): Me {
  const { data } = useQuery(meQuery);
  if (!data) throw new Error('useMe() outside the signed-in app');
  return data;
}

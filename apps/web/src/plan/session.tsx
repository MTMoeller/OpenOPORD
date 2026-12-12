import { HocuspocusProvider } from '@hocuspocus/provider';
import type { DoctrinePack } from '@openopord/doctrine';
import {
  type Actor,
  type CardData,
  type DocumentMeta,
  fragmentName,
  type LinkData,
  type MarkingSettings,
  type PlanMemberView,
  type PlanView,
  ROOTS,
  readCards,
  readDocuments,
  readLinks,
  readProcess,
  readThreads,
  type StepState,
  type ThreadData,
  type WriteContext,
} from '@openopord/domain';
import { fragmentToJson } from '@openopord/editor-schema';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import * as Y from 'yjs';
import { api } from '../api/client';
import type { CollabToken } from '../api/types';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

/** Why the server ended this plan session: a refused edit or changed access. */
export interface SessionEnd {
  kind: 'forbidden' | 'access-changed' | 'auth';
  reason: string;
}

export interface Presence {
  clientId: number;
  userId: string;
  name: string;
  color: string;
}

export interface LiveSession {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  destroy: () => void;
}

/** Colors for presence carets: white text on each passes WCAG AA. */
const PRESENCE_COLORS = ['#1f5fa8', '#a3299b', '#b42318', '#0b6e4f', '#8a4b08', '#4b3fb0', '#00616f', '#6b4f00'];

export function presenceColor(userId: string): string {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PRESENCE_COLORS[h % PRESENCE_COLORS.length] as string;
}

export function collabUrl(): string {
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/collab`;
}

/**
 * Connects to the plan's live document. The token is fetched for every (re)connection, so an expired session or a
 * changed role is noticed. `onEnd` fires when the server ends the session; the caller then starts a fresh one, which
 * discards any local change the server refused.
 */
export function connectPlan(
  planId: string,
  user: { id: string; name: string },
  handlers: {
    onStatus: (status: ConnectionStatus) => void;
    onSynced: () => void;
    onEnd: (end: SessionEnd) => void;
  },
): LiveSession {
  const doc = new Y.Doc();
  let ended = false;
  const end = (e: SessionEnd) => {
    if (ended) return;
    ended = true;
    handlers.onEnd(e);
  };
  const provider = new HocuspocusProvider({
    url: collabUrl(),
    name: `plan:${planId}`,
    document: doc,
    token: async () => (await api.post<CollabToken>(`/api/plans/${planId}/collab-token`)).token,
    onStatus: ({ status }) => handlers.onStatus(status as ConnectionStatus),
    onSynced: () => handlers.onSynced(),
    onAuthenticationFailed: ({ reason }) => end({ kind: 'auth', reason }),
    onClose: ({ event }) => {
      const reason = event?.reason ?? '';
      if (reason.startsWith('forbidden:')) end({ kind: 'forbidden', reason: reason.slice(10).trim() });
      else if (reason.startsWith('access-changed:')) end({ kind: 'access-changed', reason: reason.slice(15).trim() });
    },
  });
  provider.setAwarenessField('user', { id: user.id, name: user.name, color: presenceColor(user.id) });
  return {
    doc,
    provider,
    destroy: () => {
      ended = true;
      provider.destroy();
      doc.destroy();
    },
  };
}

export interface PlanContextValue {
  plan: PlanView;
  pack: DoctrinePack;
  members: PlanMemberView[];
  settings: MarkingSettings;
  doc: Y.Doc;
  provider: HocuspocusProvider;
  status: ConnectionStatus;
  /** What the server lets this person write; the UI offers only these edits. */
  ctx: WriteContext;
  readOnly: boolean;
  actor: Actor;
  user: { id: string; name: string; color: string };
}

export const PlanContext = createContext<PlanContextValue | null>(null);

export function usePlan(): PlanContextValue {
  const value = useContext(PlanContext);
  if (!value) throw new Error('usePlan() outside a plan');
  return value;
}

/** Re-renders when anything under the given roots changes. */
export function useYVersion(doc: Y.Doc, roots: readonly string[]): number {
  const [version, setVersion] = useState(0);
  const key = roots.join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key captures the roots.
  useEffect(() => {
    const types = roots.map((r) => (r.startsWith('doc:') ? doc.getXmlFragment(r) : doc.getMap(r)));
    const bump = () => setVersion((v) => v + 1);
    for (const t of types) t.observeDeep(bump);
    setVersion((v) => v + 1);
    return () => {
      for (const t of types) t.unobserveDeep(bump);
    };
  }, [doc, key]);
  return version;
}

export function useCards(): CardData[] {
  const { doc } = usePlan();
  const v = useYVersion(doc, [ROOTS.cards]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: v signals changes inside doc.
  return useMemo(() => readCards(doc), [doc, v]);
}

export function useLinks(): LinkData[] {
  const { doc } = usePlan();
  const v = useYVersion(doc, [ROOTS.links]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: v signals changes inside doc.
  return useMemo(() => readLinks(doc), [doc, v]);
}

export function useDocuments(): DocumentMeta[] {
  const { doc } = usePlan();
  const v = useYVersion(doc, [ROOTS.documents]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: v signals changes inside doc.
  return useMemo(() => readDocuments(doc), [doc, v]);
}

export function useProcess(): Record<string, StepState> {
  const { doc } = usePlan();
  const v = useYVersion(doc, [ROOTS.process]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: v signals changes inside doc.
  return useMemo(() => readProcess(doc), [doc, v]);
}

export function useThreads(): ThreadData[] {
  const { doc } = usePlan();
  const v = useYVersion(doc, [ROOTS.threads]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: v signals changes inside doc.
  return useMemo(() => readThreads(doc), [doc, v]);
}

/** Documents with their bodies as ProseMirror JSON (for usage, markings and section labels). */
export function useDocumentBodies(): { id: string; title: string; content: unknown }[] {
  const { doc } = usePlan();
  const documents = useDocuments();
  const roots = useMemo(() => documents.map((d) => fragmentName(d.id)), [documents]);
  const v = useYVersion(doc, roots);
  // biome-ignore lint/correctness/useExhaustiveDependencies: v signals changes inside doc.
  return useMemo(
    () =>
      documents.map((d) => ({
        id: d.id,
        title: d.title,
        content: fragmentToJson(doc.getXmlFragment(fragmentName(d.id))),
      })),
    [documents, doc, v],
  );
}

/** People connected to this plan right now, from the collaboration awareness. */
export function usePresence(): Presence[] {
  const { provider } = usePlan();
  const [list, setList] = useState<Presence[]>([]);
  useEffect(() => {
    const awareness = provider.awareness;
    if (!awareness) return;
    const read = () => {
      const out: Presence[] = [];
      for (const [clientId, state] of awareness.getStates()) {
        const u = (state as { user?: { id?: string; name?: string; color?: string } }).user;
        if (u?.id && u.name) out.push({ clientId, userId: u.id, name: u.name, color: u.color ?? '#1f5fa8' });
      }
      setList(out);
    };
    read();
    awareness.on('change', read);
    return () => awareness.off('change', read);
  }, [provider]);
  return list;
}

export function memberName(members: readonly PlanMemberView[], id: string | null | undefined): string {
  if (!id) return '—';
  const m = members.find((x) => x.id === id);
  return m ? `${m.rankOrTitle ? `${m.rankOrTitle} ` : ''}${m.name}` : 'Former member';
}

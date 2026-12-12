import { bannerText, DEFAULT_MARKING_SETTINGS, type MarkingDef, screenMarking, systemMarking } from '@openopord/domain';
import { Banner } from '@openopord/ui';
import { useQuery } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { configQuery, meQuery } from '../api/queries';

/** What the current screen shows: the markings of its content and any releasability caveat. */
export interface ScreenContent {
  markingIds: readonly (string | null | undefined)[];
  releasabilityLabels?: readonly string[];
}

const SetContent = createContext<(key: string, content: ScreenContent | null) => void>(() => {});

/**
 * Holds the banner for every screen: the system marking, raised to the highest marking of the content on screen
 * (SPEC section 3, item 1). Several parts of a screen can report content (the plan, a comparison of old versions);
 * the banner covers all of them. Renders the banner at the top and the bottom.
 */
export function MarkingFrame({ children }: { children: ReactNode }) {
  const [contents, setContents] = useState<ReadonlyMap<string, ScreenContent>>(() => new Map());
  const setContent = useCallback((key: string, content: ScreenContent | null) => {
    setContents((prev) => {
      const next = new Map(prev);
      if (content) next.set(key, content);
      else next.delete(key);
      return next;
    });
  }, []);
  const config = useQuery(configQuery);
  const me = useQuery(meQuery);

  const markingIds = useMemo(() => [...contents.values()].flatMap((c) => c.markingIds), [contents]);
  const labels = useMemo(
    () => [...new Set([...contents.values()].flatMap((c) => c.releasabilityLabels ?? []))],
    [contents],
  );
  const def: MarkingDef = useMemo(() => {
    const settings = me.data?.markings;
    if (settings) return screenMarking(settings, markingIds);
    return config.data?.systemMarking ?? systemMarking(DEFAULT_MARKING_SETTINGS);
  }, [me.data, config.data, markingIds]);
  const text = bannerText(def, labels);

  return (
    <SetContent.Provider value={setContent}>
      <div className="flex min-h-dvh flex-col">
        <a
          href="#main"
          className="sr-only z-50 rounded bg-surface px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-8 focus:left-2"
        >
          Skip to content
        </a>
        <Banner position="top" text={text} background={def.bannerColor} color={def.textColor} />
        <div className="flex flex-1 flex-col">{children}</div>
        <Banner position="bottom" text={text} background={def.bannerColor} color={def.textColor} />
      </div>
    </SetContent.Provider>
  );
}

/** Raises the screen banner to the content's highest marking while the calling component is shown. */
export function useScreenContent(content: ScreenContent | null): void {
  const set = useContext(SetContent);
  const id = useId();
  const key = content ? `${content.markingIds.join('|')}#${(content.releasabilityLabels ?? []).join('|')}` : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key captures the content.
  useEffect(() => {
    set(id, content);
    return () => set(id, null);
  }, [set, id, key]);
}

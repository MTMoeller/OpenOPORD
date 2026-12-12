/**
 * Markings and releasability (SPEC section 3, item 1). The organization configures a ranked marking list, the system
 * marking, an optional ceiling and releasability groups for partners.
 *
 * - The system marking is the banner on every screen. A screen that shows plan content shows the higher of the
 *   system marking and the highest marking of that content (`screenMarking`).
 * - The ceiling is the highest marking content on this instance may carry. It defaults to the highest configured
 *   marking, so an UNCLASSIFIED system can still hold CUI content.
 * - Products (orders, exports) carry the highest marking of their contents (`highestMarking`).
 */

export interface MarkingDef {
  id: string;
  /** Banner text, for example "UNCLASSIFIED". */
  label: string;
  /** Portion-marking abbreviation, for example "U". */
  abbrev: string;
  /** Higher rank = more restrictive. */
  rank: number;
  bannerColor: string;
  textColor: string;
}

export interface ReleasabilityGroup {
  id: string;
  label: string;
}

export interface MarkingSettings {
  /** The banner on every screen. */
  systemMarkingId: string;
  /** The highest marking content may carry; the highest configured marking when unset. */
  ceilingId?: string | null;
  markings: MarkingDef[];
  releasability: ReleasabilityGroup[];
}

export const DEFAULT_MARKING_SETTINGS: MarkingSettings = {
  systemMarkingId: 'U',
  markings: [
    { id: 'U', label: 'UNCLASSIFIED', abbrev: 'U', rank: 0, bannerColor: '#007A33', textColor: '#FFFFFF' },
    { id: 'CUI', label: 'CUI', abbrev: 'CUI', rank: 1, bannerColor: '#502B85', textColor: '#FFFFFF' },
  ],
  releasability: [{ id: 'COALITION', label: 'REL TO COALITION' }],
};

export function sortedMarkings(settings: MarkingSettings): MarkingDef[] {
  return [...settings.markings].sort((a, b) => a.rank - b.rank);
}

export function findMarking(settings: MarkingSettings, id: string | null | undefined): MarkingDef | undefined {
  if (id == null) return undefined;
  return settings.markings.find((m) => m.id === id);
}

export function lowestMarking(settings: MarkingSettings): MarkingDef {
  const first = sortedMarkings(settings)[0];
  if (!first) throw new Error('No markings configured');
  return first;
}

export function highestConfiguredMarking(settings: MarkingSettings): MarkingDef {
  const all = sortedMarkings(settings);
  const last = all[all.length - 1];
  if (!last) throw new Error('No markings configured');
  return last;
}

export function systemMarking(settings: MarkingSettings): MarkingDef {
  return findMarking(settings, settings.systemMarkingId) ?? highestConfiguredMarking(settings);
}

/** The highest marking content may carry. */
export function ceilingMarking(settings: MarkingSettings): MarkingDef {
  return findMarking(settings, settings.ceilingId) ?? highestConfiguredMarking(settings);
}

/**
 * The highest marking among `ids`. Missing ids (unmarked content) count as the lowest marking. Unknown ids count as
 * the highest configured marking, so a typo or a deleted marking can only over-mark, never under-mark.
 */
export function highestMarking(settings: MarkingSettings, ids: Iterable<string | null | undefined>): MarkingDef {
  let best = lowestMarking(settings);
  for (const id of ids) {
    if (id == null || id === '') continue;
    const def = findMarking(settings, id) ?? highestConfiguredMarking(settings);
    if (def.rank > best.rank) best = def;
  }
  return best;
}

/** The banner of a screen that shows content: never below the system marking, never below the content. */
export function screenMarking(
  settings: MarkingSettings,
  contentIds: Iterable<string | null | undefined> = [],
): MarkingDef {
  const content = highestMarking(settings, contentIds);
  const system = systemMarking(settings);
  return content.rank > system.rank ? content : system;
}

/** Content may not carry a marking above the ceiling. */
export function isAllowedMarking(settings: MarkingSettings, id: string): boolean {
  const def = findMarking(settings, id);
  if (!def) return false;
  return def.rank <= ceilingMarking(settings).rank;
}

export function allowedMarkings(settings: MarkingSettings): MarkingDef[] {
  const ceiling = ceilingMarking(settings).rank;
  return sortedMarkings(settings).filter((m) => m.rank <= ceiling);
}

/** "(U)", "(CUI)" */
export function portionMark(def: MarkingDef): string {
  return `(${def.abbrev})`;
}

/** Banner text with releasability, for example "CUI//REL TO COALITION". */
export function bannerText(def: MarkingDef, releasabilityLabels: readonly string[] = []): string {
  if (releasabilityLabels.length === 0) return def.label;
  return `${def.label}//${releasabilityLabels.join(', ')}`;
}

/**
 * A releasability list: an order heading stores it as one attribute of comma-separated group ids, a Card as an
 * array. Blank and repeated ids are dropped.
 */
export function parseReleasability(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const ids = items.filter((v): v is string => typeof v === 'string').map((v) => v.trim());
  return [...new Set(ids.filter(Boolean))];
}

/** The attribute value an order heading stores for its releasability: null when it is released to nobody. */
export function formatReleasability(groups: readonly string[]): string | null {
  const ids = parseReleasability([...groups]);
  return ids.length > 0 ? ids.join(',') : null;
}

/**
 * The groups a product may be released to: those that every portion in it (each paragraph and each Card it shows)
 * is released to. A product with no portions is released to nobody.
 */
export function commonReleasability(portions: readonly (readonly string[])[]): string[] {
  const [first, ...rest] = portions;
  if (!first) return [];
  return parseReleasability([...first]).filter((id) => rest.every((p) => p.includes(id)));
}

/** Banner labels for releasability groups, in the order the settings list them; unknown ids show as they are. */
export function releasabilityLabels(settings: MarkingSettings, ids: readonly string[]): string[] {
  const known = settings.releasability.filter((g) => ids.includes(g.id)).map((g) => g.label);
  const unknown = ids.filter((id) => !settings.releasability.some((g) => g.id === id));
  return [...known, ...unknown];
}

/**
 * The portion mark for a marking id and releasability: "(CUI)", "(CUI//REL TO COALITION)", or "(REL TO COALITION)"
 * for unmarked content that is released. Empty when neither is set; an unknown marking id shows as it is.
 */
export function portionMarkFor(
  settings: MarkingSettings,
  markingId: string | null | undefined,
  releasability: readonly string[] = [],
): string {
  const def = markingId ? settings.markings.find((m) => m.id === markingId) : undefined;
  const parts = [def ? def.abbrev : markingId, releasabilityLabels(settings, releasability).join(', ')].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? `(${parts.join('//')})` : '';
}

/** Items visible to a partner are those whose releasability includes the partner's group. */
export function isReleasableTo(releasability: readonly string[] | null | undefined, group: string): boolean {
  return (releasability ?? []).includes(group);
}

export function validateMarkingSettings(settings: MarkingSettings): string[] {
  const errors: string[] = [];
  if (settings.markings.length === 0) errors.push('Configure at least one marking.');
  const ids = new Set<string>();
  const ranks = new Set<number>();
  for (const m of settings.markings) {
    if (!m.id.trim()) errors.push('Every marking needs an id.');
    if (ids.has(m.id)) errors.push(`Marking id "${m.id}" is used twice.`);
    if (ranks.has(m.rank)) errors.push(`Two markings share rank ${m.rank}.`);
    if (!m.label.trim()) errors.push(`Marking "${m.id}" needs a label.`);
    if (!/^#[0-9a-fA-F]{6}$/.test(m.bannerColor) || !/^#[0-9a-fA-F]{6}$/.test(m.textColor)) {
      errors.push(`Marking "${m.id}" needs colors in #RRGGBB form.`);
    }
    ids.add(m.id);
    ranks.add(m.rank);
  }
  if (!ids.has(settings.systemMarkingId)) errors.push('The system marking must be one of the markings.');
  if (settings.ceilingId != null && settings.ceilingId !== '') {
    const ceiling = settings.markings.find((m) => m.id === settings.ceilingId);
    const system = settings.markings.find((m) => m.id === settings.systemMarkingId);
    if (!ceiling) errors.push('The highest allowed marking must be one of the markings.');
    else if (system && system.rank > ceiling.rank) {
      errors.push('The system marking cannot be higher than the highest allowed marking.');
    }
  }
  const groupIds = new Set<string>();
  for (const g of settings.releasability) {
    if (!g.id.trim() || !g.label.trim()) errors.push('Every releasability group needs an id and a label.');
    if (groupIds.has(g.id)) errors.push(`Releasability group "${g.id}" is used twice.`);
    groupIds.add(g.id);
  }
  return errors;
}

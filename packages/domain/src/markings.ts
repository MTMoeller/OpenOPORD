/**
 * Markings and releasability (SPEC section 3, item 1). The organization configures a ranked marking list, the system
 * marking (the highest marking this instance may hold) and releasability groups for partners.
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
  systemMarkingId: string;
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

/** Content may not carry a marking above the system marking. */
export function isAllowedMarking(settings: MarkingSettings, id: string): boolean {
  const def = findMarking(settings, id);
  if (!def) return false;
  return def.rank <= systemMarking(settings).rank;
}

export function allowedMarkings(settings: MarkingSettings): MarkingDef[] {
  const ceiling = systemMarking(settings).rank;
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
  const groupIds = new Set<string>();
  for (const g of settings.releasability) {
    if (!g.id.trim() || !g.label.trim()) errors.push('Every releasability group needs an id and a label.');
    if (groupIds.has(g.id)) errors.push(`Releasability group "${g.id}" is used twice.`);
    groupIds.add(g.id);
  }
  return errors;
}

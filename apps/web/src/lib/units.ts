import type { GrantView, UnitView } from '@openopord/domain';

/** Units in tree order with their depth, for indented pickers and trees. */
export function unitTree(units: readonly UnitView[]): { unit: UnitView; depth: number }[] {
  const children = new Map<string | null, UnitView[]>();
  for (const u of units) {
    const list = children.get(u.parentId) ?? [];
    list.push(u);
    children.set(u.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  const ids = new Set(units.map((u) => u.id));
  const out: { unit: UnitView; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const u of children.get(parent) ?? []) {
      out.push({ unit: u, depth });
      walk(u.id, depth + 1);
    }
  };
  walk(null, 0);
  // Units whose parent is not visible start their own branch.
  for (const u of units) {
    if (u.parentId && !ids.has(u.parentId) && !out.some((o) => o.unit.id === u.id)) {
      out.push({ unit: u, depth: 0 });
      walk(u.id, 1);
    }
  }
  return out;
}

/** The unit and everything below it. */
export function subtree(units: readonly UnitView[], rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const u of units) {
      if (u.parentId && result.has(u.parentId) && !result.has(u.id)) {
        result.add(u.id);
        grew = true;
      }
    }
  }
  return result;
}

/** Units where this person may create plans (commander or planner there or above). The server checks again. */
export function creatableUnits(units: readonly UnitView[], grants: readonly GrantView[]): Set<string> {
  const out = new Set<string>();
  for (const g of grants) {
    if (g.unitId && (g.role === 'commander' || g.role === 'planner')) {
      for (const id of subtree(units, g.unitId)) out.add(id);
    }
  }
  return out;
}

export const indent = (depth: number) => `${'  '.repeat(depth)}${depth > 0 ? '└ ' : ''}`;

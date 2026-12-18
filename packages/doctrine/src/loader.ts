/**
 * Loads doctrine packs from disk (Node only). Layout: <root>/<pack id>/<version>/{pack,process,orders,terms,
 * checklists,risk,factors,coa}.yaml. `risk.yaml` and `coa.yaml` are optional.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { checkPackConsistency, type DoctrinePack, DoctrinePackSchema, type PackSummary, summarize } from './schema';

export const DEFAULT_PACKS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'packs');

export class PackError extends Error {
  constructor(
    message: string,
    readonly packDir: string,
    readonly issues: string[],
  ) {
    super(`${message} (${packDir}):\n- ${issues.join('\n- ')}`);
  }
}

function readYaml(file: string): unknown {
  return parse(readFileSync(file, 'utf8'));
}

export function loadPack(packDir: string): DoctrinePack {
  const file = (name: string) => path.join(packDir, `${name}.yaml`);
  const optional = (name: string) => (existsSync(file(name)) ? readYaml(file(name)) : undefined);
  const raw = {
    manifest: readYaml(file('pack')),
    process: readYaml(file('process')),
    orders: readYaml(file('orders')),
    terms: optional('terms') ?? {},
    checklists: optional('checklists') ?? { checklists: [] },
    risk: optional('risk'),
    factors: optional('factors') ?? { factors: [] },
    coa: optional('coa'),
  };
  const parsed = DoctrinePackSchema.safeParse(raw);
  if (!parsed.success) {
    throw new PackError(
      'Invalid doctrine pack',
      packDir,
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    );
  }
  const pack = parsed.data;
  const consistency = checkPackConsistency(pack);
  if (consistency.length > 0) throw new PackError('Inconsistent doctrine pack', packDir, consistency);
  const expectedDir = path.join(pack.manifest.id, pack.manifest.version);
  if (!packDir.replace(/\\/g, '/').endsWith(expectedDir.replace(/\\/g, '/'))) {
    throw new PackError('Pack folder does not match its id and version', packDir, [`expected …/${expectedDir}`]);
  }
  return pack;
}

const isDir = (p: string) => statSync(p).isDirectory();

/** Loads every pack version under `root`. Throws on the first invalid pack so CI catches bad pack files. */
export function loadPacks(root = DEFAULT_PACKS_DIR): DoctrinePack[] {
  const packs: DoctrinePack[] = [];
  for (const id of readdirSync(root).sort()) {
    const idDir = path.join(root, id);
    if (!isDir(idDir)) continue;
    for (const version of readdirSync(idDir).sort()) {
      const dir = path.join(idDir, version);
      if (isDir(dir)) packs.push(loadPack(dir));
    }
  }
  return packs;
}

export class PackRegistry {
  private readonly byKey = new Map<string, DoctrinePack>();

  constructor(packs: DoctrinePack[]) {
    for (const p of packs) this.byKey.set(`${p.manifest.id}@${p.manifest.version}`, p);
  }

  static fromDisk(root = DEFAULT_PACKS_DIR): PackRegistry {
    return new PackRegistry(loadPacks(root));
  }

  get(id: string, version: string): DoctrinePack | undefined {
    return this.byKey.get(`${id}@${version}`);
  }

  /** Newest version of a pack. */
  latest(id: string): DoctrinePack | undefined {
    return this.list()
      .filter((p) => p.id === id)
      .map((p) => this.get(p.id, p.version))
      .at(-1);
  }

  list(): PackSummary[] {
    return Array.from(this.byKey.values())
      .map(summarize)
      .sort((a, b) => a.id.localeCompare(b.id) || compareVersions(a.version, b.version));
  }
}

function compareVersions(a: string, b: string): number {
  const [ay, an] = a.split('.').map(Number);
  const [by, bn] = b.split('.').map(Number);
  return (ay ?? 0) - (by ?? 0) || (an ?? 0) - (bn ?? 0);
}

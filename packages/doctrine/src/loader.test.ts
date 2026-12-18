import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CARD_TYPES } from '@openopord/domain';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PACKS_DIR, loadPack, loadPacks, PackError, PackRegistry } from './loader';
import { cardTypeLabel, findOrderFormat, type ParagraphNode, packLists, riskLevel } from './schema';

describe('shipped packs', () => {
  const packs = loadPacks();

  it('loads all five shipped packs', () => {
    expect(packs.map((p) => p.manifest.id).sort()).toEqual([
      'generic-operation',
      'nato-copd',
      'us-army-mdmp',
      'us-army-tlp',
      'us-joint-jpp',
    ]);
  });

  it('uses only known Card types in order formats and terms', () => {
    const known = new Set<string>(CARD_TYPES);
    for (const pack of packs) {
      const walk = (nodes: ParagraphNode[]) => {
        for (const n of nodes) {
          for (const list of n.cardLists ?? [])
            expect(known.has(list.cardType), `${pack.manifest.id}:${n.key}`).toBe(true);
          walk(n.children ?? []);
        }
      };
      for (const f of pack.orders.formats) walk(f.paragraphs);
      for (const t of Object.keys(pack.terms.cardTypes)) expect(known.has(t)).toBe(true);
    }
  });

  it('flags every doctrinal pack that has not been reviewed', () => {
    for (const pack of packs.filter((p) => p.manifest.kind !== 'non-doctrinal')) {
      expect(pack.manifest.review.status).toBe('unreviewed');
    }
  });

  it('gives every planning factor a source or a TODO(SME)', () => {
    for (const pack of packs) {
      for (const f of pack.factors.factors) expect(Boolean(f.source || f.todo), f.id).toBe(true);
    }
  });

  it('defines the MDMP formats and its seven steps', () => {
    const registry = PackRegistry.fromDisk();
    const mdmp = registry.latest('us-army-mdmp');
    expect(mdmp?.process.steps.map((s) => s.id)).toEqual([
      'receipt-of-mission',
      'mission-analysis',
      'coa-development',
      'coa-analysis',
      'coa-comparison',
      'coa-approval',
      'orders-production',
    ]);
    expect(mdmp && findOrderFormat(mdmp, 'opord')?.paragraphs.map((p) => p.title)).toEqual([
      'Situation',
      'Mission',
      'Execution',
      'Sustainment',
      'Command and signal',
    ]);
    expect(mdmp && cardTypeLabel(mdmp, 'Question')).toBe('RFI');
  });

  it('covers every cell of each risk matrix', () => {
    for (const pack of packs) {
      if (!pack.risk) continue;
      for (const s of pack.risk.severity) {
        for (const p of pack.risk.probability) {
          expect(riskLevel(pack, s.id, p.id), `${pack.manifest.id} ${s.id}×${p.id}`).not.toBeNull();
        }
      }
    }
    const mdmp = packs.find((p) => p.manifest.id === 'us-army-mdmp');
    if (!mdmp) throw new Error('missing pack');
    expect(riskLevel(mdmp, 'catastrophic', 'frequent')).toBe('eh');
    expect(riskLevel(mdmp, 'negligible', 'unlikely')).toBe('l');
  });

  it('offers the risk matrix wording as Card field options', () => {
    const mdmp = packs.find((p) => p.manifest.id === 'us-army-mdmp');
    if (!mdmp?.risk) throw new Error('missing pack');
    const lists = packLists(mdmp);
    expect(lists['risk.levels']?.map((o) => o.value)).toEqual(mdmp.risk.levels.map((l) => l.id));
    expect(lists['risk.levels']?.find((o) => o.value === 'h')?.label).toBe(
      mdmp.risk.levels.find((l) => l.id === 'h')?.label,
    );
    expect(lists['risk.probability']).toHaveLength(mdmp.risk.probability.length);
    expect(lists['risk.severity']).toHaveLength(mdmp.risk.severity.length);
    expect(packLists({ ...mdmp, risk: undefined })).toEqual({});
    expect(packLists(null)).toEqual({});
  });
});

describe('validation', () => {
  function copyPack(mutate: (dir: string) => void): string {
    const root = mkdtempSync(path.join(tmpdir(), 'packs-'));
    const src = path.join(DEFAULT_PACKS_DIR, 'generic-operation', '2026.1');
    const dir = path.join(root, 'generic-operation', '2026.1');
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(src)) writeFileSync(path.join(dir, f), readFileSync(path.join(src, f)));
    mutate(dir);
    return dir;
  }

  it('rejects a todo without the TODO(SME) prefix', () => {
    const dir = copyPack((d) => {
      const file = path.join(d, 'process.yaml');
      writeFileSync(file, `${readFileSync(file, 'utf8')}todo: check this later\n`);
    });
    expect(() => loadPack(dir)).toThrow(PackError);
  });

  it('rejects step shares that add up to more than 1', () => {
    const dir = copyPack((d) => {
      const file = path.join(d, 'process.yaml');
      writeFileSync(file, readFileSync(file, 'utf8').replace('share: 0.2,', 'share: 0.9,'));
    });
    expect(() => loadPack(dir)).toThrow(/more than 1/);
  });

  it('rejects a risk matrix with a missing cell', () => {
    const dir = copyPack((d) => {
      const file = path.join(d, 'risk.yaml');
      writeFileSync(
        file,
        readFileSync(file, 'utf8').replace('minor: { high: m, medium: l, low: l }', 'minor: { high: m }'),
      );
    });
    expect(() => loadPack(dir)).toThrow(/no level/);
  });

  it('rejects a planning factor without a value source or todo', () => {
    const dir = copyPack((d) => {
      writeFileSync(path.join(d, 'factors.yaml'), 'factors:\n  - { id: x, label: X, unit: km, value: 3 }\n');
    });
    expect(() => loadPack(dir)).toThrow(PackError);
  });
});

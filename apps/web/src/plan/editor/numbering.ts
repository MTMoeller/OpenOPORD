import { type LevelFormat, numberParagraphs, parseReleasability } from '@openopord/domain';
import { Extension } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface NumberingOptions {
  formats: readonly LevelFormat[];
  /** The portion mark for a heading's marking and releasability, for example "(U//REL TO COALITION)". */
  portion: (markingId: string | null, releasability: readonly string[]) => string;
}

export const numberingKey = new PluginKey<DecorationSet>('orderNumbering');

function decorate(doc: PmNode, options: NumberingOptions): DecorationSet {
  const headings: { pos: number; node: PmNode }[] = [];
  doc.forEach((node, offset) => {
    if (node.type.name === 'orderHeading') headings.push({ pos: offset, node });
  });
  const numbers = numberParagraphs(
    headings.map((h) => Number(h.node.attrs.level ?? 1)),
    options.formats,
  );
  return DecorationSet.create(
    doc,
    headings.map(({ pos, node }, i) =>
      Decoration.node(pos, pos + node.nodeSize, {
        'data-number': numbers[i]?.label ?? '',
        'data-underline': String(numbers[i]?.underline ?? false),
        'data-portion': options.portion(
          (node.attrs.marking as string | null) ?? null,
          parseReleasability(node.attrs.releasability),
        ),
      }),
    ),
  );
}

/**
 * Automatic paragraph numbering and portion marks, shown on each order heading from the pack's numbering formats.
 * The same `numberParagraphs` numbers exports, so the editor and the issued order agree.
 */
export const OrderNumbering = Extension.create<NumberingOptions>({
  name: 'orderNumbering',
  addOptions() {
    return { formats: [], portion: () => '' };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin<DecorationSet>({
        key: numberingKey,
        state: {
          init: (_, state) => decorate(state.doc, options),
          apply: (tr, previous) => (tr.docChanged ? decorate(tr.doc, options) : previous),
        },
        props: {
          decorations: (state) => numberingKey.getState(state),
        },
      }),
    ];
  },
});

/** The order heading that starts the section the position is in, if any. */
export function sectionHeadingAt(doc: PmNode, pos: number): { pos: number; node: PmNode; index: number } | null {
  let found: { pos: number; node: PmNode; index: number } | null = null;
  let index = -1;
  doc.forEach((node, offset) => {
    if (node.type.name === 'orderHeading') {
      index++;
      if (offset <= pos) found = { pos: offset, node, index };
    }
  });
  return found;
}

/**
 * The order editor's schema, shared by the browser editor, the collaboration server and the export renderer
 * (ADR-0001). Node views live in the web app, which extends these nodes without changing their names or attributes.
 */

import type { OrderFormatT, ParagraphNode } from '@openopord/doctrine';
import {
  type Actor,
  createDocumentMeta,
  type DocumentInput,
  type DocumentKind,
  type FragmentToJson,
  fragmentName,
  type JsonToFragment,
  type PlanContent,
  type PmNode,
  readPlanContent,
  writePlanContent,
} from '@openopord/domain';
import { type AnyExtension, getSchema, Mark, mergeAttributes, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import type * as Y from 'yjs';

const dataAttr = (name: string, parse: (v: string | null) => unknown = (v) => v) => ({
  default: null,
  parseHTML: (el: HTMLElement) => parse(el.getAttribute(`data-${name}`)),
  renderHTML: (attrs: Record<string, unknown>) => {
    const key = name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    const value = attrs[key];
    return value == null ? {} : { [`data-${name}`]: String(value) };
  },
});

/** A numbered order paragraph heading. Level 1 is a main paragraph ("1. Situation"). */
export const OrderHeading = Node.create({
  name: 'orderHeading',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes() {
    return {
      level: { ...dataAttr('level', (v) => Number(v ?? 1)), default: 1 },
      marking: dataAttr('marking'),
      /** Releasability groups of the paragraph, comma-separated ids (formatReleasability); null when not released. */
      releasability: dataAttr('releasability'),
      sectionKey: dataAttr('section-key'),
      prompt: dataAttr('prompt'),
    };
  },
  parseHTML() {
    return [2, 3, 4, 5, 6].map((n) => ({ tag: `h${n}[data-order-heading]` }));
  },
  renderHTML({ node, HTMLAttributes }) {
    const tag = `h${Math.min(6, Number(node.attrs.level ?? 1) + 1)}`;
    return [tag, mergeAttributes(HTMLAttributes, { 'data-order-heading': '' }), 0];
  },
});

/** One Card shown live inside a document. Editing it edits the Card. */
export const CardEmbed = Node.create({
  name: 'cardEmbed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return { cardId: dataAttr('card-id') };
  },
  parseHTML() {
    return [{ tag: 'div[data-card-embed]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-card-embed': '' })];
  },
});

/** Every Card of a type (optionally filtered by one field), shown live. */
export const CardList = Node.create({
  name: 'cardList',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      cardType: dataAttr('card-type'),
      filterField: dataAttr('filter-field'),
      filterValue: dataAttr('filter-value'),
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-card-list]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-card-list': '' })];
  },
});

/** Anchors a comment thread to a range of text. */
export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return { threadId: dataAttr('thread-id') };
  },
  parseHTML() {
    return [{ tag: 'span[data-thread-id]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'comment-mark' }), 0];
  },
});

export interface ExtensionOverrides {
  orderHeading?: AnyExtension;
  cardEmbed?: AnyExtension;
  cardList?: AnyExtension;
}

/**
 * The schema extensions. Undo/redo comes from the collaboration extension; the trailing-node plugin is off because it
 * would write to documents a reader merely opens.
 */
export function orderEditorExtensions(overrides: ExtensionOverrides = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: false,
      codeBlock: false,
      code: false,
      blockquote: false,
      horizontalRule: false,
      link: false,
      undoRedo: false,
      trailingNode: false,
    }),
    overrides.orderHeading ?? OrderHeading,
    overrides.cardEmbed ?? CardEmbed,
    overrides.cardList ?? CardList,
    CommentMark,
  ];
}

export const orderSchema = getSchema(orderEditorExtensions());

export const EMPTY_DOC: PmNode = { type: 'doc', content: [{ type: 'paragraph' }] };

export const fragmentToJson: FragmentToJson = (fragment) => {
  const json = yXmlFragmentToProsemirrorJSON(fragment) as PmNode;
  return json.content && json.content.length > 0 ? json : EMPTY_DOC;
};

/** Reconciles the fragment to the given document; unchanged parts keep their identity. */
export const jsonToFragment: JsonToFragment = (json, fragment) => {
  const doc = (json as PmNode | null)?.type === 'doc' ? json : EMPTY_DOC;
  prosemirrorJSONToYXmlFragment(orderSchema, doc, fragment);
};

export function readPlanContentJson(doc: Y.Doc): PlanContent {
  return readPlanContent(doc, fragmentToJson);
}

export function writePlanContentJson(doc: Y.Doc, content: PlanContent): void {
  writePlanContent(doc, content, jsonToFragment);
}

/** Builds the document body for an order format: numbered headings, prompts, Card lists and empty paragraphs. */
export function templateToDoc(format: Pick<OrderFormatT, 'paragraphs'>): PmNode {
  const content: PmNode[] = [];
  const walk = (nodes: readonly ParagraphNode[], level: number) => {
    for (const n of nodes) {
      content.push({
        type: 'orderHeading',
        attrs: { level, sectionKey: n.key, prompt: n.prompt ?? null, marking: null },
        content: [{ type: 'text', text: n.title }],
      });
      if (!n.children || n.children.length === 0) content.push({ type: 'paragraph' });
      for (const list of n.cardLists ?? []) {
        content.push({
          type: 'cardList',
          attrs: {
            cardType: list.cardType,
            filterField: list.filterField ?? null,
            filterValue: list.filterValue ?? null,
          },
        });
      }
      walk(n.children ?? [], level + 1);
    }
  };
  walk(format.paragraphs, 1);
  return { type: 'doc', content };
}

/** Creates a document from a pack order format inside the plan document. */
export function createDocumentFromFormat(
  doc: Y.Doc,
  format: OrderFormatT,
  actor: Actor,
  options: Partial<Pick<DocumentInput, 'id' | 'title' | 'parentDocId' | 'assignees'>> = {},
): string {
  let id = '';
  doc.transact(() => {
    id = createDocumentMeta(
      doc,
      {
        id: options.id,
        kind: format.kind as DocumentKind,
        title: options.title ?? format.title,
        templateId: format.id,
        annexLetter: format.annexLetter ?? null,
        parentDocId: options.parentDocId ?? null,
        ownerSection: format.ownerSection ?? null,
        assignees: options.assignees ?? [],
      },
      actor,
    );
    jsonToFragment(templateToDoc(format), doc.getXmlFragment(fragmentName(id)));
  });
  return id;
}

import {
  allowedMarkings,
  CARD_TYPE_DEFS,
  type CardType,
  createThread,
  type DocumentMeta,
  formatReleasability,
  fragmentName,
  isCardType,
  PHASE1_CARD_TYPES,
  parseReleasability,
  portionMark,
  portionMarkFor,
  releasabilityLabels,
} from '@openopord/domain';
import { orderEditorExtensions } from '@openopord/editor-schema';
import { Button, Dialog, DialogActions, SelectField, TextField } from '@openopord/ui';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { type ReactNode, useContext, useMemo, useState } from 'react';
import { typeLabel } from '../labels';
import { usePlan } from '../session';
import { NewThread } from '../Threads';
import { CardEmbedNode, CardIndex, CardListNode } from './nodes';
import { OrderNumbering, sectionHeadingAt } from './numbering';

export interface SectionInfo {
  label: string;
  prompt: string | null;
}

/**
 * The collaborative order editor for one document. Text lives in the plan's Yjs document; Card embeds and lists
 * render the Cards live. `editable` mirrors the write policy; the collaboration server enforces it.
 */
export function useOrderEditor(meta: DocumentMeta, editable: boolean): Editor | null {
  const { doc, provider, pack, settings, user } = usePlan();
  const formats = pack.orders.numbering;
  return useEditor(
    {
      extensions: [
        ...orderEditorExtensions({ cardEmbed: CardEmbedNode, cardList: CardListNode }),
        OrderNumbering.configure({
          formats,
          portion: (id, releasability) => portionMarkFor(settings, id, releasability),
        }),
        Collaboration.configure({ document: doc, field: fragmentName(meta.id) }),
        CollaborationCaret.configure({ provider, user: { id: user.id, name: user.name, color: user.color } }),
      ],
      editable,
      editorProps: {
        attributes: {
          'aria-label': `${meta.title} text`,
          'aria-multiline': 'true',
          role: 'textbox',
          spellcheck: 'true',
        },
      },
    },
    [doc, meta.id, editable, provider],
  );
}

/** The section (numbered heading) the cursor is in, with the pack's prompt for it. */
export function useCurrentSection(editor: Editor | null) {
  return useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return null;
      const heading = sectionHeadingAt(e.state.doc, e.state.selection.from);
      if (!heading) return null;
      return {
        pos: heading.pos,
        title: heading.node.textContent,
        level: Number(heading.node.attrs.level ?? 1),
        marking: (heading.node.attrs.marking as string | null) ?? null,
        releasability: (heading.node.attrs.releasability as string | null) ?? null,
        prompt: (heading.node.attrs.prompt as string | null) ?? null,
      };
    },
  });
}

function ToolButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`min-h-9 min-w-9 rounded px-2 text-sm font-semibold hover:bg-subtle focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50 ${active ? 'bg-accent-soft text-accent-strong' : ''}`}
    >
      {/* The glyph is an icon; the accessible name is the label. */}
      <span aria-hidden="true">{children}</span>
    </button>
  );
}

/** Toolbar icon for bulleted and numbered lists. Decorative: the button's label names it. */
function ListIcon({ ordered }: { ordered: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      {ordered ? (
        <path
          d="M2 2.5h1.2v3M2 5.5h2.2M2 9.6c.3-.6 2-.8 2 .2 0 .8-2 1.2-2 2.2h2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <>
          <circle cx="2.8" cy="4" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="2.8" cy="11" r="0.9" fill="currentColor" stroke="none" />
        </>
      )}
      <path d="M6.5 4h7.5M6.5 11h7.5" strokeLinecap="round" />
    </svg>
  );
}

export function EditorToolbar({
  editor,
  meta,
  canEditBody,
}: {
  editor: Editor;
  meta: DocumentMeta;
  canEditBody: boolean;
}) {
  const { settings, doc, actor, ctx } = usePlan();
  const section = useCurrentSection(editor);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      heading: e.isActive('orderHeading'),
      level: Number(e.getAttributes('orderHeading').level ?? 0),
      empty: e.state.selection.empty,
      quote: e.state.doc.textBetween(e.state.selection.from, e.state.selection.to, ' ').slice(0, 200),
    }),
  });
  const [dialog, setDialog] = useState<'card' | 'list' | 'comment' | 'releasability' | null>(null);
  const markingOptions = allowedMarkings(settings).map((m) => ({ value: m.id, label: `${portionMark(m)} ${m.label}` }));
  // A marking set before the highest allowed marking was lowered stays visible instead of showing as another value.
  if (section?.marking && !markingOptions.some((o) => o.value === section.marking)) {
    markingOptions.push({ value: section.marking, label: `${section.marking} (not allowed)` });
  }
  const blockValue = state.heading ? `h${state.level || 1}` : 'p';
  const setHeadingAttr = (key: string, value: unknown) => {
    if (!section) return;
    editor
      .chain()
      .command(({ tr }) => {
        tr.setNodeAttribute(section.pos, key, value);
        return true;
      })
      .run();
  };

  return (
    <div
      className="sticky top-5 z-20 flex flex-wrap items-end gap-1 rounded-t-lg border-b border-line bg-surface px-2 py-1.5"
      role="toolbar"
      aria-label="Formatting"
    >
      {canEditBody ? (
        <>
          <SelectField
            label="Block"
            hideLabel
            value={blockValue}
            className="w-40"
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'p') editor.chain().focus().setNode('paragraph').run();
              else
                editor
                  .chain()
                  .focus()
                  .setNode('orderHeading', { level: Number(v.slice(1)) })
                  .run();
            }}
            options={[
              { value: 'p', label: 'Body text' },
              { value: 'h1', label: 'Paragraph (level 1)' },
              { value: 'h2', label: 'Subparagraph (level 2)' },
              { value: 'h3', label: 'Level 3' },
              { value: 'h4', label: 'Level 4' },
            ]}
          />
          <ToolButton label="Bold" active={state.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
            B
          </ToolButton>
          <ToolButton label="Italic" active={state.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <span className="italic">I</span>
          </ToolButton>
          <ToolButton
            label="Underline"
            active={state.underline}
            onClick={() => editor.chain().focus().toggleUnderline().run()}
          >
            <span className="underline">U</span>
          </ToolButton>
          <ToolButton
            label="Bulleted list"
            active={state.bullet}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            <ListIcon ordered={false} />
          </ToolButton>
          <ToolButton
            label="Numbered list"
            active={state.ordered}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            <ListIcon ordered />
          </ToolButton>
          <ToolButton label="Undo" onClick={() => editor.chain().focus().undo().run()}>
            ↶
          </ToolButton>
          <ToolButton label="Redo" onClick={() => editor.chain().focus().redo().run()}>
            ↷
          </ToolButton>
          {section ? (
            <SelectField
              label={`Portion marking for ${section.title || 'this paragraph'}`}
              hideLabel
              className="w-44"
              value={section.marking ?? ''}
              onChange={(e) => setHeadingAttr('marking', e.target.value || null)}
              options={markingOptions}
              placeholder="Paragraph unmarked"
            />
          ) : null}
          {section ? (
            <Button size="sm" variant="secondary" onClick={() => setDialog('releasability')}>
              {section.releasability
                ? releasabilityLabels(settings, parseReleasability(section.releasability)).join(', ')
                : 'Not releasable'}
            </Button>
          ) : null}
          <Button size="sm" onClick={() => setDialog('card')}>
            Insert Card
          </Button>
          <Button size="sm" onClick={() => setDialog('list')}>
            Insert Card list
          </Button>
        </>
      ) : null}
      {ctx.role !== 'observer' ? (
        <Button size="sm" onClick={() => setDialog('comment')} disabled={state.empty}>
          Comment
        </Button>
      ) : null}
      {dialog === 'releasability' && section ? (
        <ReleasabilityDialog
          title={section.title}
          value={parseReleasability(section.releasability)}
          onChange={(groups) => setHeadingAttr('releasability', formatReleasability(groups))}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'card' ? <InsertCardDialog editor={editor} onClose={() => setDialog(null)} /> : null}
      {dialog === 'list' ? <InsertListDialog editor={editor} onClose={() => setDialog(null)} /> : null}
      {dialog === 'comment' ? (
        <Dialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title="Comment on the selected text"
          description={`“${state.quote}”`}
        >
          <NewThread
            label="Comment"
            onSubmit={(body, mentions) => {
              const threadId = createThread(
                doc,
                { anchor: { kind: 'document', documentId: meta.id, quote: state.quote }, body, mentions },
                actor,
              );
              // Highlighting the text changes the document, so only people who may edit it get the highlight.
              if (canEditBody) editor.chain().focus().setMark('comment', { threadId }).run();
              setDialog(null);
            }}
          />
        </Dialog>
      ) : null}
    </div>
  );
}

/** The groups a paragraph is released to, from the organization's releasability list (as on Cards). */
function ReleasabilityDialog({
  title,
  value,
  onChange,
  onClose,
}: {
  title: string;
  value: readonly string[];
  onChange: (groups: string[]) => void;
  onClose: () => void;
}) {
  const { settings } = usePlan();
  // Groups no longer configured stay listed while the paragraph still names them, so they can be removed.
  const groups = [
    ...settings.releasability,
    ...value
      .filter((id) => !settings.releasability.some((g) => g.id === id))
      .map((id) => ({ id, label: `${id} (no longer configured)` })),
  ];
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Releasability"
      description={`Who “${title || 'this paragraph'}” may be released to. An order is released to a group only when every paragraph and Card in it is.`}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Releasable to</legend>
        {groups.length === 0 ? <p className="text-sm text-muted">No groups configured.</p> : null}
        {groups.map((g) => (
          <label key={g.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-accent"
              checked={value.includes(g.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, g.id] : value.filter((id) => id !== g.id))}
            />
            {g.label}
          </label>
        ))}
      </fieldset>
      <DialogActions>
        <Button onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}

function InsertCardDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const { pack } = usePlan();
  const { cards } = useContext(CardIndex);
  const [query, setQuery] = useState('');
  const shown = useMemo(
    () =>
      cards
        .filter((c) => `${c.type} ${c.title}`.toLowerCase().includes(query.toLowerCase()))
        .sort((a, b) => a.type.localeCompare(b.type) || a.title.localeCompare(b.title))
        .slice(0, 100),
    [cards, query],
  );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Insert a Card"
      description="The Card shows live: editing it updates every place it appears."
    >
      <TextField
        label="Search Cards"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoFocus
      />
      <ul className="mt-3 max-h-80 divide-y divide-line overflow-y-auto rounded border border-line">
        {shown.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className="w-full px-3 py-2 text-left text-sm hover:bg-subtle focus-visible:outline-2 focus-visible:outline-focus"
              onClick={() => {
                editor
                  .chain()
                  .focus()
                  .insertContent({ type: 'cardEmbed', attrs: { cardId: c.id } })
                  .run();
                onClose();
              }}
            >
              <span className="text-muted">{typeLabel(pack, c.type)}:</span> {c.title}
            </button>
          </li>
        ))}
        {shown.length === 0 ? <li className="px-3 py-2 text-sm text-muted">No Cards match.</li> : null}
      </ul>
    </Dialog>
  );
}

function InsertListDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const { pack } = usePlan();
  const [type, setType] = useState<CardType>('Task');
  const [field, setField] = useState('');
  const [value, setValue] = useState('');
  const selectFields = isCardType(type) ? CARD_TYPE_DEFS[type].fields.filter((f) => f.kind === 'select') : [];
  const fieldDef = selectFields.find((f) => f.key === field);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Insert a Card list"
      description="Lists every Card of a type, live, optionally filtered by one field."
    >
      <div className="flex flex-col gap-3">
        <SelectField
          label="Card type"
          value={type}
          onChange={(e) => {
            setType(e.target.value as CardType);
            setField('');
            setValue('');
          }}
          options={PHASE1_CARD_TYPES.map((t) => ({ value: t, label: typeLabel(pack, t, true) }))}
        />
        {selectFields.length > 0 ? (
          <SelectField
            label="Only where"
            value={field}
            onChange={(e) => {
              setField(e.target.value);
              setValue('');
            }}
            options={selectFields.map((f) => ({ value: f.key, label: f.label }))}
            placeholder="No filter"
          />
        ) : null}
        {fieldDef ? (
          <SelectField
            label="Is"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            options={fieldDef.options ?? []}
            placeholder="Choose"
          />
        ) : null}
      </div>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={Boolean(field) && !value}
          onClick={() => {
            editor
              .chain()
              .focus()
              .insertContent({
                type: 'cardList',
                attrs: { cardType: type, filterField: field || null, filterValue: field ? value : null },
              })
              .run();
            onClose();
          }}
        >
          Insert list
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function OrderEditorContent({ editor }: { editor: Editor }) {
  return <EditorContent editor={editor} className="order-editor" />;
}

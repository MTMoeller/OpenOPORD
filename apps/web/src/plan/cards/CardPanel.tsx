import { packLists } from '@openopord/doctrine';
import {
  addLink,
  allowedMarkings,
  CARD_TYPE_DEFS,
  type CardData,
  type CardType,
  canComment,
  canCreateCards,
  canLinkCards,
  cardEditRight,
  createThread,
  deleteCard,
  findCardUsages,
  findMarking,
  isCardType,
  LINK_TYPES,
  type LinkType,
  portionMark,
  removeLink,
  updateCard,
} from '@openopord/domain';
import { Alert, Badge, Button, SelectField } from '@openopord/ui';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { typeLabel } from '../labels';
import { memberName, useCards, useDocumentBodies, useLinks, usePlan, useThreads } from '../session';
import { NewThread, ThreadView } from '../Threads';
import { CardFieldInput, CommitTextField } from './CardFieldInput';

const LINK_LABELS: Record<LinkType, string> = {
  'assigned-to': 'assigned to',
  at: 'at',
  during: 'during',
  affects: 'affects',
  supports: 'supports',
  invalidates: 'invalidates',
  'relates-to': 'relates to',
};

/** The Card editor: fields from the Card type's schema, marking, ownership, where it is used, links and comments. */
export function CardPanel({
  cardId,
  onClose,
  onDeleted,
}: {
  cardId: string;
  onClose?: () => void;
  onDeleted?: () => void;
}) {
  const { doc, ctx, actor, members, plan, pack, settings } = usePlan();
  const lists = useMemo(() => packLists(pack), [pack]);
  const cards = useCards();
  const card = cards.find((c) => c.id === cardId) ?? null;

  if (!card) {
    return (
      <Alert tone="warning" title="Card not found">
        It may have been deleted.{' '}
        {onClose ? (
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        ) : null}
      </Alert>
    );
  }

  const right = cardEditRight(card, ctx);
  const known = isCardType(card.type);
  const def = known ? CARD_TYPE_DEFS[card.type as CardType] : null;
  const refLabel = (c: CardData) => `${typeLabel(pack, c.type)}: ${c.title}`;
  const marking = findMarking(settings, card.marking);
  const markingOptions = allowedMarkings(settings).map((m) => ({ value: m.id, label: `${m.label} ${portionMark(m)}` }));
  if (card.marking && !markingOptions.some((o) => o.value === card.marking)) {
    markingOptions.push({ value: card.marking, label: `${card.marking} (not allowed)` });
  }
  const set = (patch: Parameters<typeof updateCard>[2]) => updateCard(doc, card.id, patch, actor);
  const all = right === 'all';

  return (
    <div className="flex flex-col gap-4" data-card-panel={card.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info">{typeLabel(pack, card.type)}</Badge>
        <Badge>{marking ? portionMark(marking) : '(unmarked)'}</Badge>
        {right === 'status' ? <Badge tone="warning">You can change the status</Badge> : null}
        {right === 'none' ? <Badge tone="neutral">Read-only</Badge> : null}
        {onClose ? (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}>
            Close
          </Button>
        ) : null}
      </div>
      <CommitTextField
        label="Title"
        value={card.title}
        disabled={!all}
        onCommit={(v) => {
          if (!v.trim()) return 'A Card needs a title.';
          set({ title: v.trim() });
          return null;
        }}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        {def?.fields.map((f) => (
          <div
            key={f.key}
            className={
              f.kind === 'longtext' || f.kind === 'cardRefs' || f.kind === 'gridList' ? 'sm:col-span-2' : undefined
            }
          >
            <CardFieldInput
              card={card}
              def={f}
              cards={cards}
              members={members}
              timeZone={plan.timeZone}
              disabled={!(all || (right === 'status' && f.key === 'status'))}
              onChange={(value) => set({ fields: { [f.key]: value } })}
              refLabel={refLabel}
              lists={lists}
            />
          </div>
        ))}
      </div>

      <fieldset className="grid gap-3 rounded-md border border-line p-3 sm:grid-cols-2">
        <legend className="px-1 text-sm font-medium">Marking and ownership</legend>
        <SelectField
          label="Marking"
          value={card.marking ?? ''}
          disabled={!all}
          onChange={(e) => set({ marking: e.target.value || null })}
          options={markingOptions}
          placeholder="Unmarked (lowest)"
        />
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">Releasable to</legend>
          {settings.releasability.length === 0 ? <p className="text-xs text-muted">No groups configured.</p> : null}
          {settings.releasability.map((g) => (
            <label key={g.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-accent"
                disabled={!all}
                checked={card.releasability.includes(g.id)}
                onChange={(e) =>
                  set({
                    releasability: e.target.checked
                      ? [...card.releasability, g.id]
                      : card.releasability.filter((r) => r !== g.id),
                  })
                }
              />
              {g.label}
            </label>
          ))}
        </fieldset>
        <SelectField
          label="Owning staff section"
          value={card.ownerSection ?? ''}
          disabled={!all}
          onChange={(e) => set({ ownerSection: e.target.value || null })}
          options={pack.manifest.staffSections.map((s) => ({ value: s.id, label: `${s.id} – ${s.label}` }))}
          placeholder="None"
        />
        <SelectField
          label="Assigned to"
          value={card.assignee ?? ''}
          disabled={!all}
          onChange={(e) => set({ assignee: e.target.value || null })}
          options={members.map((m) => ({ value: m.id, label: memberName(members, m.id) }))}
          placeholder="Nobody"
        />
      </fieldset>

      <UsageSection card={card} />
      <LinksSection card={card} />
      <CardComments card={card} />

      {all && canCreateCards(ctx) ? (
        <div>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              if (window.confirm(`Delete “${card.title}”? Documents that embed it will show it as deleted.`)) {
                deleteCard(doc, card.id);
                onDeleted?.();
              }
            }}
          >
            Delete Card
          </Button>
        </div>
      ) : null}
      <p className="text-xs text-muted">
        Created by {memberName(members, card.createdBy)}; last changed by {memberName(members, card.updatedBy)}.
      </p>
    </div>
  );
}

function UsageSection({ card }: { card: CardData }) {
  const { plan, pack } = usePlan();
  const cards = useCards();
  const links = useLinks();
  const documents = useDocumentBodies();
  const usages = useMemo(
    () => findCardUsages(card, { cards, links, documents }, pack.orders.numbering),
    [card, cards, links, documents, pack],
  );
  return (
    <section aria-labelledby={`usage-${card.id}`}>
      <h3 id={`usage-${card.id}`} className="text-sm font-semibold">
        Used in
      </h3>
      {usages.length === 0 ? (
        <p className="mt-1 text-sm text-muted">Not used in any document or Card yet.</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1 text-sm">
          {usages.map((u, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a Card can be used twice in one place; the list is rebuilt on each change.
            <li key={i}>
              {u.kind === 'embed' || u.kind === 'list' ? (
                <>
                  <Link
                    to="/plans/$planId/documents/$docId"
                    params={{ planId: plan.id, docId: u.documentId }}
                    className="font-medium text-accent underline"
                  >
                    {u.documentTitle}
                  </Link>
                  {u.section ? `, ${u.section}` : ''} {u.kind === 'list' ? '(in a Card list)' : '(embedded)'}
                </>
              ) : u.kind === 'field' ? (
                <>
                  {u.field} of{' '}
                  <Link
                    to="/plans/$planId/cards"
                    params={{ planId: plan.id }}
                    search={{ card: u.cardId }}
                    className="font-medium text-accent underline"
                  >
                    {u.cardTitle}
                  </Link>
                </>
              ) : (
                <>
                  {u.direction === 'from' ? 'This Card ' : ''}
                  {LINK_LABELS[u.linkType as LinkType] ?? u.linkType}{' '}
                  <Link
                    to="/plans/$planId/cards"
                    params={{ planId: plan.id }}
                    search={{ card: u.cardId }}
                    className="font-medium text-accent underline"
                  >
                    {u.cardTitle}
                  </Link>
                  {u.direction === 'to' ? ' → this Card' : ''}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function LinksSection({ card }: { card: CardData }) {
  const { doc, ctx, pack } = usePlan();
  const cards = useCards();
  const links = useLinks().filter((l) => l.from === card.id || l.to === card.id);
  const [type, setType] = useState<LinkType>('relates-to');
  const [target, setTarget] = useState('');
  const may = canLinkCards(ctx);
  const title = (id: string) => cards.find((c) => c.id === id)?.title ?? '(missing Card)';
  return (
    <section aria-labelledby={`links-${card.id}`}>
      <h3 id={`links-${card.id}`} className="text-sm font-semibold">
        Links
      </h3>
      {links.length === 0 ? <p className="mt-1 text-sm text-muted">No links.</p> : null}
      <ul className="mt-1 flex flex-col gap-1 text-sm">
        {links.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center gap-2">
            <span>
              {l.from === card.id ? 'This Card' : title(l.from)} {LINK_LABELS[l.type as LinkType] ?? l.type}{' '}
              {l.to === card.id ? 'this Card' : title(l.to)}
            </span>
            {may ? (
              <Button size="sm" variant="ghost" onClick={() => removeLink(doc, l.id)}>
                Remove<span className="sr-only"> link</span>
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {may ? (
        <div className="mt-2 grid items-end gap-2 sm:grid-cols-[10rem_1fr_auto]">
          <SelectField
            label="Relation"
            value={type}
            onChange={(e) => setType(e.target.value as LinkType)}
            options={LINK_TYPES.map((t) => ({ value: t, label: `This Card ${LINK_LABELS[t]}` }))}
          />
          <SelectField
            label="Card"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            options={cards
              .filter((c) => c.id !== card.id)
              .map((c) => ({ value: c.id, label: `${typeLabel(pack, c.type)}: ${c.title}` }))}
            placeholder="Choose a Card"
          />
          <Button
            size="sm"
            disabled={!target}
            onClick={() => {
              addLink(doc, { from: card.id, to: target, type });
              setTarget('');
            }}
          >
            Add link
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function CardComments({ card }: { card: CardData }) {
  const { doc, ctx, actor } = usePlan();
  const threads = useThreads().filter((t) => t.anchor.kind === 'card' && t.anchor.cardId === card.id);
  const may = canComment(ctx);
  return (
    <section aria-labelledby={`comments-${card.id}`}>
      <h3 id={`comments-${card.id}`} className="text-sm font-semibold">
        Comments
      </h3>
      <div className="mt-1 flex flex-col gap-2">
        {threads.length === 0 ? <p className="text-sm text-muted">No comments.</p> : null}
        {threads.map((t) => (
          <ThreadView key={t.id} thread={t} />
        ))}
        {may ? (
          <NewThread
            onSubmit={(body, mentions) =>
              createThread(doc, { anchor: { kind: 'card', cardId: card.id }, body, mentions }, actor)
            }
          />
        ) : null}
      </div>
    </section>
  );
}

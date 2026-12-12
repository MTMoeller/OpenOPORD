import { packLists } from '@openopord/doctrine';
import {
  type CardData,
  type CardType,
  canCreateCards,
  cardLines,
  cardMatchesList,
  createCard,
  findMarking,
  portionMark,
  sortCardsForList,
} from '@openopord/domain';
import { CardEmbed, CardList } from '@openopord/editor-schema';
import { Button, Dialog } from '@openopord/ui';
import { NodeViewWrapper, type ReactNodeViewProps, ReactNodeViewRenderer } from '@tiptap/react';
import { createContext, useContext, useState } from 'react';
import { CardPanel } from '../cards/CardPanel';
import { typeLabel } from '../labels';
import { usePlan } from '../session';

/** The plan's Cards, read once per change and shared by every embed in the document. */
export const CardIndex = createContext<{ cards: CardData[]; byId: Map<string, CardData> }>({
  cards: [],
  byId: new Map(),
});

function CardBlock({ card, onEdit }: { card: CardData; onEdit: () => void }) {
  const { plan, settings, pack } = usePlan();
  const { byId } = useContext(CardIndex);
  const lines = cardLines(card, byId, plan.timeZone, packLists(pack));
  const marking = findMarking(settings, card.marking);
  return (
    <div className="rounded border border-line-strong bg-surface px-3 py-2" data-card-id={card.id}>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-xs font-semibold">{marking ? portionMark(marking) : ''}</span>
        <span className="font-semibold">{lines.title}</span>
        <Button size="sm" variant="ghost" className="ml-auto min-h-7" onClick={onEdit}>
          Edit<span className="sr-only"> Card {card.title}</span>
        </Button>
      </div>
      {lines.details.length > 0 ? (
        <dl className="mt-1 grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-0.5 text-sm">
          {lines.details.map((d) => (
            <div key={d.label} className="contents">
              <dt className="text-muted">{d.label}</dt>
              <dd className="whitespace-pre-wrap">{d.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function CardDialog({ cardId, onClose }: { cardId: string | null; onClose: () => void }) {
  return (
    <Dialog open={cardId !== null} onOpenChange={(o) => !o && onClose()} title="Card" wide>
      {cardId ? <CardPanel cardId={cardId} onClose={onClose} onDeleted={onClose} /> : null}
    </Dialog>
  );
}

function CardEmbedView({ node, selected }: ReactNodeViewProps) {
  const { byId } = useContext(CardIndex);
  const [editing, setEditing] = useState<string | null>(null);
  const cardId = String(node.attrs.cardId ?? '');
  const card = byId.get(cardId);
  return (
    <NodeViewWrapper
      data-card-embed=""
      className={`my-2 rounded ${selected ? 'outline-2 outline-offset-2 outline-focus' : ''}`}
      contentEditable={false}
    >
      {card ? (
        <CardBlock card={card} onEdit={() => setEditing(card.id)} />
      ) : (
        <p className="rounded border border-dashed border-danger px-3 py-2 text-sm text-danger">
          This Card was deleted. Remove the embed or restore an earlier version.
        </p>
      )}
      <CardDialog cardId={editing} onClose={() => setEditing(null)} />
    </NodeViewWrapper>
  );
}

function CardListView({ node, selected }: ReactNodeViewProps) {
  const { pack, doc, ctx, actor } = usePlan();
  const { cards } = useContext(CardIndex);
  const [editing, setEditing] = useState<string | null>(null);
  const filter = {
    cardType: String(node.attrs.cardType ?? ''),
    filterField: (node.attrs.filterField as string | null) ?? null,
    filterValue: (node.attrs.filterValue as string | null) ?? null,
  };
  const shown = sortCardsForList(cards.filter((c) => cardMatchesList(c, filter)));
  const label = typeLabel(pack, filter.cardType, true);
  return (
    <NodeViewWrapper
      data-card-list=""
      className={`my-2 rounded border border-dashed border-line-strong p-2 ${selected ? 'outline-2 outline-offset-2 outline-focus' : ''}`}
      contentEditable={false}
    >
      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-muted uppercase">
        <span>
          {label}
          {filter.filterField ? ` where ${filter.filterField} = ${filter.filterValue ?? ''}` : ''} ({shown.length})
        </span>
        {canCreateCards(ctx) ? (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto min-h-7 normal-case"
            onClick={() => {
              const fields =
                filter.filterField && filter.filterValue ? { [filter.filterField]: filter.filterValue } : {};
              const id = createCard(
                doc,
                {
                  type: filter.cardType as CardType,
                  title: `New ${typeLabel(pack, filter.cardType)}`,
                  fields,
                  ownerSection: ctx.staffSection,
                },
                actor,
              );
              setEditing(id);
            }}
          >
            Add {typeLabel(pack, filter.cardType)}
          </Button>
        ) : null}
      </div>
      {shown.length === 0 ? <p className="px-1 text-sm text-muted">No {label.toLowerCase()} yet.</p> : null}
      <div className="flex flex-col gap-2">
        {shown.map((c) => (
          <CardBlock key={c.id} card={c} onEdit={() => setEditing(c.id)} />
        ))}
      </div>
      <CardDialog cardId={editing} onClose={() => setEditing(null)} />
    </NodeViewWrapper>
  );
}

export const CardEmbedNode = CardEmbed.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CardEmbedView);
  },
});

export const CardListNode = CardList.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CardListView);
  },
});

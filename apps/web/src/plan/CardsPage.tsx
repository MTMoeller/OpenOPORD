import { packLists } from '@openopord/doctrine';
import {
  CARD_TYPES,
  type CardType,
  canCreateCards,
  cardFieldLabel,
  cardSummary,
  createCard,
  findMarking,
  PHASE1_CARD_TYPES,
  portionMark,
} from '@openopord/domain';
import { Badge, Button, Dialog, DialogActions, EmptyState, SelectField, TextField } from '@openopord/ui';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import { CardPanel } from './cards/CardPanel';
import { typeLabel } from './labels';
import { memberName, useCards, usePlan } from './session';

export function CardsPage() {
  const { plan, pack, ctx, settings, members } = usePlan();
  const search = useSearch({ strict: false }) as { type?: string; card?: string; q?: string };
  const navigate = useNavigate();
  const cards = useCards();
  const lists = useMemo(() => packLists(pack), [pack]);
  const [creating, setCreating] = useState(false);
  const type = search.type ?? '';
  const query = search.q ?? '';
  const setSearch = (patch: Partial<{ type: string; card: string; q: string }>) =>
    navigate({
      to: '/plans/$planId/cards',
      params: { planId: plan.id },
      search: (prev) => {
        const next: Partial<Record<'type' | 'card' | 'q', string>> = { ...prev, ...patch };
        for (const k of ['type', 'card', 'q'] as const) if (!next[k]) delete next[k];
        return next;
      },
      replace: true,
    });

  const types = useMemo(() => {
    const present = new Set(cards.map((c) => c.type));
    return CARD_TYPES.filter((t) => PHASE1_CARD_TYPES.includes(t) || present.has(t));
  }, [cards]);
  const shown = useMemo(() => {
    const q = query.toLowerCase();
    return cards
      .filter(
        (c) => (!type || c.type === type) && (!q || `${c.title} ${cardSummary(c, lists)}`.toLowerCase().includes(q)),
      )
      .sort((a, b) => a.type.localeCompare(b.type) || a.title.localeCompare(b.title));
  }, [cards, type, query, lists]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of cards) m.set(c.type, (m.get(c.type) ?? 0) + 1);
    return m;
  }, [cards]);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section aria-labelledby="cards-heading" className={search.card ? 'hidden lg:block' : undefined}>
        <div className="flex flex-wrap items-end gap-2">
          <h2 id="cards-heading" className="sr-only">
            Cards
          </h2>
          <SelectField
            label="Type"
            value={type}
            onChange={(e) => setSearch({ type: e.target.value })}
            options={types.map((t) => ({ value: t, label: `${typeLabel(pack, t, true)} (${counts.get(t) ?? 0})` }))}
            placeholder={`All types (${cards.length})`}
            className="min-w-44"
          />
          <TextField
            label="Search"
            type="search"
            value={query}
            onChange={(e) => setSearch({ q: e.target.value })}
            className="min-w-40 flex-1"
          />
          {canCreateCards(ctx) ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              New Card
            </Button>
          ) : null}
        </div>
        {shown.length === 0 ? (
          <div className="mt-4">
            <EmptyState title="No Cards match">Change the type or search, or create a Card.</EmptyState>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-surface" aria-label="Cards">
            {shown.map((c) => {
              const marking = findMarking(settings, c.marking);
              const selected = c.id === search.card;
              const status = cardFieldLabel(c, 'status', lists);
              const summary = cardSummary(c, lists);
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => setSearch({ card: c.id })}
                    className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-subtle focus-visible:outline-2 focus-visible:outline-focus ${selected ? 'bg-accent-soft' : ''}`}
                  >
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-muted">{marking ? portionMark(marking) : ''}</span>
                      <span className="font-medium">{c.title}</span>
                      <Badge>{typeLabel(pack, c.type)}</Badge>
                      {c.ownerSection ? <Badge>{c.ownerSection}</Badge> : null}
                      {status ? <Badge tone="info">{status}</Badge> : null}
                    </span>
                    {summary && summary !== status ? (
                      <span className="line-clamp-2 text-sm text-muted">{summary}</span>
                    ) : null}
                    {c.assignee ? (
                      <span className="text-xs text-muted">Assigned to {memberName(members, c.assignee)}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section aria-label="Card details" className={search.card ? undefined : 'hidden lg:block'}>
        {search.card ? (
          <div className="rounded-lg border border-line bg-surface p-4">
            <CardPanel
              key={search.card}
              cardId={search.card}
              onClose={() => setSearch({ card: '' })}
              onDeleted={() => setSearch({ card: '' })}
            />
          </div>
        ) : (
          <EmptyState title="Choose a Card">Its fields, where it is used, links and comments show here.</EmptyState>
        )}
      </section>
      {creating ? (
        <NewCardDialog
          initialType={(type as CardType) || 'Task'}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setSearch({ card: id });
          }}
        />
      ) : null}
    </div>
  );
}

export function NewCardDialog({
  initialType,
  onClose,
  onCreated,
}: {
  initialType: CardType;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { doc, ctx, actor, pack } = usePlan();
  const [type, setType] = useState<CardType>(initialType);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('A Card needs a title.');
      return;
    }
    const id = createCard(doc, { type, title: title.trim(), ownerSection: ctx.staffSection }, actor);
    onCreated(id);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="New Card">
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <SelectField
          label="Type"
          value={type}
          onChange={(e) => setType(e.target.value as CardType)}
          options={PHASE1_CARD_TYPES.map((t) => ({ value: t, label: typeLabel(pack, t) }))}
        />
        <TextField label="Title" value={title} onChange={(e) => setTitle(e.target.value)} error={error} autoFocus />
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Create
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

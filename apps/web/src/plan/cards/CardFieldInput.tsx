import {
  type CardData,
  type CardType,
  type FieldDef,
  fromZonedInput,
  type PackLists,
  type PlanMemberView,
  toZonedInput,
  validateField,
} from '@openopord/domain';
import { controlClass, SelectField, TextAreaField, TextField } from '@openopord/ui';
import { useId, useState } from 'react';
import { memberName } from '../session';

/**
 * A text input that keeps the person's draft while they type and writes the Card on blur, so remote edits never move
 * the cursor and each change is one update. Invalid values stay in the draft with an error.
 */
function useDraft(value: string, commit: (next: string) => string | null) {
  // null while the person is not editing: the live value shows, including other people's edits.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return {
    value: draft ?? value,
    error,
    onFocus: () => setDraft((d) => d ?? value),
    onChange: (next: string) => setDraft(next),
    onBlur: () => {
      if (draft !== null && draft !== value) {
        const problem = commit(draft);
        setError(problem);
        if (!problem) setDraft(null);
      } else {
        setDraft(null);
        setError(null);
      }
    },
  };
}

export function CommitTextField({
  label,
  value,
  onCommit,
  multiline,
  disabled,
  hint,
  type,
}: {
  label: string;
  value: string;
  onCommit: (next: string) => string | null;
  multiline?: boolean;
  disabled?: boolean;
  hint?: string;
  type?: string;
}) {
  const d = useDraft(value, onCommit);
  const props = {
    label,
    value: d.value,
    disabled,
    hint,
    error: d.error,
    onFocus: d.onFocus,
    onBlur: d.onBlur,
  };
  return multiline ? (
    <TextAreaField {...props} rows={3} onChange={(e) => d.onChange(e.target.value)} />
  ) : (
    <TextField {...props} type={type} onChange={(e) => d.onChange(e.target.value)} />
  );
}

export interface FieldInputProps {
  card: CardData;
  def: FieldDef;
  cards: readonly CardData[];
  members: readonly PlanMemberView[];
  timeZone: string;
  disabled: boolean;
  onChange: (value: unknown) => void;
  refLabel: (card: CardData) => string;
  /** Pack lists for text fields that take their values from the doctrine pack. */
  lists?: PackLists;
}

/** One Card field, by its kind in the Card type's schema. */
export function CardFieldInput({
  card,
  def,
  cards,
  members,
  timeZone,
  disabled,
  onChange,
  refLabel,
  lists = {},
}: FieldInputProps) {
  const raw = card.fields[def.key];
  const packOptions = def.packList ? lists[def.packList] : undefined;
  const type = card.type as CardType;
  const commitChecked = (value: unknown): string | null => {
    const error = validateField(type, def.key, value);
    if (!error) onChange(value);
    return error;
  };
  const id = useId();

  if (def.kind === 'text' && packOptions && packOptions.length > 0) {
    const value = typeof raw === 'string' ? raw : '';
    // A value the pack does not list (an older pack, or typed before the pack had the list) stays selectable.
    const options =
      value && !packOptions.some((o) => o.value === value) ? [...packOptions, { value, label: value }] : packOptions;
    return (
      <SelectField
        label={def.label}
        value={value}
        disabled={disabled}
        hint={def.help}
        onChange={(e) => onChange(e.target.value || null)}
        options={options}
        placeholder="—"
      />
    );
  }

  switch (def.kind) {
    case 'text':
    case 'longtext':
    case 'grid':
      return (
        <CommitTextField
          label={def.label}
          value={typeof raw === 'string' ? raw : ''}
          multiline={def.kind === 'longtext'}
          disabled={disabled}
          hint={def.help}
          onCommit={(v) => commitChecked(v.trim() === '' ? null : def.kind === 'grid' ? v.trim().toUpperCase() : v)}
        />
      );
    case 'gridList':
      return (
        <CommitTextField
          label={def.label}
          value={Array.isArray(raw) ? raw.join('\n') : ''}
          multiline
          disabled={disabled}
          hint={def.help}
          onCommit={(v) => {
            const list = v
              .split('\n')
              .map((s) => s.trim().toUpperCase())
              .filter(Boolean);
            return commitChecked(list.length ? list : null);
          }}
        />
      );
    case 'number':
      return (
        <CommitTextField
          label={def.label}
          type="number"
          value={typeof raw === 'number' ? String(raw) : ''}
          disabled={disabled}
          onCommit={(v) => (v.trim() === '' ? commitChecked(null) : commitChecked(Number(v)))}
        />
      );
    case 'datetime':
      return (
        <CommitTextField
          label={`${def.label} (${timeZone})`}
          type="datetime-local"
          value={typeof raw === 'string' && raw ? toZonedInput(new Date(raw), timeZone) : ''}
          disabled={disabled}
          onCommit={(v) => {
            if (!v) return commitChecked(null);
            const d = fromZonedInput(v, timeZone);
            return d ? commitChecked(d.toISOString()) : 'Enter a valid date and time.';
          }}
        />
      );
    case 'select':
      return (
        <SelectField
          label={def.label}
          value={typeof raw === 'string' ? raw : ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value || null)}
          options={def.options ?? []}
          placeholder="—"
        />
      );
    case 'member':
      return (
        <SelectField
          label={def.label}
          value={typeof raw === 'string' ? raw : ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value || null)}
          options={members.map((m) => ({ value: m.id, label: memberName(members, m.id) }))}
          placeholder="—"
        />
      );
    case 'cardRef': {
      const options = cards
        .filter((c) => c.id !== card.id && (!def.refTypes || def.refTypes.includes(c.type as CardType)))
        .map((c) => ({ value: c.id, label: refLabel(c) }));
      const value = typeof raw === 'string' ? raw : '';
      if (value && !options.some((o) => o.value === value)) options.push({ value, label: '(missing Card)' });
      return (
        <SelectField
          label={def.label}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value || null)}
          options={options}
          placeholder="—"
        />
      );
    }
    case 'cardRefs': {
      const selected = new Set(Array.isArray(raw) ? (raw as string[]) : []);
      const options = cards.filter(
        (c) => c.id !== card.id && (!def.refTypes || def.refTypes.includes(c.type as CardType)),
      );
      return (
        <fieldset className="flex flex-col gap-1" aria-describedby={`${id}-hint`}>
          <legend className="text-sm font-medium">{def.label}</legend>
          {options.length === 0 ? (
            <p id={`${id}-hint`} className="text-xs text-muted">
              No Cards of the right type yet.
            </p>
          ) : (
            <div className={`${controlClass} max-h-40 overflow-y-auto`}>
              {options.map((c) => (
                <label key={c.id} className="flex items-center gap-2 py-0.5 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-accent"
                    disabled={disabled}
                    checked={selected.has(c.id)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(c.id);
                      else next.delete(c.id);
                      onChange(next.size ? [...next] : null);
                    }}
                  />
                  {refLabel(c)}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      );
    }
  }
}

import type { MarkingDef, MarkingSettings } from '@openopord/domain';
import { validateMarkingSettings } from '@openopord/domain';
import { Alert, Button, SelectField, Spinner, TextField } from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { meQuery, orgQuery } from '../../api/queries';

export function OrgTab() {
  const org = useQuery(orgQuery);
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [markings, setMarkings] = useState<MarkingSettings | null>(null);
  const [result, setResult] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (org.data) {
      setName(org.data.name);
      setMarkings(structuredClone(org.data.settings.markings));
    }
  }, [org.data]);

  if (org.isPending || !markings) return <Spinner label="Loading settings" />;
  if (org.isError) return <Alert tone="danger">{errorMessage(org.error)}</Alert>;

  const errors = validateMarkingSettings(markings);
  const updateMarking = (index: number, patch: Partial<MarkingDef>) =>
    setMarkings({ ...markings, markings: markings.markings.map((m, i) => (i === index ? { ...m, ...patch } : m)) });
  const markingOptions = [...markings.markings]
    .sort((a, b) => a.rank - b.rank)
    .map((m) => ({ value: m.id, label: m.label || m.id }));

  const save = async () => {
    setBusy(true);
    setResult(null);
    try {
      await api.patch('/api/admin/org', { name, markings });
      await queryClient.invalidateQueries({ queryKey: orgQuery.queryKey });
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      await queryClient.invalidateQueries({ queryKey: ['config'] });
      setResult({ tone: 'success', text: 'Settings saved.' });
    } catch (err) {
      setResult({ tone: 'danger', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {result ? <Alert tone={result.tone}>{result.text}</Alert> : null}
      <section aria-labelledby="org-name" className="rounded-lg border border-line bg-surface p-4">
        <h2 id="org-name" className="font-semibold">
          Organization
        </h2>
        <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} className="mt-3 max-w-md" />
      </section>

      <section aria-labelledby="markings" className="rounded-lg border border-line bg-surface p-4">
        <h2 id="markings" className="font-semibold">
          Markings
        </h2>
        <p className="mt-1 text-sm text-muted">
          The system marking is the banner on every screen. Content can carry any marking up to the highest allowed
          marking; screens and products show the highest marking of what they contain. Lowering the highest allowed
          marking keeps existing markings but refuses new ones above it. Rank orders markings from least (0) to most
          restrictive.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <SelectField
            label="System marking (screen banner)"
            value={markings.systemMarkingId}
            onChange={(e) => setMarkings({ ...markings, systemMarkingId: e.target.value })}
            options={markingOptions}
          />
          <SelectField
            label="Highest allowed marking"
            value={markings.ceilingId ?? ''}
            onChange={(e) => setMarkings({ ...markings, ceilingId: e.target.value || null })}
            options={markingOptions}
            placeholder="The highest marking in the list"
          />
        </div>
        <div className="mt-4 flex flex-col gap-4">
          {markings.markings.map((m, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place and their ids change while typing.
            <fieldset key={i} className="rounded-md border border-line p-3">
              <legend className="px-1 text-sm font-medium">Marking {i + 1}</legend>
              <div
                className="mb-3 rounded px-2 py-0.5 text-center text-xs font-bold tracking-wider uppercase"
                style={{ background: m.bannerColor, color: m.textColor }}
              >
                <span className="sr-only">Preview: </span>
                {m.label || '—'}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                <TextField label="Id" value={m.id} onChange={(e) => updateMarking(i, { id: e.target.value })} />
                <TextField
                  label="Banner text"
                  value={m.label}
                  onChange={(e) => updateMarking(i, { label: e.target.value })}
                  className="col-span-2"
                />
                <TextField
                  label="Portion mark"
                  value={m.abbrev}
                  onChange={(e) => updateMarking(i, { abbrev: e.target.value })}
                />
                <TextField
                  label="Rank"
                  type="number"
                  min={0}
                  max={100}
                  value={m.rank}
                  onChange={(e) => updateMarking(i, { rank: Number(e.target.value) })}
                />
                <div className="flex items-end">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setMarkings({ ...markings, markings: markings.markings.filter((_, j) => j !== i) })}
                    disabled={markings.markings.length <= 1}
                  >
                    Remove
                  </Button>
                </div>
                <TextField
                  label="Banner color"
                  value={m.bannerColor}
                  onChange={(e) => updateMarking(i, { bannerColor: e.target.value })}
                  hint="#RRGGBB"
                  className="col-span-1 sm:col-span-2"
                />
                <TextField
                  label="Text color"
                  value={m.textColor}
                  onChange={(e) => updateMarking(i, { textColor: e.target.value })}
                  hint="#RRGGBB"
                  className="col-span-1 sm:col-span-2"
                />
              </div>
            </fieldset>
          ))}
        </div>
        <Button
          size="sm"
          className="mt-3"
          onClick={() =>
            setMarkings({
              ...markings,
              markings: [
                ...markings.markings,
                {
                  id: '',
                  label: '',
                  abbrev: '',
                  rank: Math.max(0, ...markings.markings.map((m) => m.rank)) + 1,
                  bannerColor: '#333333',
                  textColor: '#FFFFFF',
                },
              ],
            })
          }
        >
          Add marking
        </Button>
      </section>

      <section aria-labelledby="rel" className="rounded-lg border border-line bg-surface p-4">
        <h2 id="rel" className="font-semibold">
          Releasability groups
        </h2>
        <p className="mt-1 text-sm text-muted">Partners see only Cards released to their group.</p>
        <div className="mt-3 flex flex-col gap-3">
          {markings.releasability.map((g, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place and their ids change while typing.
            <div key={i} className="grid grid-cols-[1fr_2fr_auto] items-end gap-3">
              <TextField
                label="Id"
                value={g.id}
                onChange={(e) =>
                  setMarkings({
                    ...markings,
                    releasability: markings.releasability.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)),
                  })
                }
              />
              <TextField
                label="Label"
                value={g.label}
                onChange={(e) =>
                  setMarkings({
                    ...markings,
                    releasability: markings.releasability.map((x, j) =>
                      j === i ? { ...x, label: e.target.value } : x,
                    ),
                  })
                }
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setMarkings({ ...markings, releasability: markings.releasability.filter((_, j) => j !== i) })
                }
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
        <Button
          size="sm"
          className="mt-3"
          onClick={() =>
            setMarkings({ ...markings, releasability: [...markings.releasability, { id: '', label: 'REL TO ' }] })
          }
        >
          Add group
        </Button>
      </section>

      {errors.length > 0 ? (
        <Alert tone="warning" title="Fix these before saving">
          <ul className="list-disc pl-5">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <div>
        <Button variant="primary" onClick={save} busy={busy} disabled={errors.length > 0}>
          Save settings
        </Button>
      </div>
    </div>
  );
}

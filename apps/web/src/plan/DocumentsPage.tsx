import type { OrderFormatT } from '@openopord/doctrine';
import {
  canCreateDocuments,
  canEditDocumentSettings,
  type DocumentMeta,
  deleteDocument,
  updateDocumentMeta,
} from '@openopord/domain';
import { createDocumentFromFormat } from '@openopord/editor-schema';
import { Badge, Button, Dialog, DialogActions, EmptyState, SelectField, TextField } from '@openopord/ui';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { memberName, useDocuments, usePlan } from './session';

const KIND_LABELS: Record<string, string> = {
  warno: 'Warning order',
  opord: 'Operation order',
  frago: 'Fragmentary order',
  annex: 'Annex',
  other: 'Document',
};

export function DocumentsPage() {
  const { plan, ctx, members } = usePlan();
  const documents = useDocuments();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<DocumentMeta | null>(null);
  const mains = documents.filter((d) => !d.parentDocId || !documents.some((p) => p.id === d.parentDocId));
  const annexesOf = (id: string) =>
    documents
      .filter((d) => d.parentDocId === id)
      .sort((a, b) => (a.annexLetter ?? '').localeCompare(b.annexLetter ?? ''));

  const row = (d: DocumentMeta, nested: boolean) => (
    <li key={d.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 ${nested ? 'pl-8' : ''}`}>
      <Link
        to="/plans/$planId/documents/$docId"
        params={{ planId: plan.id, docId: d.id }}
        className="font-medium text-accent underline-offset-2 hover:underline"
      >
        {d.annexLetter ? `Annex ${d.annexLetter} – ` : ''}
        {d.title}
      </Link>
      <Badge>{KIND_LABELS[d.kind] ?? d.kind}</Badge>
      {d.ownerSection ? <Badge>{d.ownerSection}</Badge> : null}
      {d.assignees.length > 0 ? (
        <span className="text-xs text-muted">
          Assigned to {d.assignees.map((a) => memberName(members, a)).join(', ')}
        </span>
      ) : null}
      {canEditDocumentSettings(d, ctx) ? (
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEditing(d)}>
          Settings<span className="sr-only"> for {d.title}</span>
        </Button>
      ) : null}
    </li>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">Orders and annexes</h2>
        {canCreateDocuments(ctx) ? (
          <Button variant="primary" className="ml-auto" onClick={() => setCreating(true)}>
            New document
          </Button>
        ) : null}
      </div>
      {documents.length === 0 ? (
        <EmptyState title="No documents yet">Create an order from one of the pack’s templates.</EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {mains.flatMap((d) => [row(d, false), ...annexesOf(d.id).map((a) => row(a, true))])}
        </ul>
      )}
      {creating ? <NewDocumentDialog onClose={() => setCreating(false)} /> : null}
      {editing ? <DocumentSettingsDialog meta={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function NewDocumentDialog({ onClose }: { onClose: () => void }) {
  const { pack, doc, actor, plan } = usePlan();
  const documents = useDocuments();
  const navigate = useNavigate();
  const formats = pack.orders.formats;
  const [formatId, setFormatId] = useState(formats.find((f) => f.kind === 'opord')?.id ?? formats[0]?.id ?? '');
  const format = formats.find((f) => f.id === formatId) as OrderFormatT | undefined;
  const parents = documents.filter((d) => d.kind !== 'annex');
  const [parentId, setParentId] = useState(parents[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const isAnnex = format?.kind === 'annex';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!format) return;
    const id = createDocumentFromFormat(doc, format, actor, {
      title: title.trim() || format.title,
      parentDocId: isAnnex ? parentId || null : null,
    });
    onClose();
    void navigate({ to: '/plans/$planId/documents/$docId', params: { planId: plan.id, docId: id } });
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="New document"
      description="Documents start from the doctrine pack’s paragraph template."
    >
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <SelectField
          label="Template"
          value={formatId}
          onChange={(e) => setFormatId(e.target.value)}
          options={formats.map((f) => ({
            value: f.id,
            label: `${f.annexLetter ? `Annex ${f.annexLetter} – ` : ''}${f.title}${f.todo ? ' (needs SME review)' : ''}`,
          }))}
          hint={format?.description ?? format?.source}
        />
        {isAnnex ? (
          <SelectField
            label="Annex to"
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            options={parents.map((d) => ({ value: d.id, label: d.title }))}
            placeholder="No parent order"
          />
        ) : null}
        <TextField
          label="Title (optional)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={format?.title}
        />
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!format}>
            Create
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function DocumentSettingsDialog({ meta, onClose }: { meta: DocumentMeta; onClose: () => void }) {
  const { doc, pack, members, ctx } = usePlan();
  const [title, setTitle] = useState(meta.title);
  const [ownerSection, setOwnerSection] = useState(meta.ownerSection ?? '');
  const [assignees, setAssignees] = useState<string[]>(meta.assignees);
  const isPlanner = ctx.role === 'planner' || ctx.role === 'commander';
  const writers = members.filter((m) => ['commander', 'planner', 'section_lead', 'contributor'].includes(m.role));

  const save = (e: FormEvent) => {
    e.preventDefault();
    updateDocumentMeta(doc, meta.id, {
      title: title.trim() || meta.title,
      ...(isPlanner ? { ownerSection: ownerSection || null } : {}),
      assignees,
    });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Settings for ${meta.title}`}>
      <form onSubmit={save} className="flex flex-col gap-3" noValidate>
        <TextField label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <SelectField
          label="Owning staff section"
          value={ownerSection}
          disabled={!isPlanner}
          onChange={(e) => setOwnerSection(e.target.value)}
          options={pack.manifest.staffSections.map((s) => ({ value: s.id, label: `${s.id} – ${s.label}` }))}
          placeholder="None"
          hint="Section leads of this section can edit the document."
        />
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">Assigned to</legend>
          <div className="max-h-48 overflow-y-auto rounded border border-line p-2">
            {writers.map((m) => (
              <label key={`${m.id}-${m.role}`} className="flex items-center gap-2 py-0.5 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-accent"
                  checked={assignees.includes(m.id)}
                  onChange={(e) =>
                    setAssignees(
                      e.target.checked ? [...new Set([...assignees, m.id])] : assignees.filter((a) => a !== m.id),
                    )
                  }
                />
                {memberName(members, m.id)}
              </label>
            ))}
          </div>
        </fieldset>
        <DialogActions>
          {isPlanner ? (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() => {
                if (window.confirm(`Delete “${meta.title}”? Earlier versions keep a copy.`)) {
                  deleteDocument(doc, meta.id);
                  onClose();
                }
              }}
            >
              Delete
            </Button>
          ) : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

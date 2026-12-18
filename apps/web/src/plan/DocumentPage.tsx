import {
  bannerText,
  buildOrderModel,
  canEditDocumentBody,
  canPlan,
  type DocumentMeta,
  fragmentName,
  type PlanRole,
  portionMark,
  readCards,
  releasabilityLabels,
  screenMarking,
} from '@openopord/domain';
import { fragmentToJson } from '@openopord/editor-schema';
import { Alert, Badge, Button, Dialog, DialogActions, EmptyState } from '@openopord/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import type { Editor } from '@tiptap/react';
import { useMemo, useState } from 'react';
import { api, errorMessage } from '../api/client';
import type { SnapshotView } from '../api/types';
import { bytes } from '../lib/format';
import { CardIndex } from './editor/nodes';
import { EditorToolbar, OrderEditorContent, useCurrentSection, useOrderEditor } from './editor/OrderEditor';
import { typeLabel } from './labels';
import { memberName, useCards, useDocuments, usePlan, useThreads, useYVersion } from './session';
import { ThreadView } from './Threads';

export function DocumentPage() {
  const { docId } = useParams({ strict: false }) as { docId: string };
  const { plan } = usePlan();
  const documents = useDocuments();
  const meta = documents.find((d) => d.id === docId);
  if (!meta) {
    return (
      <EmptyState title="Document not found">
        It may have been deleted.{' '}
        <Link to="/plans/$planId/documents" params={{ planId: plan.id }} className="text-accent underline">
          Back to orders
        </Link>
      </EmptyState>
    );
  }
  return <DocumentEditorPage key={meta.id} meta={meta} />;
}

function DocumentEditorPage({ meta }: { meta: DocumentMeta }) {
  const { plan, ctx, members, pack } = usePlan();
  const documents = useDocuments();
  const cards = useCards();
  const index = useMemo(() => ({ cards, byId: new Map(cards.map((c) => [c.id, c])) }), [cards]);
  const canEditBody = canEditDocumentBody(meta, ctx);
  const editor = useOrderEditor(meta, canEditBody);
  const parent = meta.parentDocId ? documents.find((d) => d.id === meta.parentDocId) : null;
  const annexes = documents.filter((d) => d.parentDocId === meta.id);

  return (
    <CardIndex.Provider value={index}>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Link to="/plans/$planId/documents" params={{ planId: plan.id }} className="text-sm text-accent underline">
              Orders
            </Link>
            <span aria-hidden="true" className="text-muted">
              /
            </span>
            {parent ? (
              <>
                <Link
                  to="/plans/$planId/documents/$docId"
                  params={{ planId: plan.id, docId: parent.id }}
                  className="text-sm text-accent underline"
                >
                  {parent.title}
                </Link>
                <span aria-hidden="true" className="text-muted">
                  /
                </span>
              </>
            ) : null}
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">
              {meta.annexLetter ? `Annex ${meta.annexLetter} – ` : ''}
              {meta.title}
            </h2>
            <DocumentMarking documentId={meta.id} />
            {meta.ownerSection ? <Badge>{meta.ownerSection}</Badge> : null}
            {!canEditBody ? <Badge tone="warning">Read-only for you</Badge> : null}
            <div className="ml-auto flex flex-wrap gap-2">
              <a
                className="inline-flex min-h-8 items-center rounded-md border border-line-strong bg-surface px-2.5 text-sm font-medium hover:bg-subtle"
                href={`/api/plans/${plan.id}/documents/${meta.id}/preview`}
                target="_blank"
                rel="noreferrer"
              >
                Print preview
              </a>
              {!meta.parentDocId && canPlan(plan.myRole as PlanRole, 'plan.issue') ? (
                <IssueButton documentId={meta.id} title={meta.title} />
              ) : null}
            </div>
          </div>
          {meta.assignees.length > 0 ? (
            <p className="mb-2 text-sm text-muted">
              Assigned to {meta.assignees.map((a) => memberName(members, a)).join(', ')}
            </p>
          ) : null}
          <div className="rounded-lg border border-line bg-surface">
            {editor ? (
              <>
                <EditorToolbar editor={editor} meta={meta} canEditBody={canEditBody} />
                <OrderEditorContent editor={editor} />
              </>
            ) : null}
          </div>
          {annexes.length > 0 ? (
            <section aria-labelledby="annexes" className="mt-4">
              <h3 id="annexes" className="text-sm font-semibold">
                Annexes
              </h3>
              <ul className="mt-1 flex flex-wrap gap-2">
                {annexes.map((a) => (
                  <li key={a.id}>
                    <Link
                      to="/plans/$planId/documents/$docId"
                      params={{ planId: plan.id, docId: a.id }}
                      className="inline-block rounded border border-line bg-surface px-2 py-1 text-sm hover:border-accent"
                    >
                      {a.annexLetter ? `Annex ${a.annexLetter} – ` : ''}
                      {a.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
        <aside className="flex flex-col gap-4" aria-label="Paragraph guidance and comments">
          {editor ? <SectionGuidance editor={editor} /> : null}
          <DocumentComments documentId={meta.id} editor={editor} />
          <p className="text-xs text-muted">
            Format from {pack.manifest.name}. Card lists show {typeLabel(pack, 'Task', true).toLowerCase()} and other
            Cards live.
          </p>
        </aside>
      </div>
    </CardIndex.Provider>
  );
}

/**
 * The banner this document's exports carry: its highest marking, never below the system marking, and the groups
 * every paragraph and Card in it is released to.
 */
function DocumentMarking({ documentId }: { documentId: string }) {
  const { doc, settings, pack } = usePlan();
  const v = useYVersion(doc, ['cards', fragmentName(documentId)]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: v signals changes inside doc.
  const { marking, labels } = useMemo(() => {
    const model = buildOrderModel(fragmentToJson(doc.getXmlFragment(fragmentName(documentId))) as never, {
      cards: readCards(doc),
      formats: pack.orders.numbering,
    });
    return {
      marking: screenMarking(settings, model.markingIds),
      labels: releasabilityLabels(settings, model.releasableTo),
    };
  }, [doc, documentId, v, settings, pack]);
  return (
    <span
      className="rounded px-1.5 py-px text-xs font-bold"
      style={{ background: marking.bannerColor, color: marking.textColor }}
      title="The highest marking in this document, never below the system marking, and the groups every part of it is released to; its exports carry this banner."
    >
      <span className="sr-only">Document marking: </span>
      {bannerText(marking, labels)}
      {marking.label === marking.abbrev ? '' : ` ${portionMark(marking)}`}
    </span>
  );
}

function SectionGuidance({ editor }: { editor: Editor }) {
  const section = useCurrentSection(editor);
  return (
    <section aria-labelledby="guidance" className="rounded-lg border border-line bg-surface p-3">
      <h3 id="guidance" className="text-sm font-semibold">
        This paragraph
      </h3>
      <div aria-live="polite">
        {section ? (
          <>
            <p className="mt-1 text-sm font-medium">{section.title || 'Untitled paragraph'}</p>
            <p className="mt-1 text-sm text-muted">{section.prompt ?? 'No prompt in the pack for this paragraph.'}</p>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted">Place the cursor in a paragraph to see the pack’s prompt for it.</p>
        )}
      </div>
    </section>
  );
}

function DocumentComments({ documentId, editor }: { documentId: string; editor: Editor | null }) {
  const threads = useThreads().filter((t) => t.anchor.kind === 'document' && t.anchor.documentId === documentId);
  const [showResolved, setShowResolved] = useState(false);
  const shown = threads.filter((t) => showResolved || !t.resolved);
  const focusThread = (threadId: string, quote?: string) => {
    if (!editor) return;
    let range: { from: number; to: number } | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (range) return false;
      if (node.isText && node.marks.some((m) => m.type.name === 'comment' && m.attrs.threadId === threadId)) {
        range = { from: pos, to: pos + node.nodeSize };
      } else if (node.isText && quote && node.text?.includes(quote)) {
        const at = pos + (node.text?.indexOf(quote) ?? 0);
        range = { from: at, to: at + quote.length };
      }
      return true;
    });
    if (range) editor.chain().focus().setTextSelection(range).scrollIntoView().run();
  };
  return (
    <section aria-labelledby="doc-comments" className="rounded-lg border border-line bg-surface p-3">
      <div className="flex items-center gap-2">
        <h3 id="doc-comments" className="text-sm font-semibold">
          Comments ({threads.filter((t) => !t.resolved).length} open)
        </h3>
        <label className="ml-auto flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            className="accent-accent"
            checked={showResolved}
            onChange={(e) => setShowResolved(e.target.checked)}
          />
          Show resolved
        </label>
      </div>
      <div className="mt-2 flex flex-col gap-2">
        {shown.length === 0 ? (
          <p className="text-sm text-muted">Select text and choose Comment to start a thread.</p>
        ) : null}
        {shown.map((t) => (
          <ThreadView
            key={t.id}
            thread={t}
            onFocus={() => focusThread(t.id, t.anchor.kind === 'document' ? t.anchor.quote : undefined)}
          />
        ))}
      </div>
    </section>
  );
}

function IssueButton({ documentId, title }: { documentId: string; title: string }) {
  const { plan } = usePlan();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<SnapshotView | null>(null);
  const issue = async () => {
    setBusy(true);
    setError(null);
    try {
      const snapshot = await api.post<SnapshotView>(`/api/plans/${plan.id}/issue`, { documentId });
      setIssued(snapshot);
      await queryClient.invalidateQueries({ queryKey: ['plan', plan.id] });
      await queryClient.invalidateQueries({ queryKey: ['plans'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        Issue order
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setIssued(null);
        }}
        title={issued ? `Issued ${issued.orderNumber ?? ''}` : `Issue “${title}”?`}
        description={
          issued
            ? 'The order is saved as a numbered version with its PDF and Word files.'
            : 'This saves a numbered, unchangeable version of the plan with PDF and Word exports of this order and its annexes.'
        }
      >
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {issued ? (
          <ul className="flex flex-col gap-2">
            {issued.exports.map((f) => (
              <li key={f.id}>
                <a className="font-medium text-accent underline" href={`/api/exports/${f.id}`} download>
                  Download {f.format.toUpperCase()}: {f.filename}
                </a>{' '}
                <span className="text-xs text-muted">({bytes(f.size)})</span>
              </li>
            ))}
          </ul>
        ) : null}
        <DialogActions>
          {issued ? (
            <Button variant="primary" onClick={() => setOpen(false)}>
              Done
            </Button>
          ) : (
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="primary" busy={busy} onClick={issue}>
                Issue order
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}

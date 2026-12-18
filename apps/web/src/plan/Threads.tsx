import { addThreadMessage, canComment, setThreadResolved, type ThreadData } from '@openopord/domain';
import { Badge, Button, TextAreaField } from '@openopord/ui';
import { type FormEvent, useState } from 'react';
import { when } from '../lib/format';
import { memberName, usePlan } from './session';

/** People mentioned as "@Name" (by name, case-insensitive) among the plan's members. */
export function findMentions(body: string, members: readonly { id: string; name: string }[]): string[] {
  const lower = body.toLowerCase();
  return members.filter((m) => lower.includes(`@${m.name.toLowerCase()}`)).map((m) => m.id);
}

export function ThreadView({ thread, onFocus }: { thread: ThreadData; onFocus?: () => void }) {
  const { doc, ctx, actor, members } = usePlan();
  const [reply, setReply] = useState('');
  const may = canComment(ctx);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    addThreadMessage(doc, thread.id, { body: reply.trim(), mentions: findMentions(reply, members) }, actor);
    setReply('');
  };
  const quote = thread.anchor.kind === 'document' ? thread.anchor.quote : undefined;
  return (
    <article
      className={`rounded-md border p-3 ${thread.resolved ? 'border-line bg-subtle' : 'border-line-strong bg-surface'}`}
    >
      {quote ? (
        <button
          type="button"
          onClick={onFocus}
          className="mb-2 block w-full truncate border-l-4 border-[#c99700] pl-2 text-left text-sm italic text-muted hover:text-ink"
        >
          “{quote}”
        </button>
      ) : null}
      <ol className="flex flex-col gap-2">
        {thread.messages.map((m) => (
          <li key={m.id} className="text-sm">
            <p>
              <span className="font-medium">{memberName(members, m.authorId)}</span>{' '}
              <time className="text-xs text-muted" dateTime={m.createdAt}>
                {when(m.createdAt)}
              </time>
            </p>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </li>
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {thread.resolved ? <Badge tone="success">Resolved</Badge> : null}
        {may ? (
          <Button size="sm" variant="ghost" onClick={() => setThreadResolved(doc, thread.id, !thread.resolved, actor)}>
            {thread.resolved ? 'Reopen' : 'Resolve'}
          </Button>
        ) : null}
      </div>
      {may && !thread.resolved ? (
        <form onSubmit={submit} className="mt-2 flex flex-col gap-2">
          <TextAreaField
            label="Reply"
            hideLabel
            rows={2}
            placeholder="Reply… use @Name to mention someone"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
          />
          <Button type="submit" size="sm" className="self-end" disabled={!reply.trim()}>
            Reply
          </Button>
        </form>
      ) : null}
    </article>
  );
}

/** A form to start a thread. */
export function NewThread({
  onSubmit,
  label = 'Add a comment',
}: {
  onSubmit: (body: string, mentions: string[]) => void;
  label?: string;
}) {
  const { members } = usePlan();
  const [body, setBody] = useState('');
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body.trim()) return;
        onSubmit(body.trim(), findMentions(body, members));
        setBody('');
      }}
    >
      <TextAreaField
        label={label}
        rows={2}
        placeholder="Use @Name to mention someone"
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <Button type="submit" size="sm" className="self-end" disabled={!body.trim()}>
        Comment
      </Button>
    </form>
  );
}

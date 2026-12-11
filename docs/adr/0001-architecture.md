# ADR-0001: Architecture

Status: accepted (kickoff, 2026-12-11)

## Decision

One Yjs document per plan is the source of truth for everything staff edit together: Cards, links between Cards,
order documents (rich text), the process tracker and comment threads. Postgres holds everything that needs
relational integrity, permission checks or immutability: identity, the unit tree, memberships, plan metadata,
the persisted Yjs state, snapshots, exports, the activity log and a searchable projection of Cards.

```mermaid
flowchart LR
  subgraph Browser
    W[apps/web<br/>React + Tiptap + Yjs]
  end
  W -- REST /api --> S[apps/server<br/>Fastify]
  W -- WebSocket /collab --> C[apps/collab<br/>Hocuspocus]
  S -- internal HTTP<br/>shared secret --> C
  S --> P[(Postgres + pgvector)]
  C --> P
  A[apps/ai<br/>phase 4] -. Suggestions only .-> S
```

## Repo layout

| Path | Holds |
| --- | --- |
| `apps/web` | React front end. Binds to the plan's Yjs document through the Hocuspocus provider. |
| `apps/server` | REST API, auth, plan metadata, snapshots, exports, doctrine pack API, seed. |
| `apps/collab` | Hocuspocus server: auth hook, per-update write policy, persistence, Card projection, internal endpoints. |
| `apps/ai` | AI gateway, retrieval, agents and MCP server (phase 4). |
| `packages/domain` | Pure logic and types: roles, markings, Card schemas, reverse planning, numbering, the Yjs plan-document layout and the update write policy. No I/O. |
| `packages/doctrine` | Pack schema (zod), YAML loader and the shipped packs. |
| `packages/db` | Drizzle schema, SQL migrations and query helpers shared by server and collab. Added because both processes need the same tables. |
| `packages/editor-schema` | The order editor's ProseMirror schema (Tiptap extensions without views) and Yjs⇄JSON conversion. Shared so the server renders exports from exactly the schema the browser edits. |
| `packages/ui` | Shared React components, including the marking banner. |

## How the parts fit

- **Cards** live in the plan document's `cards` map, one nested map per Card, so two people editing different fields
  of one Card both keep their change. Order documents embed Cards by id (`cardEmbed`, `cardList` nodes); they never
  copy Card text. Editing an embed opens the Card itself.
- **Rich text** for each order or annex is a Yjs XML fragment named `doc:<documentId>` in the same plan document,
  edited with Tiptap's collaboration extension.
- **Permissions** are checked in three places:
  1. REST: every route resolves the caller's effective role on the plan's unit (roles inherit down the unit tree) and
     checks the action against the role matrix in `packages/domain/src/roles.ts`.
  2. Collaboration: the browser asks the server for a collaboration token (HMAC-signed, 5 minutes, bound to user and
     plan). The collab server verifies it and re-reads the role from Postgres. Observers connect read-only. Partners
     are refused; they read a filtered, releasable-only REST view. Contributors and section leads connect with write
     access, but every Yjs update they send is decoded in the `beforeSync` hook and checked against the write policy
     (`packages/domain/src/updatePolicy.ts`): a contributor may write comment threads, documents and process steps
     assigned to them, and the status of Tasks assigned to them; a section lead may also create Cards and edit Cards and
     documents owned by their staff section. A forbidden update closes the connection with code 4403.
  3. AI gateway (phase 4): the same role and marking checks before any retrieval or tool call.
- **Markings**: the organization's settings hold a ranked marking list, releasability groups and the system marking.
  Cards and order paragraphs carry a marking; `highestMarking` in `packages/domain` rolls them up. The web shell draws
  the system banner on every screen; each export carries the rolled-up marking of its contents in the header and
  footer of every page. Unknown markings roll up as the highest known marking (fail safe).
- **Server-initiated changes** (seeding a plan, restoring a snapshot, later accepting Suggestions) go through the
  collab server's internal HTTP endpoints, protected by a shared secret, which apply them through a Hocuspocus direct
  connection. Connected browsers receive them like any other edit, and nothing overwrites a document that is loaded in
  memory. Exports and snapshots read the freshest state the same way.
- **Persistence**: the collab server stores the full Yjs state per plan (debounced 2 s, max 10 s) and, in the same
  transaction, refreshes the `cards` projection used for search, partner views and (phase 4) retrieval.
- **Activity log**: an append-only table (a trigger rejects UPDATE and DELETE). REST actions log directly; the collab
  server logs which Cards and documents each user changed, aggregated per store.
- **Snapshots** copy the plan's Yjs state and a JSON rendering. Issuing an order creates a numbered snapshot and its PDF
  and DOCX exports. Restore first snapshots the current state, then rewrites the live document from the snapshot.
- **Offline (phase 6)**: y-indexeddb keeps the plan document in the browser; Yjs merges on reconnect. Because the write
  policy runs on sync step 2 as well as live updates, offline edits by restricted roles are checked on reconnect.

## Auth

- Email and password with argon2id (`@node-rs/argon2`); sessions are random 256-bit tokens in an httpOnly,
  SameSite=Lax cookie, stored hashed (SHA-256) in Postgres. State-changing requests must send JSON, which blocks
  cross-site form posts.
- OIDC through `openid-client` (panva, certified relying-party library, MIT, maintained), with PKCE, state and nonce.
  Smart-card sign-in (CAC or PIV) works through the organization's identity provider. OIDC users must hold an invite
  or a linked identity unless `OIDC_AUTO_PROVISION=true`.
- Invite links and admin-issued password-reset links work without email: the admin copies the link to the person.
- Rejected: Better Auth (large surface, its own schema and default password hashing), Lucia (deprecated as a library
  in 2025), Auth.js (Next.js-centric).
- Org admins manage the organization but get no plan content unless they also hold a unit role (least privilege).

## Exports

Orders render from the shared editor schema to an intermediate order model (`packages/domain/src/orderModel.ts`), then
to HTML and to DOCX (`docx`). PDF comes from that HTML in headless Chromium (Playwright) with the marking banner and page
numbers in the header and footer. Exports are stored in Postgres (`bytea`) so a backup includes them; attachments
(later) use S3-compatible storage or local disk.

## Time

All times are stored in UTC. Each plan has an IANA time zone; the UI and exports show date-time groups
(DDHHMM(zone) MON YY), with `Z` for UTC.

## Options rejected

| Option | Why not |
| --- | --- |
| Cards as Postgres rows, only rich text in Yjs | Two sync mechanisms; embeds and offline merge would need cross-store consistency. |
| API and collaboration in one process | Simpler, but the collab server must scale and restart independently of the API. |
| ShareDB (operational transform) | Needs a central server for every edit; poor offline story. |
| Automerge | Smaller rich-text editor ecosystem than Yjs with Tiptap. |
| One Yjs document per order | Card embeds would cross documents; one plan document keeps Cards and their uses in one transaction. |
| Per-paragraph access control inside a document | Yjs updates cannot be filtered per reader; partners get server-filtered read-only views instead. |

## Consequences

- A very large plan (5,000 Cards, phase 6 target) loads as one document; we will measure and, if needed, split
  attachments and history out of it.
- Fine-grained write checks cost one update decode per message from restricted roles; planners and commanders skip it.
- Readers always receive the whole plan document, so per-Card visibility below "the whole plan" exists only for partners,
  through REST.

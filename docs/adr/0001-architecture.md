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
     are refused; they read a filtered, releasable-only REST view. Every Yjs update from every writing role is decoded
     in the `beforeSync` hook (live updates and sync step 2) and checked by `checkUpdate` in
     `packages/domain/src/updatePolicy.ts`. For every writing role, a marking it sets on a Card or a paragraph must be
     a single marking the organization has, at or below the highest allowed marking; before refusing one, the server
     re-reads the settings, so a marking an admin has just allowed works at once. Comments keep their authors for
     every role: a message can be added only as yourself and never edited or deleted, a thread cannot be replaced, and
     a resolution names the person who resolved it. Contributors and section leads are also
     held to the write policy: a contributor may write comment threads, documents and process steps assigned to them,
     and the status of Tasks assigned to them; a section lead may also create Cards and edit Cards and documents owned
     by their staff section. An update that cannot be traced to a location is refused. A forbidden update closes the
     connection with code 4403 and a `forbidden:` reason; the browser starts a fresh session without its refused local
     edits.
  3. AI gateway (phase 4): the same role and marking checks before any retrieval or tool call.
- **Markings**: the organization's settings hold a ranked marking list, releasability groups, the system marking and
  the highest allowed marking (the ceiling).
  - Cards and order paragraphs carry a marking and releasability groups; `highestMarking` in `packages/domain` rolls
    up the markings. A Card shown in a document counts with the Cards its lines name by title.
  - Unknown markings roll up as the highest known marking (fail safe).
  - The system marking is the floor of every banner: a screen shows the higher of the system marking and the highest
    marking of the content on it (`screenMarking`). Each export carries the rolled-up marking of its contents, never
    below the system marking, in the header and footer of every page. Comparing two versions raises the screen to the
    highest marking in either version.
  - A product is released to a group only when every portion in it (each paragraph and each Card it shows) is
    (`commonReleasability`); its banner then names the group, for example "CUI//REL TO COALITION". Portion marks
    carry releasability too: "(U//REL TO COALITION)".
  - The ceiling is the highest marking content may carry; by default it is the highest configured marking. The system
    marking cannot exceed it (`validateMarkingSettings`). The UI offers only markings up to the ceiling. The collab
    server refuses an update that sets a higher or unknown marking, and the API refuses to restore a version that
    carries one.
  - Lowering the ceiling keeps markings that content already carries; the Card panel and the editor show them as "not
    allowed". Splitting such a paragraph copies its marking to the new paragraph, which is refused like any other new
    marking above the ceiling.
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
- A grant counts only in the organization of the person who holds it. An invite adds its role to an existing account
  only when it is for that account's organization and, if it names an email address, for that address; the invite
  page and OIDC sign-in apply the same check.
- Partners get a reduced plan record (id, unit, title, type, status, pack and time zone; no times, area of operations
  or related plans) and see only the units that hold their plans.

## Deployment

- Docker Compose runs four services: `web` (nginx serving the built app), `server`, `collab` and `db` (Postgres 16
  with pgvector), plus a one-shot `init-secrets` job. Only `web` publishes a port (8080); nginx proxies `/api` to the
  server and `/collab` to the collaboration server.
- nginx sends a strict Content Security Policy (no inline scripts, no `eval`), `X-Frame-Options: DENY`, `nosniff` and a
  referrer policy. Zod 4 probes `eval` for its JIT, so the web app turns that off before anything else loads
  (`apps/web/src/zodConfig.ts`).
- One Dockerfile builds all three images. The `server` image builds on the Playwright base image, because it renders
  PDFs in headless Chromium; that image ships Node 24. The `collab` image, development and CI use Node 22. Both Node
  images run as a non-root user. The server image finds packs and migrations through `PACKS_DIR` and
  `MIGRATIONS_DIR`; the collaboration server needs neither.
- `init-secrets` generates the collaboration secret on first start into a shared volume; both servers read it through
  `COLLAB_SECRET_FILE`, so a first install needs no secret in `.env`. Setting `COLLAB_SECRET` overrides the file.
- The server migrates the database on start (`MIGRATE_ON_START`) and seeds the demo organization when `SEED_DEMO=true`.
  A real install sets `SEED_DEMO=false`; on an empty database the server then logs a one-time link (valid 7 days) that
  creates the first admin account.
- Builds behind a TLS-inspecting proxy pass its CA certificate as a build secret (`docker/compose.build-ca.yml`); the
  images never keep it.
- Client addresses (for the sign-in rate limit and logs): nginx replaces `X-Forwarded-For` with the address it sees,
  so a client cannot choose its own, and the API server trusts that header only from proxies on the private network
  (`TRUST_PROXY=loopback,uniquelocal`). Behind another reverse proxy, `TRUSTED_PROXY` names it, and nginx reads the
  client address from that proxy's header. `TRUST_PROXY` takes addresses, not a hop count: Fastify ignores hop
  counts and trusts nothing, so they are refused.
- MinIO (S3-compatible storage) is deferred until attachments exist: exports live in Postgres, so a database backup
  holds them.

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
- Every update from a writing role costs one decode in the collab server (for the marking and comment checks, and
  for restricted roles the write policy too), plus a read of the organization's marking settings, which is cached
  for 10 seconds. Lowering the ceiling therefore takes up to 10 seconds to reach connected sessions; raising it works
  at once, because the server re-reads the settings before refusing a marking.
- Readers always receive the whole plan document, so per-Card visibility below "the whole plan" exists only for partners,
  through REST.

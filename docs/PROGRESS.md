# Progress log

Newest entry first. Each entry: what changed, what's next, open questions.

## 2026-12-12: Phases 0 and 1 done

### What changed

**Phase 0: Foundations**
- The monorepo: pnpm workspaces, Turborepo, strict TypeScript, Biome, Vitest and Playwright.
- CI (`.github/workflows/ci.yml`) has three jobs:
  - checks: typecheck, lint, unit tests;
  - E2E against the development servers;
  - E2E against the Docker stack.
- Postgres schema (Drizzle) and SQL migrations. Triggers keep the activity log and snapshots append-only.
- Pure role and marking logic in `packages/domain`:
  - roles inherit down the unit tree;
  - markings roll up, and unknown markings count as the highest;
  - the system marking is the banner floor; the highest allowed marking (the ceiling) caps what content may carry.
- Authentication:
  - argon2id passwords and hashed session tokens;
  - invite links and admin-issued reset links, which need no email;
  - OIDC with PKCE.
- Organization admin API and screens for units, members, grants and marking settings. Every state change writes an
  activity entry.
- The collaboration server (Hocuspocus) checks every update before applying it:
  - Connections need a short-lived token, and the server re-reads the role from Postgres.
  - Observers are read-only; partners are refused.
  - Each update from a writing role is decoded, live and on sync step 2.
  - Markings above the ceiling are refused for every role. The write policy also applies to contributors and section
    leads.
  - Plan state is stored in Postgres with a Card projection and activity entries.
- The web shell has a marking banner at the top and bottom of every screen. Its pages (sign-in, invite, reset, admin)
  pass axe and work at 375 px.
- Docker Compose runs nginx with a strict CSP, the API server, the collaboration server and Postgres with pgvector.
  - The demo organization is seeded on first start.
  - The collaboration secret is generated on first start.
  - `docker/compose.build-ca.yml` handles TLS-inspecting proxies.
- Development setup: `.env.development.example`, `docker/compose.dev.yml` (Postgres only), and scripts that read the
  settings file.
- A Claude Code Stop hook blocks finishing while `pnpm typecheck` fails.

**Phase 1: Plans and orders**
- Five doctrine packs ship (us-army-mdmp, us-army-tlp, us-joint-jpp, nato-copd, generic-operation). A zod-validated
  loader reads them.
- Reverse planning applies the 1/3–2/3 rule and sets step deadlines from pack shares.
- Plans API: create a plan from a pack, list plans per unit, change key times and status, link child plans.
- One Yjs document per plan holds Cards, links, order documents, the process tracker and comment threads. Card field
  schemas include MGRS validation.
- Process tracker: steps with owners, due times and status.
- Cards screen: lists by type, a schema-driven editor, markings, and a "Used in" panel.
- Order editor (Tiptap):
  - live collaboration with presence and comments;
  - templates from the pack;
  - Card embeds and filtered Card lists;
  - automatic numbering;
  - portion markings, rolled up into the banner.
- Issuing an order makes a numbered snapshot plus PDF and DOCX files, each with banners and page numbers.
- Version history: browse versions, compare them, restore one. A restore saves the current state first, and the API
  refuses a version that carries markings above the ceiling.
- Partner view: a read-only REST view of releasable Cards only.
- Demo operation: OPERATION GRANITE SHIELD (MDMP), with Cards, an OPORD and annexes.

**Late changes in this phase**
- The marking ceiling is now enforced in three places: the collaboration server, version restore, and the UI (which
  already offered only allowed markings). Markings set before the ceiling was lowered are shown as "not allowed".
- Zod's JIT is turned off (`apps/web/src/zodConfig.ts`), so the web app runs under the strict CSP with no violations.
- Turborepo runs in loose environment mode, and turbo telemetry is off in the hook, CI and the README.
- New E2E test: the Cards screen filters by type, sets a marking and shows where a Card is used.
- Unknown addresses show the not-found page directly. The router used to render it inside the signed-in shell, which
  failed before the person was known.
- A screen that fails to render shows an error page with the banner and a reload button. Before, the router's default
  error view replaced the whole frame, banner included.
- Signing out no longer makes the signed-in shell fail on its way to the sign-in page. E2E tests cover all three.

### Checks (2026-12-12)

- `pnpm typecheck`: 9 of 9 tasks pass.
- `pnpm lint`: 205 files clean.
- `pnpm test`: 24 files, 597 tests pass.
- `pnpm e2e` against the development servers: 14 tests pass.
- Docker stack, rebuilt from this tree and started from empty volumes:
  - all four services are healthy;
  - `E2E_BASE_URL=http://localhost:8080 pnpm e2e` passes all 14 tests;
  - a Playwright scan of the app finds no CSP violations.

### What's next

- **Phase 2, visual views:** timeline, sync matrix, task organization, MGRS conversions, map editing, overlays,
  whiteboard, risk register and the decision support matrix.
  - Build the map last.
  - Before adding mil-sym-ts, write an ADR comparing it with milsymbol plus styled geometry.
- **Phases 3–6** follow `docs/PLAN.md`.

### Open questions

- **Kickoff defaults.** The kickoff interview was skipped. These defaults need confirming: name OpenOPORD, Apache-2.0,
  battalion-to-division staffs, us-army-mdmp as the default pack, UNCLASSIFIED system marking, Docker Compose, AI off.
- **Doctrine review.** The packs hold 30 `TODO(SME):` notes, plus 5 in code, where wording or planning factors must
  be checked against the named publications by a subject-matter expert.
- **Node versions.** The server image uses the Playwright base image, which ships Node 24; everything else uses
  Node 22. Should the server pin a Node 22 Playwright image, or should everything move to Node 24?
- **Storage (0.12, partly done).** MinIO is deferred until attachments exist. Exports are stored in Postgres, so a
  database backup includes them.
- **Lowering the ceiling.** It keeps markings that content already carries. Should the admin API refuse to lower it
  while any plan holds content above the new ceiling?
- **CI has not run yet.** It runs on pushes to `main` and on pull requests; this branch has neither yet.
- **Later phases.** The `local-ai` Compose profile arrives in Phase 6 (6.2) and `pnpm eval` in Phase 4.

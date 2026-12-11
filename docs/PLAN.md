# OpenOPORD build plan

Each task is half a day or less. "Check" is the acceptance check; "Test" is the automated test that proves it.
Status: `[x]` done, `[~]` partly done (see PROGRESS.md), `[ ]` not started.

## Phase 0: Foundations

- [ ] **0.1 Monorepo.** pnpm workspaces, Turborepo, TypeScript strict, Biome, Vitest, Playwright.
  Check: `pnpm typecheck`, `pnpm lint`, `pnpm test` run green on a clean clone. Test: CI workflow.
- [ ] **0.2 Database.** Drizzle schema for orgs, units, users, grants, identities, sessions, invites, password resets,
  plans, plan state, Card projection, snapshots, exports, activity; SQL migrations; append-only triggers.
  Check: `pnpm db:migrate` on an empty Postgres. Test: `packages/db/src/schema.test.ts` (migrations apply; UPDATE and
  DELETE on activity and snapshots are rejected).
- [ ] **0.3 Roles and inheritance.** Role matrix and effective-role resolution as pure functions.
  Check: every role × action pair has an expected answer. Test: `packages/domain/src/roles.test.ts`.
- [ ] **0.4 Markings.** Marking list, roll-up (unknown = highest), validation against the system marking.
  Test: `packages/domain/src/markings.test.ts`.
- [ ] **0.5 Auth: passwords and sessions.** argon2id, session cookie, logout, `GET /api/auth/me`.
  Test: `apps/server/src/auth/auth.test.ts`.
- [ ] **0.6 Invites and admin password reset.** Invite links with role and unit; reset links an admin hands over.
  Test: `apps/server/src/auth/invites.test.ts`.
- [ ] **0.7 OIDC.** Authorization code with PKCE via openid-client; link identity on first login from an invite.
  Check: sign-in against a test identity provider. Test: `apps/server/src/auth/oidc.test.ts` (in-process provider).
- [ ] **0.8 Organization admin API.** Units tree, members, grants, markings settings; each route enforces the matrix.
  Test: `apps/server/src/routes/permissions.test.ts` runs every role against every route.
- [ ] **0.9 Activity log.** Append-only writes from every state-changing route; admin and plan views.
  Test: covered in route tests (each mutation writes one entry).
- [ ] **0.10 Collaboration server.** Hocuspocus with token auth, role check, read-only observers, partner refusal,
  Postgres persistence. Test: `apps/collab/src/collab.test.ts` (real WebSocket clients).
- [ ] **0.11 Web shell.** Login, invite, reset pages; banner top and bottom on every page; admin screens.
  Test: `e2e/foundation.spec.ts` (sign in, banner on every route, axe).
- [ ] **0.12 Docker Compose and seed.** web (nginx), server, collab, Postgres with pgvector, optional MinIO; seed with a
  demo organization and operation. Check: `docker compose up --build` on a clean clone; demo admin signs in.
- [ ] **0.13 Stop hook.** `.claude/settings.json` runs `pnpm typecheck` and blocks finishing while it fails.

## Phase 1: Plans and orders (first usable release)

- [ ] **1.1 Doctrine pack schema and loader.** YAML packs validated by zod; the five shipped packs load.
  Test: `packages/doctrine/src/loader.test.ts`.
- [ ] **1.2 Reverse planning.** 1/3–2/3 rule (configurable) and step deadlines from pack shares.
  Test: `packages/domain/src/reversePlanning.test.ts` (0800 → 1600 gives 1040).
- [ ] **1.3 Plans API.** Create from a pack, list per unit, update key times and status, child plan link.
  Test: `apps/server/src/routes/plans.test.ts`.
- [ ] **1.4 Plan document layout and Card schemas.** Yjs helpers, Card field schemas, MGRS validation.
  Test: `packages/domain/src/planDoc.test.ts`, `cards.test.ts`.
- [ ] **1.5 Update write policy.** Decode each update, map it to Cards, documents, threads and steps, allow or deny per
  role. Test: `packages/domain/src/updatePolicy.test.ts` and the collab test for a forbidden edit.
- [ ] **1.6 Process tracker.** Pack steps with owner, due time (reverse planning) and status.
  Test: E2E `e2e/plan.spec.ts`.
- [ ] **1.7 Cards UI.** Lists by type, schema-driven editor, markings, usage panel. Test: `usage.test.ts`, E2E.
- [ ] **1.8 Orders editor.** Tiptap with collaboration, presence, comments, templates from the pack, Card embeds and
  filtered lists, automatic numbering, portion markings and roll-up. Tests: `numbering.test.ts`, `orderModel.test.ts`,
  E2E two browsers see each other's edits within 1 s; editing a Task updates every embed.
- [ ] **1.9 Issue order.** Numbered snapshot, PDF and DOCX with banners and page numbers.
  Test: `apps/server/src/exports/exports.test.ts` (banner = highest marking), E2E download.
- [ ] **1.10 Version history.** Browse, compare, restore snapshots. Test: `apps/server/src/routes/snapshots.test.ts`.
- [ ] **1.11 Partner view.** Read-only, releasable-only REST view of Cards. Test: `plans.test.ts`.
- [ ] **1.12 Demo operation.** Seed an MDMP operation with Cards, an OPORD and annexes.

## Phase 2: Visual views

- [ ] **2.1 Timeline.** TimeEvents and reverse-planning bars; drag to change. Test: E2E drag updates the Card.
- [ ] **2.2 Sync matrix.** Rows units or warfighting functions, columns times or phases. Test: E2E move updates order.
- [ ] **2.3 Task organization and command relationships.** Charts from Unit Cards. Test: unit test of tree building.
- [ ] **2.4 Grid conversions.** MGRS ⇄ lat/long with `mgrs` and `proj4`. Test: published test points.
- [ ] **2.5 Map base.** MapLibre, configurable base map, offline PMTiles. Test: E2E loads an offline pack.
- [ ] **2.6 Map editing.** Points, lines, areas as Location Cards; grid reference shown in the order. Test: E2E.
- [ ] **2.7 Unit symbols and control measures.** milsymbol; ADR on mil-sym-ts (license, bundle size, offline).
- [ ] **2.8 Overlays.** Reusable overlays across plans. Test: API test.
- [ ] **2.9 Whiteboard.** Excalidraw sketches embeddable in orders and briefs. Test: E2E embed.
- [ ] **2.10 Risk register.** Hazard Cards with the pack's risk matrix. Test: every matrix cell for each pack.
- [ ] **2.11 Sustainment lists and decision support matrix.** Test: unit test of matrix building.

## Phase 3: Briefs, COAs, echelons and broadcast

- [ ] **3.1 Brief builder.** Slide templates fed by Cards, live updates. Test: E2E.
- [ ] **3.2 Presenter mode and exports.** PPTX (PptxGenJS) and PDF. Test: files open in LibreOffice (CI).
- [ ] **3.3 Broadcast.** Presenter pointer and two-way drawing over awareness. Test: E2E latency < 300 ms on LAN.
- [ ] **3.4 COA workspace.** COAs, weighted criteria, decision matrix. Test: COA scoring unit tests.
- [ ] **3.5 Manual wargame table.** Outputs feed the chosen COA. Test: E2E.
- [ ] **3.6 Parent and child plans.** Inherited read-only Cards, upstream-changed banner, Questions up. Test: API + E2E.
- [ ] **3.7 FRAGO generator.** Deterministic diff against the last issued order. Test: diff unit tests.
- [ ] **3.8 Samples.** Export a brief, OPORD and FRAGO from the demo operation to `docs/samples/`.

## Phase 4: AI foundation and assist tools

- [ ] **4.1 Gateway skeleton.** Provider interface, Anthropic and OpenAI-compatible adapters, FakeProvider.
- [ ] **4.2 Policy and no-network test.** Off by default; test proves no outbound request while off.
- [ ] **4.3 Marking routing.** Test: a marked Card never reaches an unapproved model.
- [ ] **4.4 Audit and retention.** Test: run logged; transcripts deleted after retention.
- [ ] **4.5 Retrieval.** Hybrid search with permission and marking filters; local embeddings. Test: ranking fixtures.
- [ ] **4.6 Suggestions.** Changeset storage, accept, edit, reject per item. Test: accept goes through write policy.
- [ ] **4.7 Ask the plan.** Cited answers, what-changed digest, explain-this-plan. Evals first.
- [ ] **4.8 Draft and transform.** Evals first.
- [ ] **4.9 Import and change detection.** DOCX, PDF, text to suggested Cards; diff a revision; FRAGO draft. Evals first,
  including prompt-injection documents.
- [ ] **4.10 Plan health checks.** Deterministic rules in `packages/domain`, AI explanations. Rule unit tests.
- [ ] **4.11 Guidance tracing and impact alerts.** Evals and unit tests.
- [ ] **4.12 MCP server.** Same permissions and markings. Test: MCP client integration test.
- [ ] **4.13 `pnpm eval`.** Runs every case against the FakeProvider in CI.

## Phase 5: Agents

- [ ] **5.1 Agent runtime.** Step loop, budgets, stop, plan-then-act, reasoning summary. Test: tool registry has no
  issue, approve, publish or permission tools.
- [ ] **5.2 Planning agent: mission analysis.** Evals: cited Suggestion for every output.
- [ ] **5.3 Planning agent: COA development.** Evals.
- [ ] **5.4 Running estimates.** Per staff section, owner approves. Test: E2E.
- [ ] **5.5 Report ingestion and decision support.** Evals.
- [ ] **5.6 Wargame assistant.** Red cell, rule-based adjudication, branches as Suggestions. Evals and unit tests.
- [ ] **5.7 Logistics feasibility.** Pure time-distance and consumption math. Unit tests.
- [ ] **5.8 AAR and lessons.** Evals.
- [ ] **5.9 Brief agent.** Evals.
- [ ] **5.10 Out-of-scope refusals.** Evals for targeting, weapons effects, autonomous execution.

## Phase 6: Field use, hardening and release

- [ ] **6.1 Offline-first.** Service worker, y-indexeddb, sync status. Test: E2E offline edit merges after reconnect.
- [ ] **6.2 Offline map packs and `local-ai` profile.**
- [ ] **6.3 Security.** OWASP ASVS L2 checklist, CSP, rate limits, sanitizing, dependency audit.
- [ ] **6.4 Backup and restore scripts.** Test: restore into a clean database.
- [ ] **6.5 Public REST API, webhooks, iCal export.** OpenAPI description. Contract tests.
- [ ] **6.6 Performance.** 50 editors, 5,000 Cards, 1,000 map features, first load < 3 s at 1 Mbps. Load tests.
- [ ] **6.7 Docs.** User, admin (air-gapped), pack-authoring and AI guides; CONTRIBUTING, CODE_OF_CONDUCT, SECURITY;
  two sample operations.

## Risks and unknowns

| Risk | Why it matters | Mitigation |
| --- | --- | --- |
| Tactical graphics | Full MIL-STD-2525 control measures are hard; mil-sym-ts states no license. | milsymbol (MIT) for unit symbols, styled geometry for control measures; ADR before adopting mil-sym-ts. |
| Offline map data and licensing | Most tile servers forbid bulk download; air-gapped staffs need local tiles. | PMTiles packs built from openly licensed data; base map URL is configurable; document the usage policy. |
| Doctrine accuracy | Wrong steps, formats or factors mislead planners. | Packs cite publications; uncertain items are `TODO(SME)`; packs carry a review status shown in the UI. |
| AI errors | Plausible but wrong drafts. | Suggestions only, citations required, evals per feature, humans approve. |
| Prompt injection | Imported orders and reports can carry instructions. | Data blocks, allow-listed tools, gateway-side checks, injection evals. |
| Local-model quality | Air-gapped models are weaker. | Evals run per model; features can be disabled per model. |
| Plan document size | One Yjs document per plan must load quickly at 5,000 Cards. | Measure in phase 6; keep attachments and history outside the document. |
| Fine-grained write policy | Decoding updates is subtle (origins, deletions). | Property-style tests from real editor operations; deny when a change cannot be attributed. |

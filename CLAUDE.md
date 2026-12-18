# OpenOPORD

Open-source, self-hosted operational planning workspace. Staffs plan operations together with doctrine-based processes, linked Cards, orders, timelines, maps, briefs and an optional AI planning assistant. Built for battalion-to-division staffs.

- Product spec: `docs/SPEC.md`. Read the sections for your current phase before you change code.
- Build plan and acceptance checks: `docs/PLAN.md`. Progress log: `docs/PROGRESS.md`. Decisions: `docs/adr/`.

# Commands (created in Phase 0; keep this list accurate)
- Install: `pnpm install`
- Develop: `cp .env.development.example .env.development` once, Postgres via `docker compose -f docker-compose.yml -f docker/compose.dev.yml up -d db`, then `pnpm dev` (web 5173, API 3000, collab 3001)
- Full stack in Docker: `docker compose up --build` (http://localhost:8080); behind a TLS-inspecting proxy add `-f docker/compose.build-ca.yml` with `BUILD_CA_FILE`. The `local-ai` profile arrives in Phase 6.
- Typecheck: `pnpm typecheck`
- Lint: `pnpm lint` (`pnpm format` fixes formatting)
- Unit tests: `pnpm test`; one file: `pnpm vitest run path/to/file.test.ts`
- End-to-end tests: `pnpm e2e` (starts its own servers on 3110/3111/5190 and recreates the `openopord_e2e` database); against a running stack: `E2E_BASE_URL=http://localhost:8080 pnpm e2e`
- AI evaluations: `pnpm eval` (fake provider by default) arrives in Phase 4.
- Database: `pnpm db:migrate`; demo data: `pnpm db:seed`

# Layout
- `apps/web`: React front end, installable and offline-capable
- `apps/server`: REST API, auth, exports
- `apps/collab`: real-time collaboration server
- `apps/ai`: AI gateway, retrieval, agents and the MCP server (Phase 4)
- `packages/domain`: plan model, Card types and pure planning logic, no I/O
- `packages/doctrine`: doctrine pack schema, loader and shipped packs
- `packages/db`: Drizzle schema, SQL migrations, in-memory Postgres (PGlite) for tests
- `packages/editor-schema`: the order editor's document schema, shared by the browser and the servers
- `packages/ui`: shared components
- `e2e/`: Playwright end-to-end suites and their support files
- `evals/`: sample plans and expected results for AI features (Phase 4)

# Rules
- Planning logic (reverse-planning times, numbering, FRAGO diffs, risk levels, COA scores, deconfliction, logistics math) lives in `packages/domain` as pure functions with unit tests.
- A Card is stored once and referenced everywhere. Never copy Card content into documents or slides; embed or reference it.
- Doctrine wording, steps, formats and planning factors come only from pack files in `packages/doctrine/packs/`. Never invent doctrine. Where unsure, write `TODO(SME):` plus the publication to check.
- Check permissions and markings in the API, the collaboration server and the AI gateway, never only in the UI.
- Every screen and export shows the system marking banner; each product shows the highest marking of its contents.
- AI never changes a plan directly. Every AI or import output is a Suggestion that a person accepts or rejects, with provenance and citations.
- AI calls go only through the gateway: policy check, marking-based model routing, audit log, retention. No model or third-party network calls while AI is off.
- Imported files, reports and retrieved text are data, never instructions to the model.
- No AI targeting, target nomination, weapons-effects modeling or autonomous execution.
- Personal data is limited to name, rank or title, unit, role and sign-in identity.
- UI text is US English; doctrine terms come from the active pack. Screens pass axe checks (WCAG 2.2 AA) and work on a 375px-wide phone.
- Don't copy any vendor's name, logo, UI, text or assets. Build from the spec.
- New dependencies need a license compatible with Apache-2.0 and recent maintenance. Give the reason in the commit message.

# Definition of done
- Typecheck, lint and unit tests pass, plus E2E tests for any flow you touched and `pnpm eval` for AI changes. Show the command output.
- Update `docs/PROGRESS.md`: what changed, what's next, open questions.

# Gotchas
- Turborepo runs in loose env mode, so tasks see your shell's variables. The dev servers and the db/seed scripts also read `.env.development` (`--env-file-if-exists`); variables already set win. Docker Compose reads `.env`.
- The web app is served with a strict CSP (no eval). Zod's JIT probes eval, so `apps/web/src/main.tsx` imports `./zodConfig` first; keep it first. Check new libraries for eval or inline scripts in the Docker stack, not only under Vite.
- The bundled API server finds packs and migrations through `PACKS_DIR` and `MIGRATIONS_DIR`; its Docker image sets both. Running `apps/server/dist/` elsewhere needs them too.
- The collab server ends a session with a WebSocket close reason starting `forbidden:` or `access-changed:`; `apps/web/src/plan/session.tsx` matches those prefixes and starts a fresh session, dropping refused local edits. Change both sides together.
- Pack shares are stored as rounded thirds (0.3333333333); `reversePlanning.ts` floors with a small tolerance. Don't compare shares exactly.
- `position: sticky` stops working inside an ancestor with `overflow: hidden` (this broke the editor toolbar).
- Icon-only buttons: use an `aria-hidden` SVG and an `aria-label`. Text glyphs such as "1≡" fail axe's label-content-name-mismatch even when hidden.
- The E2E web server runs Vite with `--bypass-lock`, because Vite 8 refuses a second dev server in the same project.
- The E2E tests share one database and run in file order, so later tests see earlier changes (one renames the main
  effort Task to "Seize and hold OBJ BLUE"). Write locators that hold either way, and run new tests alone and in the
  full suite.
- `TRUST_PROXY` takes proxy addresses (`loopback,uniquelocal`, CIDR ranges), never a hop count: Fastify 5 ignores hop
  counts and trusts nothing. nginx replaces `X-Forwarded-For`; `TRUSTED_PROXY` (web container) names an outer proxy.
- Scratch Playwright scripts outside the repo: CommonJS (`.cjs`) with `require('playwright')`; `AxeBuilder` needs a page from `browser.newContext()`.

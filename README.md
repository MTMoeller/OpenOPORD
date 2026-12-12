# OpenOPORD

OpenOPORD is an open-source, self-hosted workspace where a staff plans an operation together: a doctrine-based
planning process, linked Cards, collaborative orders, version history and exports. It is built for battalion-to-division
staffs and runs on one server, online or on a closed network.

> **Status:** Phases 0 and 1 of [docs/PLAN.md](docs/PLAN.md) are built: sign-in, administration, plans, the process
> tracker, Cards, the order editor, issuing orders and version history. Maps, timelines, briefs and the optional AI
> assistant come in later phases. The project makes no accreditation claims; whoever runs an instance authorizes it.

## What you can do today

- **Run the planning process.** Pick a doctrine pack (the default is the Army MDMP). Steps come from the pack, with
  owners, status and due times worked back from the mission's key times (the 1/3–2/3 rule).
- **Keep facts as Cards.** Tasks, information requirements, hazards and other Card types are stored once and referenced
  wherever they appear. Edit a Card and every order that shows it updates.
- **Write orders together.** Several people edit an OPORD and its annexes at the same time and see each other's edits
  and cursors. Paragraphs are numbered automatically in the pack's format, each carries a portion marking, and Card
  embeds and filtered Card lists stay live.
- **Issue and export.** Issuing an order saves a numbered snapshot and produces PDF and Word files with banners and page
  numbers. History lets you browse, compare and restore snapshots.
- **Control access and markings.** Roles from org admin to observer and partner, inherited down the unit tree. Every
  screen and export shows the system marking banner; each product shows the highest marking of its contents. Partners
  see only Cards released to them.
- **Sign in your way.** Passwords (argon2id) and invite links, or your identity provider over OpenID Connect.

## Try it with Docker

You need Docker with Compose v2.

```sh
git clone https://github.com/MTMoeller/OpenOPORD.git
cd OpenOPORD
docker compose up --build
```

Open <http://localhost:8080> and sign in with one of the demo accounts. All of them use the password
`openopord-demo`. The demo organization and its operation are fictional.

| Account | Role | What to try |
| --- | --- | --- |
| `admin@example.org` | Org admin | Units, members, invites, markings and the activity log |
| `commander@example.org` | Commander | Issue the order; everything in the commander's units |
| `planner@example.org` | Planner | Edit the plan, the order and Cards; assign process steps |
| `s2@example.org`, `s4@example.org` | Section lead | Edit the annexes and Cards of your staff section |
| `contributor@example.org` | Contributor | Comment, edit assigned sections, update steps assigned to you |
| `observer@example.org` | Observer | Read only |
| `partner@example.org` | Partner | The partner view: only Cards released to the partner |

Open the plan **OPERATION GRANITE SHIELD**, then try the Orders tab in two browsers side by side.

To stop it, press Ctrl+C or run `docker compose down`. Data stays in the `db-data` volume until you run
`docker compose down --volumes`.

### Install it for real use

1. Copy `.env.example` to `.env` and set at least `PUBLIC_URL` (the address people will open), `POSTGRES_PASSWORD`, and
   `SEED_DEMO=false`. Set `SEED_DEMO=false` **before the first start**: the demo accounts share a known password.
2. Run `docker compose up --build -d`.
3. On the first start without the demo, the server log prints a one-time link to create the first admin account:
   `docker compose logs server`. It is valid for 7 days.
4. Put HTTPS in front of port 8080 (a reverse proxy or load balancer). Session cookies become secure when `PUBLIC_URL`
   starts with `https://`. Set `TRUSTED_PROXY` to that proxy's address or range, so the sign-in rate limit counts
   each person rather than the proxy; have the proxy send `X-Forwarded-For`.

Other settings, all optional, are described in [.env.example](.env.example): sign-in with OpenID Connect (`OIDC_*`),
session length and the sign-in rate limit.

- **Lost the admin account?** `docker compose exec server node dist/admin-invite.js` prints a new admin invite link.
- **Backups.** Everything (plans, Cards, snapshots and exports) lives in Postgres:
  `docker compose exec db pg_dump -U openopord openopord > openopord.sql`.
- **Behind a proxy that inspects TLS?** Builds download packages, so give the build your proxy's CA certificate. It is
  used only during the build and is not copied into the images:
  `BUILD_CA_FILE=/path/to/proxy-ca.pem docker compose -f docker-compose.yml -f docker/compose.build-ca.yml up --build`.

## Develop

You need Node.js 22.12 or later, pnpm 10 (`npm install -g pnpm@10.28.0`) and Docker, or your own Postgres 16 with the
pgvector extension.

```sh
pnpm install
cp .env.development.example .env.development
docker compose -f docker-compose.yml -f docker/compose.dev.yml up -d db   # Postgres on localhost:5432
pnpm exec playwright install chromium                                    # PDF export and end-to-end tests
pnpm dev
```

Open <http://localhost:5173>. The API server applies migrations and loads the demo on start (see
`.env.development`); the demo accounts above work here too. The web app reloads as you edit; the servers restart.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Web app (5173), API server (3000) and collaboration server (3001), with reload |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm lint` | Biome lint and format check (`pnpm format` fixes formatting) |
| `pnpm test` | Unit and integration tests (Vitest; Postgres runs in memory) |
| `pnpm vitest run path/to/file.test.ts` | One test file |
| `pnpm e2e` | End-to-end tests in Chromium; they start their own servers on other ports |
| `pnpm db:migrate`, `pnpm db:seed` | Apply migrations; load the demo into `DATABASE_URL` |

The end-to-end tests drop and recreate a database named `openopord_e2e`, so the Postgres user needs the CREATEDB
privilege (the Compose database's user has it). Point them elsewhere with `E2E_DATABASE_URL`. To run them against a
running Docker stack instead, start it with `LOGIN_RATE_LIMIT=1000` and run
`E2E_BASE_URL=http://localhost:8080 pnpm e2e`.

Turborepo sends anonymous telemetry unless you turn it off: `export TURBO_TELEMETRY_DISABLED=1` or
`pnpm exec turbo telemetry disable`.

### Repository layout

| Path | Contents |
| --- | --- |
| `apps/web` | React front end |
| `apps/server` | REST API, authentication, administration and exports |
| `apps/collab` | Real-time collaboration server |
| `packages/domain` | Plan model, Card types and pure planning logic, no I/O |
| `packages/doctrine` | Doctrine pack schema, loader and the shipped packs |
| `packages/db` | Database schema, migrations and test helpers |
| `packages/editor-schema` | The order editor's document schema, shared by browser and servers |
| `packages/ui` | Shared components |
| `e2e` | End-to-end tests |
| `docs` | Product spec, build plan, progress log and architecture decisions |

## Contributing

Welcome. Before you change code:

1. Read the parts of [docs/SPEC.md](docs/SPEC.md) your change touches, the matching task in
   [docs/PLAN.md](docs/PLAN.md), and the decisions in [docs/adr](docs/adr).
2. Keep to the rules in [CLAUDE.md](CLAUDE.md). They apply to people as well as AI assistants. In short:
   - Planning logic lives in `packages/domain` as pure functions with unit tests.
   - A Card is stored once and referenced; never copy Card content.
   - Doctrine wording comes only from pack files. When unsure, write `TODO(SME):` and the publication to check.
   - Check permissions and markings on the server, not only in the UI.
   - Screens pass axe (WCAG 2.2 AA) and work on a 375px-wide phone.
   - New dependencies need an Apache-2.0-compatible license and recent maintenance; give the reason in the commit.
3. Before you open a pull request, run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm e2e` for any flow you
   touched. CI runs the same, plus the end-to-end tests against the Docker images.

If you use Claude Code, the project settings add a Stop hook that keeps the session working while `pnpm typecheck`
fails.

## License

[Apache License 2.0](LICENSE).

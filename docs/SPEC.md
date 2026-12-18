# OpenOPORD: product spec

Settings: license Apache-2.0; primary users battalion-to-division staffs; default doctrine pack us-army-mdmp; system marking UNCLASSIFIED; hosting self-hosted with Docker Compose; AI provider off by default; the Anthropic API or a local model behind an OpenAI-compatible server when an admin enables it.

Version 0.2. An open-source operational planning platform inspired by commercial military planning tools: collaborative, data-linked planning with an AI planning assistant, rebuilt as free software that units and agencies host themselves.

## 1. Purpose

OpenOPORD lets a staff plan an operation together, from receipt of mission to orders, briefs, rehearsal, execution and review, using the planning process their doctrine prescribes. An optional AI assistant does routine staff work, drafts products, checks the plan and runs wargames, while people make every decision.

Design principles:
1. One source of truth. Every fact in a plan (a task, a unit, a time, a place, a hazard, an assumption) is a Card. A Card is stored once and appears everywhere it is used: the order, the timeline, the sync matrix, the map and the brief. Change it once and every product updates.
2. Doctrine is data. Planning steps, order formats, terms, checklists and planning factors come from doctrine packs, never from code.
3. Humans decide. AI proposes; people accept, edit or reject. Commanders approve COAs and issue orders.
4. Works where staffs work: on a LAN, on degraded networks, offline or air-gapped.

Success looks like: a brigade staff of 15 runs mission analysis through orders production for a 72-hour operation in one workspace, issues an OPORD with annexes and a decision brief, then publishes a FRAGO within 30 minutes of a change from higher.

## 2. Users and roles

| Role | Can do |
| --- | --- |
| Org admin | Manage the organization, unit tree, members, roles, markings, AI policy and integrations |
| Commander | Approve COAs, issue orders, set the plan's AI mode, see everything in their units |
| Planner | Create and edit plans for their unit, run AI tools, assign tasks |
| Section lead | Own a running estimate and the annexes and Cards assigned to their staff section |
| Contributor | Comment, edit assigned sections, complete assigned tasks |
| Observer | Read-only access to chosen plans |
| Partner | Read-only access to items marked releasable to their organization |

Units form a tree (for example division > brigade > battalion > company). Roles are granted on a unit and inherit downward. Every plan belongs to one unit.

## 3. Non-negotiables

1. Markings. An admin-configured system banner (UNCLASSIFIED) on every screen and export. Cards and paragraphs carry markings and releasability from a configurable list; each product shows the highest marking of its contents. The project makes no accreditation claims; deployers authorize their own instance.
2. Humans in control. AI and imports produce Suggestions only. No AI action can issue an order, approve a COA, publish a snapshot or change permissions.
3. No AI targeting, target nomination, weapons-effects modeling or autonomous execution.
4. Self-hosted with one command, no external services required, fully usable on a LAN without internet, installable air-gapped.
5. Works on phones, with keyboards and with screen readers (WCAG 2.2 AA), and prints cleanly.
6. Minimal personal data: name, rank or title, unit, role and sign-in identity.
7. Original work. No vendor's name, logo, UI, text or assets.

## 4. Domain model

- Organization, Unit (tree), Member (name, rank or title, unit, role).
- Plan: title; type (operation, exercise, contingency or support); owning unit; doctrine pack and version; status (draft, issued, executing, complete); key times (mission received, execution, end); area of operations; optional parent plan.
- Card: a typed record with id, type, fields, marking, links, comments and history. Types:
  - Task: who, what, when, where, why; specified, implied or essential.
  - Unit: element in the task organization, parent, command relationship, call sign.
  - TimeEvent: start, end, owner, phase. Feeds the timeline and sync matrix.
  - Phase: name, start and end conditions, purpose.
  - Location: point, line or area with a grid reference; kind such as objective, boundary, phase line, route, assembly area or checkpoint.
  - Fact, Assumption (with what would invalidate it), Constraint, Limitation.
  - Question: a request for information, who it is asked of, the answer, status.
  - CCIR: an information requirement linked to the decisions it supports.
  - DecisionPoint: trigger, decision, owner, linked CCIRs and branches.
  - Hazard: hazard, cause, probability, severity, initial risk, controls, residual risk, owner.
  - Resource: supply, equipment, transport or support item, with quantity, consumption rate and owner.
  - Comms: call sign, net or channel, signal, code word.
  - Guidance: a commander's guidance or intent statement, with source and date.
  - COA, EvaluationCriterion (name, weight), WargameTurn (action, reaction, counteraction, result).
  - Report: an ingested report with source, time and the Cards it affects.
  - Lesson: an observation from an AAR, with tags and the plan it came from.
  - Note, Attachment.
- Link: a typed relation between Cards, such as Task assigned-to Unit, Task at Location, Hazard affects Task, Report invalidates Assumption.
- Products are views over Cards: order documents and annexes, timeline, sync matrix, map, task-organization chart, risk register, running estimates, brief, COA matrix, decision support matrix, task board.
- Order documents are rich text whose sections embed single Cards or filtered Card lists. An embed renders live, and editing it edits the Card.
- Snapshot: an immutable copy of the plan. Issuing an order creates a numbered snapshot and its exports. Any snapshot can be viewed, compared or restored.
- Comment threads anchor to a Card or a text range, support @mentions and can be resolved.
- Activity log: who or what changed what and when, append-only, including AI runs.
- Suggestion: a proposed changeset (new or edited Cards, text, map geometry, timeline items) with provenance (person, AI run or import), citations and rationale. A person accepts, edits or rejects each item.

Starting architecture to confirm in ADR-0001: one Yjs document per plan holds its Cards and rich text, so live editing and offline merging share one mechanism. Postgres holds identity, permissions, snapshots, the activity log, a searchable projection of Cards and embeddings for retrieval.

## 5. Doctrine packs

A pack is a versioned folder of YAML files validated by a schema in `packages/doctrine`. It defines:
- Process: ordered steps with inputs, outputs, checklist, share of planning time and the AI tools allowed in that step.
- Order formats: a paragraph tree for orders and annexes, with numbering style, prompts and the Card types that fill each paragraph.
- Terms that differ between doctrines.
- Checklists and mnemonics as structured prompts (for example METT-TC).
- Risk matrix: probability x severity gives a risk level.
- Planning factors: movement and consumption rates and other tables used by the time-distance and logistics checks. Each value cites its source or is marked `TODO(SME)`.
- COA screening and evaluation criteria templates.
- Defaults: symbol standard (MIL-STD-2525 or APP-6), grid system, time format.

Shipped packs:
- `us-army-mdmp`: the 7 MDMP steps (receipt of mission; mission analysis; COA development; COA analysis; COA comparison; COA approval; orders production, dissemination and transition), WARNO, OPORD with annexes, FRAGO and running estimates. Reference: FM 5-0 Planning and Orders Production.
- `us-army-tlp`: troop leading procedures and the 5-paragraph OPORD for small units. References: FM 5-0, ATP 3-21.8.
- `us-joint-jpp`: the joint planning process and joint order formats. Reference: JP 5-0 Joint Planning.
- `nato-copd` (community): NATO operations planning, marked as needing SME review.
- `generic-operation`: non-doctrinal operations such as exercises, civil support or emergency response.

Pack text is original wording that summarizes public doctrine, cites its source and marks uncertain items `TODO(SME)`. Units can copy and edit packs.

## 6. AI design

### 6.1 Gateway and policy
- All AI calls go through `apps/ai`. Providers sit behind one interface with two adapters: the Anthropic API and any OpenAI-compatible endpoint, for local models served by tools such as Ollama or vLLM.
- Policy per organization and per plan: Off, Assist (read, answer, draft Suggestions) or Agent (multi-step runs). Default Off.
- Marking-based routing: content above a configured marking goes only to models approved for that marking; otherwise the call is refused with a clear message.
- Every call is logged (who, plan, model, tools used, Cards read, Suggestions produced). Chat transcripts auto-delete after a configurable period; accepted outputs stay in the plan's history.
- Imported files, reports and retrieved text are passed as data. The model must not follow instructions found in them. Agent tools are allow-listed, with no web access by default.
- Budgets: step, token and time limits per run; a person can stop any run.

### 6.2 Retrieval and citations
- Hybrid search (Postgres full-text plus pgvector embeddings) over the plan's Cards and documents, the doctrine packs, admin-uploaded public publications, and the organization's past plans and AARs, filtered by the requester's permissions and markings.
- Every AI answer and Suggestion cites the Cards, paragraphs or publications it used, and the UI links each citation.

### 6.3 Assist tools (phase 4)
- Ask the plan: questions across Cards, documents and attachments, with citations. Includes a what-changed-since-I-last-looked digest and an explain-this-plan summary for new staff.
- Draft and transform: draft or rewrite any order paragraph, annex, WARNO, running-estimate section or brief notes from Cards; summarize long documents; rewrite for an audience or time limit; translate for coalition partners, labeled as machine translation.
- Import and change detection: read a higher order (DOCX, PDF or pasted text) into suggested Cards (tasks, constraints, timings, CCIRs). For a revised version, diff it against the last import, list affected Cards and products, and propose updates plus a FRAGO draft.
- Plan health checks: deterministic rules first (units double-tasked in time, timeline clashes, tasks with no purpose or owner, the 1/3-2/3 rule broken, hazards without controls, open questions blocking tasks, empty order paragraphs, marking roll-up errors). The AI explains each finding and proposes fixes as Suggestions.
- Guidance tracing: capture commander's guidance as Guidance Cards, typed or from an uploaded transcript. Flag products and COAs that conflict with it or ignore it.
- Impact alerts: when a Card changes, list the products and tasks that depend on it and notify their owners.
- MCP server: expose search, read and propose-Suggestion tools over the Model Context Protocol, with the same permissions and markings, so external AI clients can work with plans.

### 6.4 Agents (phase 5)
- Planning agent: works through one pack step at a time. In mission analysis it proposes facts, assumptions, specified, implied and essential tasks, constraints, risks, questions, draft CCIRs, a problem statement and a draft mission statement. In COA development it proposes two or three distinct, feasible COAs (concept, task organization, phases, timeline, sketch notes) and pre-fills the comparison matrix with rationale. It shows its plan before it starts and a summary of its reasoning at the end. Every change is a Suggestion.
- Agent tools are typed and narrow: search and read Cards, read documents, propose Card changes, draft a section, propose timeline items, propose map geometry. No tool can issue, approve, publish or change permissions.
- Running estimates: one per staff section defined in the pack, kept current from Cards and ingested reports. The section lead approves each update.
- Report ingestion and decision support: paste or upload reports; the agent extracts updates, matches them to Cards, and flags invalidated assumptions, answered CCIRs and approaching decision points to their owners, with a proposed FRAGO when the plan needs to change.
- Wargame assistant: a structured action-reaction-counteraction wargame by phase or critical event. An AI red cell plays the opposing side from the plan's enemy or threat Cards. Adjudication uses transparent, editable rules from the pack (time-distance, movement and consumption factors) plus a narrative labeled as AI judgment. Several people can join one session, and the red cell sees only what the scenario allows. Outputs (decision points, branches and sequels, risks, sync matrix changes) arrive as Suggestions.
- Logistics feasibility: compute time-distance along routes and consumption from planning factors, compare with Resource Cards, and flag and explain shortfalls.
- AAR and lessons: draft an AAR from planned versus actual timelines, logged events and reports. Store sustain and improve points as Lesson Cards, and surface relevant lessons when similar tasks appear in a new plan.
- Brief agent: build a brief for a named audience and time limit, with presenter notes and likely questions.

### 6.5 Evaluation
- `evals/` holds sample plans with expected outputs for each AI feature: required citations, rule findings, extracted tasks, refusals of out-of-scope requests (targeting, weapons effects), and prompt-injection cases hidden in imported documents.
- `pnpm eval` runs them against a fake provider in CI, and against a real model when a developer configures one. Results are tracked per release.

## 7. Features and acceptance checks by phase

### Phase 0: Foundations
- pnpm monorepo, CI (typecheck, lint, unit, E2E), Docker Compose (web, server, collab, Postgres with pgvector, optional object storage), seed data with a demo organization and a demo operation.
- Auth: email and password (argon2) and OIDC, so smart-card sign-in (CAC or PIV) works through the organization's identity provider; invite links; admin password reset that works without email.
- Organization, unit tree, members and roles, enforced in the API and on every collaboration connection.
- System marking banner, marking and releasability lists, activity log.

Done when: `docker compose up --build` works on a clean clone; the demo admin can sign in; every role has passing permission tests; the banner shows on every page and export.

### Phase 1: Plans and orders (first usable release)
- Plans list per unit; create a plan from a doctrine pack.
- Process tracker: pack steps with owner, due time and status.
- Reverse-planning timeline from the mission-received and execution times using the 1/3-2/3 rule (configurable).
- Core Cards (Task, Unit, TimeEvent, Phase, Location as a typed grid reference, Fact, Assumption, Constraint, Question, CCIR, DecisionPoint, Guidance, Note) with markings. A Card panel shows everywhere the Card is used.
- Orders editor: collaborative rich text with presence and comments; pack templates for orders and annexes; Card embeds and filtered lists; automatic paragraph numbering; portion markings and roll-up.
- Issue order: a numbered snapshot plus PDF and DOCX exports with banners and page numbers.
- Version history: browse, compare and restore snapshots.

Done when: two browsers editing one order see each other's changes within 1 second on a LAN; editing a Task Card updates every paragraph that embeds it; reverse-planning unit tests pass (mission received 0800 and execution 1600 give the staff's own planning complete at 1040); an export's banner equals the highest marking it contains.

### Phase 2: Visual views
- Timeline and sync matrix (rows are units or warfighting functions, columns are times or phases). Dragging an item changes its Card.
- Task-organization and command-relationship charts built from Unit Cards.
- Map: MapLibre with a configurable base map (respect the provider's usage policy) and offline PMTiles packs; MGRS and lat/long input and display; points, lines and areas as Location Cards; unit symbols with milsymbol; control measures as styled geometry; reusable overlays. Evaluate mil-sym-ts for full tactical graphics and record the result in an ADR.
- Whiteboard (Excalidraw) for sketches, embeddable in orders and briefs.
- Risk register and sustainment lists (Hazard and Resource Cards), plus a decision support matrix built from DecisionPoint and CCIR Cards.

Done when: moving an item on the sync matrix updates the order and the timeline; a Location drawn on the map shows its grid reference in the order; every cell of each pack's risk matrix has a unit test; grid conversions match published test points.

### Phase 3: Briefs, COAs, echelons and broadcast
- Brief builder: slide templates fed by Cards; slides update live; presenter mode; PPTX and PDF export.
- Broadcast: a presenter drives a shared live map or brief for everyone in the session, with a pointer and two-way drawing.
- COA workspace: COAs with concept, sketch, tasks and timeline; weighted criteria from the pack; decision matrix; a manual wargame table whose outputs feed the chosen COA.
- Parent and child plans: a Task assigned to a unit can spawn that unit's plan, which inherits mission, timings and constraints as linked read-only Cards. A parent change shows an upstream-changed banner in the child, and children can send Questions up.
- FRAGO generator (deterministic): diff the current plan against the last issued order and draft a FRAGO containing only the changes.

Done when: viewers in a broadcast see the presenter's pointer within 300 ms on a LAN; a parent change flags its child; the FRAGO diff has unit tests and lists only changed items; exported PPTX files open in PowerPoint and LibreOffice.

### Phase 4: AI foundation and assist tools
- Everything in sections 6.1, 6.2, 6.3 and 6.5.

Done when: with AI off, a test proves no request leaves the server; a marked Card never reaches an unapproved model (test); every Suggestion carries citations that resolve; the eval suite passes with the fake provider; prompt-injection cases in imported files are ignored.

### Phase 5: Agents
- Everything in section 6.4.

Done when: tests prove agent tools cannot issue orders, approve COAs, publish snapshots or change permissions; a planning-agent run on the demo operation produces cited Suggestions for every mission-analysis output; the wargame assistant records decision points and branches as Suggestions; evals show requests for targeting or weapons effects are refused.

### Phase 6: Field use, hardening and release
- Offline-first: service worker for the app shell, IndexedDB persistence of plan documents, automatic sync on reconnect, visible sync status, per-plan offline map download, and a `local-ai` Compose profile for air-gapped use.
- Security review against OWASP ASVS level 2, dependency audit, content security policy, rate limiting, rich-text sanitizing, backup and restore scripts.
- Public REST API with an OpenAPI description, webhooks, calendar (iCal) export of timelines.
- Performance targets: 50 concurrent editors per plan, 5,000 Cards per plan, 1,000 map features, first load under 3 seconds on a mid-range laptop over a 1 Mbps link.
- Docs: user guide, admin install guide (including air-gapped), pack-authoring guide, AI guide, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY and two sample operations.

Done when: an order edited offline merges correctly after reconnect in a two-browser E2E test; the security checklist has no open high findings; load tests meet the targets; a new admin installs from the guide alone.

## 8. Default stack (change it through an ADR)
- TypeScript throughout; pnpm workspaces and Turborepo.
- Web: React, Vite, TanStack Router and Query, Tailwind with shadcn/ui (Radix) components, vite-plugin-pwa.
- Collaboration: Yjs, Hocuspocus with auth hooks and Postgres persistence, y-indexeddb in the browser.
- Editor: Tiptap (ProseMirror) with its collaboration extension and a custom Card-embed node.
- Server: Node with Fastify, zod schemas shared with the client, Drizzle ORM, PostgreSQL with pgvector, S3-compatible storage or local disk for attachments.
- AI: the Anthropic TypeScript SDK and an OpenAI-compatible client behind one provider interface; the official MCP TypeScript SDK for the MCP server; a local embedding model so retrieval works offline.
- Auth: a maintained, self-hostable TypeScript auth library with OIDC; confirm its status before choosing.
- Maps: MapLibre GL JS, PMTiles, milsymbol, mgrs and proj4, terra-draw; mil-sym-ts under evaluation.
- Whiteboard: Excalidraw. Exports: docx, headless Chromium (Playwright) for PDF, PptxGenJS.
- Tests: Vitest, Testing Library, Playwright (including multi-user tests), axe.
- Before adding any library, confirm its license and recent maintenance.

## 9. Glossary
- MDMP: military decision-making process. TLP: troop leading procedures. JPP: joint planning process.
- WARNO, OPORD, FRAGO: warning order, operation order, fragmentary order (a change to an issued order).
- COA: course of action. Wargame: stepping a COA through action, reaction and counteraction.
- CCIR: commander's critical information requirement. RFI: request for information.
- Running estimate: a staff section's continuously updated assessment of the situation.
- Sync matrix: a grid of who does what at each time or phase.
- 1/3-2/3 rule: a headquarters uses at most a third of the available time to plan and leaves two thirds to subordinates.
- AAR: after-action review. MCP: Model Context Protocol.

## 10. Out of scope
Accreditation for classified networks (deployers handle it); vendor-specific connectors to fielded command or intelligence systems (the API and MCP server let deployers build them); AI targeting, target nomination, weapons-effects or fires simulation; autonomous execution or control of real systems; large-scale 3D constructive simulation; chat or direct messages.

## 11. Kickoff decisions

Taken at kickoff from the defaults in the planning doc. Change any of them by editing this section and the matching ADR.

| Question | Decision |
| --- | --- |
| Which echelons and staff sections come first? | Battalion and brigade staffs. Staff sections come from the doctrine pack (`us-army-mdmp`: S1, S2, S3, S4, S6, fires, protection, engineer); division G-staff names are the same list with a G prefix. |
| Which identity provider and sign-in methods must work? | Built-in email and password for small or disconnected deployments, plus any standards-compliant OIDC provider (for example Keycloak or Microsoft Entra ID). Smart-card sign-in (CAC or PIV) works through that provider. |
| One server per unit, or a shared server per command? | One deployment per command, holding one organization with the command's unit tree. The data model supports several organizations per deployment; the UI shows one. |
| Which AI providers and local models are approved, and for which markings? | AI is off. Phase 4 adds the Anthropic API for UNCLASSIFIED content and local models through an OpenAI-compatible server; an admin approves each model per marking. |
| Who reviews doctrine packs and planning factors before units rely on them? | Each pack records a review status, reviewers and date. Packs not yet reviewed show an "unreviewed doctrine" notice wherever they are used. Shipped packs start unreviewed. |

Further decisions from the kickoff: org admins get no plan content unless they also hold a unit role; partners read a
server-filtered, releasable-only view and never join live editing; exports are stored in Postgres; see ADR-0001.

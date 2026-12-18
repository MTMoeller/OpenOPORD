# ADR-0002: Data model

Status: accepted (kickoff, 2026-12-11)

## Relational entities (Postgres, `packages/db/src/schema.ts`)

```mermaid
erDiagram
  ORGANIZATION ||--o{ UNIT : has
  UNIT ||--o{ UNIT : parent_of
  ORGANIZATION ||--o{ USER : has
  USER ||--o{ GRANT : holds
  UNIT ||--o{ GRANT : "scoped to (inherits down)"
  PLAN ||--o{ GRANT : "scoped to (observer, partner)"
  USER ||--o{ IDENTITY : "signs in with"
  USER ||--o{ SESSION : has
  ORGANIZATION ||--o{ INVITE : issues
  UNIT ||--o{ PLAN : owns
  PLAN ||--o| PLAN : "child of"
  PLAN ||--|| PLAN_STATE : "Yjs state"
  PLAN ||--o{ CARD_PROJECTION : "projects"
  PLAN ||--o{ SNAPSHOT : has
  SNAPSHOT ||--o{ EXPORT_FILE : produces
  ORGANIZATION ||--o{ ACTIVITY : logs
  ORGANIZATION {
    uuid id
    text name
    jsonb settings "markings, releasability, system marking, banner, AI policy"
  }
  UNIT {
    uuid id
    uuid parent_id
    text name
    text echelon
  }
  USER {
    uuid id
    text email
    text name
    text rank_or_title
    text password_hash
    bool disabled
  }
  GRANT {
    uuid id
    text role
    uuid unit_id "or plan_id"
    text staff_section
    text releasability_group "partners"
  }
  PLAN {
    uuid id
    text title
    text type
    text pack_id
    text pack_version
    text status
    timestamptz mission_received_at
    timestamptz execution_at
    timestamptz end_at
    text time_zone
    numeric staff_planning_fraction
  }
  SNAPSHOT {
    uuid id
    int number
    text kind "issue, manual, pre-restore"
    text order_number
    bytea state
    jsonb content
    text overall_marking
  }
  ACTIVITY {
    bigint id
    text actor_kind "user, system, ai, import"
    text action
    jsonb details
  }
```

Personal data is limited to name, rank or title, the units and roles in grants, and the sign-in identity (email, OIDC
issuer and subject). Sessions store only a hash of the token.

## Roles and grants

A grant gives a user one role on a unit (inherited by all subordinate units) or on one plan (observers and partners).
Effective role on a plan = the strongest of the user's grants on the plan's unit, its ancestors, and the plan itself:
commander > planner > section lead > contributor > observer > partner. `org_admin` is an organization role and does
not grant plan access. A section lead's or contributor's grant names their staff section (from the pack's section
list). A partner's grant names their releasability group.

## The plan document (Yjs, `packages/domain/src/planDoc.ts`)

| Root | Type | Contents |
| --- | --- | --- |
| `meta` | Map | `schemaVersion` |
| `cards` | Map&lt;cardId, Map&gt; | `id, type, title, marking, releasability[], ownerSection, assignee, createdBy, createdAt, updatedBy, updatedAt`, and `fields` (a nested Map, one key per field) |
| `links` | Map&lt;linkId, JSON&gt; | `{ id, type, from, to }`, a typed relation between two Cards |
| `documents` | Map&lt;docId, Map&gt; | `id, kind (warno, opord, annex, frago, other), title, templateId, annexLetter, parentDocId, ownerSection, assignees[], createdAt` |
| `doc:<docId>` | XmlFragment | The document's rich text, in the `packages/editor-schema` schema |
| `process` | Map&lt;stepId, Map&gt; | `owner, status (not-started, in-progress, done), due override` |
| `threads` | Map&lt;threadId, Map&gt; | `anchor ({card} or {document, range}), resolved, createdBy, createdAt, messages[] (author, body, mentions[], createdAt)` |

### Card types and fields

Every Card has a title, a marking, releasability, an owner section and an optional assignee. Type-specific fields
(`packages/domain/src/cards.ts`, one schema per type):

| Type | Fields |
| --- | --- |
| Task | who (Unit Card), what, when, where (Location Card), why, kind (specified, implied, essential), status |
| Unit | echelon, parent (Unit Card), command relationship, call sign |
| TimeEvent | start, end, owner (Unit Card), phase (Phase Card) |
| Phase | start condition, end condition, purpose |
| Location | kind (objective, boundary, phase line, route, assembly area, checkpoint, other), geometry (point, line, area), grid reference(s) in MGRS |
| Fact, Constraint, Limitation | statement, source |
| Assumption | statement, what would invalidate it, status |
| Question | question, asked of, answer, status |
| CCIR | requirement, category (PIR, FFIR), decisions supported (DecisionPoint Cards) |
| DecisionPoint | trigger, decision, owner, linked CCIRs, branches |
| Hazard | hazard, cause, probability, severity, initial risk, controls, residual risk, owner |
| Resource | category, quantity, unit of issue, consumption rate, owner |
| Comms | call sign, net, signal, code word |
| Guidance | statement, source, date |
| COA, EvaluationCriterion, WargameTurn | phase 3 fields: concept; name and weight; action, reaction, counteraction, result |
| Report, Lesson | phase 5 fields: source, time, affected Cards; observation, tags, plan |
| Note, Attachment | body; file reference |

Link types: `assigned-to` (Task → Unit), `at` (Task → Location), `during` (Task → Phase), `affects` (Hazard → Task),
`supports` (CCIR → DecisionPoint), `invalidates` (Report → Assumption), `relates-to` (any).

## Suggestions (phase 4)

A Suggestion is a proposed changeset kept in the plan document under `suggestions` until a person decides:

```json
{
  "id": "sug_…",
  "provenance": { "kind": "ai | import | person", "runId": "…", "by": "userId" },
  "rationale": "text",
  "citations": [{ "kind": "card | document | publication", "ref": "…", "quote": "…" }],
  "items": [
    { "op": "create-card", "card": { "type": "Task", "title": "…", "fields": {} } },
    { "op": "update-card", "cardId": "…", "fields": { "status": "done" } },
    { "op": "replace-section", "documentId": "…", "sectionKey": "…", "content": { "type": "doc" } }
  ]
}
```

Each item is accepted, edited or rejected on its own. Accepting applies it through the collab server as the accepting
person, so it passes their write policy and lands in the activity log with the Suggestion's provenance.

## Snapshots and versioning

- A snapshot is immutable (a trigger rejects UPDATE and DELETE). It stores the binary Yjs state, a JSON rendering of
  Cards and documents (for comparison and partner views) and the rolled-up marking.
- `number` increases per plan. Issued orders also get an order number per unit and year, for example `OPORD 26-03`.
- Compare = Card-level diff (added, removed, changed fields) plus a paragraph-level diff of each document.
- Restore = take a `pre-restore` snapshot of the current state, then replace live Cards, links, documents and process
  state with the snapshot's, through the collab server, so connected users see the restore immediately.
- Yjs garbage collection stays on; fine-grained history between snapshots is the activity log, not Yjs history.

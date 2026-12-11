/**
 * Demo data: a fictional organization, unit tree, one account per role and an MDMP operation with Cards, an OPORD
 * and annexes. All names, units and places are invented for training and testing.
 */
import {
  type Db,
  grants,
  organizations,
  plans,
  recordActivity,
  savePlanDoc,
  snapshots,
  units,
  users,
} from '@openopord/db';
import type { DoctrinePack } from '@openopord/doctrine';
import type { PackRegistry } from '@openopord/doctrine/loader';
import {
  type Actor,
  addThreadMessage,
  type CardInput,
  createCard,
  createThread,
  DEFAULT_MARKING_SETTINGS,
  fragmentName,
  highestMarking,
  type PmNode,
  planMarkingIds,
  type Role,
  setStep,
  toMgrs,
} from '@openopord/domain';
import { createDocumentFromFormat, jsonToFragment, readPlanContentJson, templateToDoc } from '@openopord/editor-schema';
import * as Y from 'yjs';
import { hashPassword } from '../auth/crypto';
import { initialPlanDoc } from '../planInit';

export const DEMO_PACK = { id: 'us-army-mdmp', version: '2026.1' };
export const DEMO_PLAN_TITLE = 'OPERATION GRANITE SHIELD';

export interface DemoAccount {
  key: string;
  email: string;
  name: string;
  rankOrTitle: string;
  role: Role;
  staffSection?: string;
  /** Unit key the role is granted on (or the plan for partners). */
  on: 'division' | 'brigade' | 'plan' | 'org';
  releasabilityGroup?: string;
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    key: 'admin',
    email: 'admin@example.org',
    name: 'Morgan Ellis',
    rankOrTitle: 'Systems administrator',
    role: 'org_admin',
    on: 'org',
  },
  {
    key: 'commander',
    email: 'commander@example.org',
    name: 'Avery Stone',
    rankOrTitle: 'COL',
    role: 'commander',
    on: 'brigade',
  },
  {
    key: 'planner',
    email: 'planner@example.org',
    name: 'Casey Morgan',
    rankOrTitle: 'MAJ',
    role: 'planner',
    staffSection: 'S3',
    on: 'brigade',
  },
  {
    key: 's2',
    email: 's2@example.org',
    name: 'Riley Chen',
    rankOrTitle: 'CPT',
    role: 'section_lead',
    staffSection: 'S2',
    on: 'brigade',
  },
  {
    key: 's4',
    email: 's4@example.org',
    name: 'Sam Okafor',
    rankOrTitle: 'CPT',
    role: 'section_lead',
    staffSection: 'S4',
    on: 'brigade',
  },
  {
    key: 'contributor',
    email: 'contributor@example.org',
    name: 'Jamie Patel',
    rankOrTitle: 'SFC',
    role: 'contributor',
    staffSection: 'S3',
    on: 'brigade',
  },
  {
    key: 'observer',
    email: 'observer@example.org',
    name: 'Taylor Brooks',
    rankOrTitle: 'LTC',
    role: 'observer',
    on: 'division',
  },
  {
    key: 'partner',
    email: 'partner@example.org',
    name: 'Robin Laurent',
    rankOrTitle: 'Liaison officer',
    role: 'partner',
    on: 'plan',
    releasabilityGroup: 'COALITION',
  },
];

export interface SeedResult {
  orgId: string;
  planId: string;
  unitIds: Record<string, string>;
  userIds: Record<string, string>;
}

const H = 3600_000;

/** Seeds the demo into an empty database. Returns null (and changes nothing) if any organization exists. */
export async function seedDemo(
  db: Db,
  packs: PackRegistry,
  options: { password: string; now?: Date },
): Promise<SeedResult | null> {
  const [existing] = await db.select({ id: organizations.id }).from(organizations).limit(1);
  if (existing) return null;
  const pack = packs.get(DEMO_PACK.id, DEMO_PACK.version);
  if (!pack) throw new Error(`The demo needs the ${DEMO_PACK.id} ${DEMO_PACK.version} pack.`);
  const now = options.now ?? new Date();
  const passwordHash = await hashPassword(options.password);

  return db.transaction(async (tx) => {
    const [org] = await tx
      .insert(organizations)
      .values({ name: 'Demo Command', settings: { markings: DEFAULT_MARKING_SETTINGS, aiPolicy: 'off' } })
      .returning();
    if (!org) throw new Error('org insert failed');

    const unit = async (name: string, shortName: string, echelon: string, parentId: string | null) => {
      const [row] = await tx.insert(units).values({ orgId: org.id, name, shortName, echelon, parentId }).returning();
      if (!row) throw new Error('unit insert failed');
      return row.id;
    };
    const division = await unit('11th Notional Division', '11 ND', 'Division', null);
    const brigade = await unit('2nd Brigade Combat Team, 11th Notional Division', '2 BCT', 'Brigade', division);
    const bn1 = await unit('1st Battalion, 23rd Notional Infantry', '1-23 NI', 'Battalion', brigade);
    const bn2 = await unit('2nd Battalion, 23rd Notional Infantry', '2-23 NI', 'Battalion', brigade);
    const bsb = await unit('211th Notional Brigade Support Battalion', '211 BSB', 'Battalion', brigade);
    const unitIds = { division, brigade, bn1, bn2, bsb };

    const userIds: Record<string, string> = {};
    for (const a of DEMO_ACCOUNTS) {
      const [row] = await tx
        .insert(users)
        .values({ orgId: org.id, email: a.email, name: a.name, rankOrTitle: a.rankOrTitle, passwordHash })
        .returning();
      if (!row) throw new Error('user insert failed');
      userIds[a.key] = row.id;
    }
    const uid = (key: string) => userIds[key] as string;

    const executionAt = new Date(Math.floor(now.getTime() / H) * H + 40 * H);
    const missionReceivedAt = new Date(executionAt.getTime() - 46 * H);
    const [plan] = await tx
      .insert(plans)
      .values({
        orgId: org.id,
        unitId: brigade,
        title: DEMO_PLAN_TITLE,
        type: 'operation',
        status: 'draft',
        packId: pack.manifest.id,
        packVersion: pack.manifest.version,
        missionReceivedAt,
        executionAt,
        endAt: new Date(executionAt.getTime() + 24 * H),
        timeZone: 'UTC',
        staffFraction: pack.manifest.planningTime.staffFraction,
        areaOfOperations: 'Saltwash River valley, from Assembly Area FALCON east to the Ironridge Pass approaches.',
        createdBy: uid('planner'),
      })
      .returning();
    if (!plan) throw new Error('plan insert failed');

    for (const a of DEMO_ACCOUNTS) {
      await tx.insert(grants).values({
        orgId: org.id,
        userId: uid(a.key),
        role: a.role,
        unitId: a.on === 'brigade' ? brigade : a.on === 'division' ? division : null,
        planId: a.on === 'plan' ? plan.id : null,
        staffSection: a.staffSection ?? null,
        releasabilityGroup: a.releasabilityGroup ?? null,
      });
    }

    const doc = demoPlanDoc(pack, { now, missionReceivedAt, executionAt, userIds });
    await savePlanDoc(tx, plan.id, doc);

    const content = readPlanContentJson(doc);
    await tx.insert(snapshots).values({
      planId: plan.id,
      number: 1,
      kind: 'manual',
      label: 'Mission analysis brief',
      state: Y.encodeStateAsUpdate(doc),
      content,
      overallMarking: highestMarking(DEFAULT_MARKING_SETTINGS, planMarkingIds(content)).id,
      createdBy: uid('planner'),
    });
    await recordActivity(tx, {
      orgId: org.id,
      planId: plan.id,
      actorUserId: uid('planner'),
      action: 'plan.created',
      targetType: 'plan',
      targetId: plan.id,
      summary: `Created plan ${plan.title} (${pack.manifest.name})`,
    });
    await recordActivity(tx, {
      orgId: org.id,
      actorKind: 'system',
      action: 'org.seeded',
      summary: 'Loaded the demo organization',
    });
    return { orgId: org.id, planId: plan.id, unitIds, userIds };
  });
}

interface DemoTimes {
  now: Date;
  missionReceivedAt: Date;
  executionAt: Date;
  userIds: Record<string, string>;
}

const p = (text: string): PmNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const embed = (cardId: string): PmNode => ({ type: 'cardEmbed', attrs: { cardId } });

/** Replaces the empty paragraph under a section heading with the given nodes. */
function fill(body: PmNode, key: string, nodes: PmNode[]): void {
  const content = body.content ?? [];
  const i = content.findIndex((n) => n.type === 'orderHeading' && n.attrs?.sectionKey === key);
  if (i < 0) throw new Error(`Section ${key} not found in the template.`);
  const next = content[i + 1];
  if (next?.type === 'paragraph' && !(next.content?.length ?? 0)) content.splice(i + 1, 1, ...nodes);
  else content.splice(i + 1, 0, ...nodes);
}

/** Sets the portion marking of every heading (and CUI for the listed sections). */
function markHeadings(body: PmNode, cuiKeys: string[]): void {
  for (const n of body.content ?? []) {
    if (n.type === 'orderHeading') {
      n.attrs = { ...n.attrs, marking: cuiKeys.includes(String(n.attrs?.sectionKey)) ? 'CUI' : 'U' };
    }
  }
}

export function demoPlanDoc(pack: DoctrinePack, t: DemoTimes): Y.Doc {
  const uid = (key: string) => t.userIds[key] as string;
  const planner: Actor = { userId: uid('planner'), now: t.now };
  const at = (hoursFromExecution: number) => new Date(t.executionAt.getTime() + hoursFromExecution * H).toISOString();
  const grid = (lon: number, lat: number) => toMgrs(lon, lat, 5);
  const coalition = ['COALITION'];

  const doc = initialPlanDoc(pack, planner, { withMainOrder: false });

  const card = (input: CardInput, actor: Actor = planner) => createCard(doc, { marking: 'U', ...input }, actor);

  doc.transact(() => {
    // Task organization
    const bct = card({
      type: 'Unit',
      title: '2 BCT, 11 ND',
      releasability: coalition,
      ownerSection: 'S3',
      fields: { echelon: 'Brigade', callSign: 'GRANITE' },
    });
    const tf1 = card({
      type: 'Unit',
      title: '1-23 NI',
      releasability: coalition,
      ownerSection: 'S3',
      fields: { echelon: 'Battalion', parent: bct, commandRelationship: 'Organic', callSign: 'IRON' },
    });
    const tf2 = card({
      type: 'Unit',
      title: '2-23 NI',
      releasability: coalition,
      ownerSection: 'S3',
      fields: { echelon: 'Battalion', parent: bct, commandRelationship: 'Organic', callSign: 'STEEL' },
    });
    const bsb = card({
      type: 'Unit',
      title: '211 BSB',
      releasability: coalition,
      ownerSection: 'S4',
      fields: { echelon: 'Battalion', parent: bct, commandRelationship: 'Organic', callSign: 'ANVIL' },
    });
    const eng = card({
      type: 'Unit',
      title: 'A Co, 61st Notional Engineer Battalion',
      ownerSection: 'S3',
      fields: { echelon: 'Company', parent: bct, commandRelationship: 'Attached', callSign: 'SAPPER' },
    });

    // Places
    const obj = card({
      type: 'Location',
      title: 'OBJ BLUE',
      releasability: coalition,
      ownerSection: 'S3',
      fields: {
        kind: 'objective',
        grid: grid(-116.412, 35.318),
        description: 'High ground overlooking the Saltwash crossing.',
      },
    });
    const pl = card({
      type: 'Location',
      title: 'PL COPPER',
      releasability: coalition,
      ownerSection: 'S3',
      fields: { kind: 'phase-line', points: [grid(-116.47, 35.36), grid(-116.43, 35.35), grid(-116.39, 35.36)] },
    });
    const cp7 = card({
      type: 'Location',
      title: 'CP 7 (Saltwash bridge)',
      ownerSection: 'S3',
      fields: { kind: 'checkpoint', grid: grid(-116.405, 35.309) },
    });
    const aa = card({
      type: 'Location',
      title: 'AA FALCON',
      releasability: coalition,
      ownerSection: 'S4',
      fields: { kind: 'assembly-area', grid: grid(-116.52, 35.29) },
    });

    // Phases and time
    const ph1 = card({
      type: 'Phase',
      title: 'Phase I – Move to the line of departure',
      releasability: coalition,
      ownerSection: 'S3',
      fields: {
        startCondition: 'Brigade complete in AA FALCON.',
        endCondition: 'Lead battalions cross the line of departure.',
      },
    });
    const ph2 = card({
      type: 'Phase',
      title: 'Phase II – Seize OBJ BLUE',
      releasability: coalition,
      ownerSection: 'S3',
      fields: { startCondition: 'H-hour.', endCondition: 'OBJ BLUE secured; the northern flank blocked at PL COPPER.' },
    });
    const ph3 = card({
      type: 'Phase',
      title: 'Phase III – Secure the crossing',
      releasability: coalition,
      ownerSection: 'S3',
      fields: { startCondition: 'OBJ BLUE secured.', endCondition: 'Bridge at CP 7 open to division traffic.' },
    });
    card({
      type: 'TimeEvent',
      title: 'OPORD brief',
      ownerSection: 'S3',
      fields: { start: new Date(t.missionReceivedAt.getTime() + 18 * H).toISOString(), owner: bct },
    });
    card({
      type: 'TimeEvent',
      title: 'Combined arms rehearsal',
      ownerSection: 'S3',
      fields: { start: at(-12), end: at(-10), owner: bct, phase: ph1 },
    });
    card({
      type: 'TimeEvent',
      title: 'H-hour: cross the line of departure',
      releasability: coalition,
      ownerSection: 'S3',
      fields: { start: at(0), owner: bct, phase: ph2 },
    });

    // Tasks
    const seize = card({
      type: 'Task',
      title: 'Seize OBJ BLUE',
      releasability: coalition,
      ownerSection: 'S3',
      assignee: uid('contributor'),
      fields: {
        kind: 'specified',
        who: tf1,
        what: 'Seize OBJ BLUE.',
        when: at(4),
        where: obj,
        why: 'To allow the brigade to secure the Saltwash crossing.',
        phase: ph2,
        status: 'not-started',
      },
    });
    card({
      type: 'Task',
      title: 'Block enemy counterattack from the north',
      releasability: coalition,
      ownerSection: 'S3',
      fields: {
        kind: 'specified',
        who: tf2,
        what: 'Block enemy forces north of PL COPPER.',
        when: at(2),
        where: pl,
        why: 'To protect the brigade main effort on OBJ BLUE.',
        phase: ph2,
        status: 'not-started',
      },
    });
    card({
      type: 'Task',
      title: 'Clear and hold the bridge at CP 7',
      ownerSection: 'S3',
      fields: {
        kind: 'specified',
        who: eng,
        what: 'Clear the bridge of obstacles and hold it open.',
        when: at(6),
        where: cp7,
        why: 'To open the crossing for division traffic.',
        phase: ph3,
        status: 'not-started',
      },
    });
    card({
      type: 'Task',
      title: 'Establish the brigade support area',
      ownerSection: 'S4',
      fields: {
        kind: 'specified',
        who: bsb,
        what: 'Establish the brigade support area.',
        when: at(-6),
        where: aa,
        why: 'To sustain the attack through Phase III.',
        phase: ph1,
        status: 'in-progress',
      },
    });
    card({
      type: 'Task',
      title: 'Secure the Saltwash crossing',
      ownerSection: 'S3',
      fields: {
        kind: 'essential',
        what: 'Secure the crossing at CP 7 intact.',
        why: "To open a corridor for the division's movement east.",
        status: 'not-started',
      },
    });
    card({
      type: 'Task',
      title: 'Maintain contact with the adjacent brigade',
      ownerSection: 'S3',
      fields: { kind: 'implied', who: tf2, status: 'not-started' },
    });

    // Mission analysis products
    card(
      {
        type: 'Guidance',
        title: "Commander's intent",
        ownerSection: 'S3',
        fields: {
          statement:
            'Purpose: open the Saltwash crossing for the division. Key tasks: seize OBJ BLUE; keep the bridge at CP 7 intact; prevent an enemy counterattack from the north. End state: the brigade holds the crossing and the bridge carries division traffic by H+12.',
          source: 'Commander, 2 BCT',
          date: new Date(t.missionReceivedAt.getTime() + 3 * H).toISOString(),
        },
      },
      { userId: uid('commander'), now: t.now },
    );
    card(
      {
        type: 'Fact',
        title: 'Enemy company in prepared positions on OBJ BLUE',
        ownerSection: 'S2',
        fields: {
          statement: 'A reinforced mechanized company of the 54th Notional Mechanized Brigade holds OBJ BLUE.',
          source: 'Division intelligence summary 11-04',
        },
      },
      { userId: uid('s2'), now: t.now },
    );
    card({
      type: 'Assumption',
      title: 'The bridge at CP 7 carries tracked vehicles',
      ownerSection: 'S3',
      fields: {
        statement: 'The bridge at CP 7 can carry the brigade’s tracked vehicles.',
        invalidatedBy: 'Engineer reconnaissance shows a lower load rating.',
        status: 'valid',
      },
    });
    card({
      type: 'Assumption',
      title: 'Division fires available until H+8',
      ownerSection: 'FIRES',
      fields: {
        statement: 'Division artillery supports the attack until H+8.',
        invalidatedBy: 'Division changes its fire support priorities.',
        status: 'valid',
      },
    });
    card({
      type: 'Constraint',
      title: 'Do not damage the bridge at CP 7',
      ownerSection: 'S3',
      fields: { statement: 'The bridge at CP 7 must remain usable.', source: 'Division OPORD' },
    });
    card(
      {
        type: 'Question',
        title: 'Load rating of the bridge at CP 7',
        ownerSection: 'S2',
        fields: {
          question: 'What is the current load rating of the bridge at CP 7?',
          askedOf: 'Division engineer cell',
          status: 'open',
        },
      },
      { userId: uid('s2'), now: t.now },
    );

    const dp = card({
      type: 'DecisionPoint',
      title: 'DP 1: Commit the reserve north',
      marking: 'CUI',
      ownerSection: 'S3',
      fields: {
        trigger: 'Enemy tank battalion crosses PL COPPER moving south.',
        decision: 'Commit 2-23 NI to block between PL COPPER and OBJ BLUE.',
        owner: 'Brigade commander',
      },
    });
    const pir = card(
      {
        type: 'CCIR',
        title: 'PIR 1: Enemy tank battalion moves south',
        marking: 'CUI',
        ownerSection: 'S2',
        fields: {
          requirement: 'Will the enemy tank battalion move south of PL COPPER before H+6?',
          category: 'PIR',
          decisions: [dp],
        },
      },
      { userId: uid('s2'), now: t.now },
    );
    card({
      type: 'CCIR',
      title: 'FFIR 1: Bridge at CP 7 unusable',
      ownerSection: 'S3',
      fields: { requirement: 'Report immediately if the bridge at CP 7 cannot carry traffic.', category: 'FFIR' },
    });
    // Link the decision point back to its CCIR.
    const dpMap = doc.getMap<Y.Map<unknown>>('cards').get(dp);
    (dpMap?.get('fields') as Y.Map<unknown> | undefined)?.set('ccirs', [pir]);

    card({
      type: 'Hazard',
      title: 'Vehicle rollover at the river bank',
      ownerSection: 'PROT',
      fields: {
        hazard: 'Vehicle rollover while crossing at the river bank.',
        cause: 'Steep, soft banks near CP 7.',
        probability: 'occasional',
        severity: 'critical',
        initialRisk: 'h',
        controls: 'Ground guides; crossing-site reconnaissance; daylight crossing where possible.',
        residualRisk: 'm',
        owner: 'S3',
      },
    });
    card(
      {
        type: 'Resource',
        title: 'Bulk fuel',
        ownerSection: 'S4',
        fields: { category: 'Fuel', quantity: 12000, unitOfIssue: 'gallons', owner: bsb },
      },
      { userId: uid('s4'), now: t.now },
    );
    card({
      type: 'Comms',
      title: 'Brigade command net',
      ownerSection: 'S6',
      fields: { callSign: 'GRANITE', net: 'Brigade command', signal: 'Primary FM; alternate satellite.' },
    });

    // Orders: OPORD with annexes A, B, C and F
    const opordFormat = pack.orders.formats.find((f) => f.id === 'opord');
    if (!opordFormat) throw new Error('The pack has no OPORD format.');
    const opordId = createDocumentFromFormat(doc, opordFormat, planner);
    const body = templateToDoc(opordFormat);
    markHeadings(body, ['ccir', 'decision-points']);
    fill(body, 'area-of-interest', [
      p('The Saltwash River valley and the Ironridge Pass approaches, 20 km either side of the brigade boundaries.'),
    ]);
    fill(body, 'weather', [
      p('Clear and dry. Winds 5 to 15 knots from the west. No effect on aviation or movement expected.'),
    ]);
    fill(body, 'enemy', [
      p('The 54th Notional Mechanized Brigade defends along the Saltwash River with two battalions forward.'),
      p(
        'Most likely: a reinforced company defends OBJ BLUE and withdraws east when threatened. Most dangerous: a tank battalion counterattacks from the north before H+6.',
      ),
    ]);
    fill(body, 'higher-mission', [
      p(
        '11th Notional Division attacks east to seize the Ironridge Pass in order to open a corridor for follow-on forces.',
      ),
    ]);
    fill(body, 'adjacent', [p('3 BCT attacks in the south to seize the Ridgeway crossing.')]);
    fill(body, 'civil', [
      p('Two small farming villages lie west of the river. Civilians are expected to stay in place.'),
    ]);
    fill(body, 'mission', [
      p(
        '2 BCT attacks at H-hour to seize OBJ BLUE and secure the Saltwash crossing at CP 7 in order to open a corridor for the division’s movement east.',
      ),
    ]);
    fill(body, 'concept', [
      p('The brigade attacks in three phases with 1-23 NI as the main effort and 2-23 NI blocking in the north.'),
    ]);
    fill(body, 'maneuver', [p('1-23 NI attacks from AA FALCON along Route ORE to seize OBJ BLUE.'), embed(seize)]);
    fill(body, 'effective', [p('Effective for planning on receipt; for execution on order.')]);
    fill(body, 'commander-location', [p('With the main effort at H-hour.')]);
    const opordFragment = doc.getXmlFragment(fragmentName(opordId));
    jsonToFragment(body, opordFragment);

    const annexes: [string, string[]][] = [
      ['annex-a', []],
      ['annex-b', [uid('s2')]],
      ['annex-c', []],
      ['annex-f', [uid('s4')]],
    ];
    for (const [formatId, assignees] of annexes) {
      const format = pack.orders.formats.find((f) => f.id === formatId);
      if (format) createDocumentFromFormat(doc, format, planner, { parentDocId: opordId, assignees });
    }

    // Process: receipt of mission done, mission analysis under way.
    const steps = pack.process.steps.map((s) => s.id);
    if (steps[0]) setStep(doc, steps[0], { status: 'done', owner: uid('planner') });
    if (steps[1]) setStep(doc, steps[1], { status: 'in-progress', owner: uid('planner') });
    if (steps[2]) setStep(doc, steps[2], { owner: uid('planner') });

    // A comment thread on the main-effort task.
    const thread = createThread(
      doc,
      { anchor: { kind: 'card', cardId: seize }, body: 'Can 1-23 NI be set at the line of departure by H-2?' },
      { userId: uid('commander'), now: t.now },
    );
    addThreadMessage(
      doc,
      thread,
      { body: 'Yes, if the brigade support area is up by H-6. Tracking it on the S4 task.' },
      planner,
    );
  });

  return doc;
}

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planAccessFor, recordActivity } from './queries';
import { activity, grants, organizations, plans, snapshots, units, users } from './schema';
import { createTestDb, type TestDb } from './testing';

let t: TestDb;
let orgId: string;
let planId: string;
let userId: string;

beforeAll(async () => {
  t = await createTestDb();
  const [org] = await t.db.insert(organizations).values({ name: 'Test org', settings: {} }).returning();
  orgId = org?.id as string;
  const [bde] = await t.db.insert(units).values({ orgId, name: '1st Brigade' }).returning();
  const [bn] = await t.db.insert(units).values({ orgId, name: '1-1 Battalion', parentId: bde?.id }).returning();
  const [user] = await t.db.insert(users).values({ orgId, name: 'Planner', email: 'p@example.test' }).returning();
  userId = user?.id as string;
  await t.db.insert(grants).values({ orgId, userId, role: 'planner', unitId: bde?.id as string });
  const [plan] = await t.db
    .insert(plans)
    .values({
      orgId,
      unitId: bn?.id as string,
      title: 'Op',
      type: 'operation',
      packId: 'x',
      packVersion: '1',
      staffFraction: 1 / 3,
    })
    .returning();
  planId = plan?.id as string;
});

afterAll(async () => {
  await t.close();
});

describe('migrations', () => {
  it('resolves a role granted on an ancestor unit', async () => {
    const result = await planAccessFor(t.db, userId, planId);
    expect(result?.access?.role).toBe('planner');
  });

  it('refuses access across organizations and for disabled users', async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other', settings: {} }).returning();
    const [stranger] = await t.db
      .insert(users)
      .values({ orgId: other?.id as string, name: 'Stranger', email: 's@example.test' })
      .returning();
    expect(await planAccessFor(t.db, stranger?.id as string, planId)).toBeNull();
    await t.db.update(users).set({ disabled: true }).where(eq(users.id, userId));
    expect(await planAccessFor(t.db, userId, planId)).toBeNull();
    await t.db.update(users).set({ disabled: false }).where(eq(users.id, userId));
  });

  it('keeps the activity log append-only', async () => {
    await recordActivity(t.db, { orgId, action: 'test.event', summary: 'Something happened' });
    await expect(t.db.update(activity).set({ summary: 'rewritten' })).rejects.toThrow();
    await expect(t.db.delete(activity)).rejects.toThrow();
    const rows = await t.db.select().from(activity);
    expect(rows.map((r) => r.summary)).toEqual(['Something happened']);
  });

  it('keeps snapshots immutable', async () => {
    await t.db.insert(snapshots).values({
      planId,
      number: 1,
      kind: 'manual',
      state: new Uint8Array([1, 2, 3]),
      content: {},
      overallMarking: 'U',
    });
    await expect(t.db.update(snapshots).set({ label: 'changed' })).rejects.toThrow();
    await expect(t.db.delete(snapshots)).rejects.toThrow();
    const [row] = await t.db.select().from(snapshots);
    expect(Array.from(row?.state ?? [])).toEqual([1, 2, 3]);
  });

  it('refuses a grant scoped to both a unit and a plan', async () => {
    const [unit] = await t.db.select().from(units).limit(1);
    await expect(
      t.db.insert(grants).values({ orgId, userId, role: 'observer', unitId: unit?.id as string, planId }),
    ).rejects.toThrow();
  });

  it('builds the Card search vector', async () => {
    const result = await t.db.execute(
      sql`select to_tsvector('english', 'Seize objective') @@ plainto_tsquery('english', 'objectives') as hit`,
    );
    expect(JSON.stringify(result)).toContain('true');
  });
});

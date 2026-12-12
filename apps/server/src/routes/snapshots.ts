/**
 * Version history: manual snapshots, issuing orders (numbered snapshot + PDF and DOCX), comparing and restoring.
 * Snapshots and export files are immutable (database triggers reject UPDATE and DELETE).
 */
import {
  type Db,
  type DbOrTx,
  exportFiles,
  getOrgSettings,
  orderCounters,
  plans,
  recordActivity,
  snapshots,
  units,
  users,
} from '@openopord/db';
import {
  ceilingMarking,
  comparePlanContent,
  type ExportView,
  highestMarking,
  IssueOrderBody,
  isAllowedMarking,
  type PlanComparisonView,
  type PlanContent,
  planMarkingIds,
  SnapshotBody,
  type SnapshotView,
} from '@openopord/domain';
import { readPlanContentJson } from '@openopord/editor-schema';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import * as Y from 'yjs';
import { isUuid, type PlanContext, requirePlan } from '../access';
import type { AppDeps } from '../app';
import { badRequest, conflict, notFound, parse } from '../errors';
import { orderDocx } from '../exports/docx';
import { orderHtml, pdfHeaderFooter } from '../exports/html';
import { buildProduct, exportFilename, formatOrderNumber, orderTypeFor } from '../exports/product';
import { loadDoc } from '../planStore';
import type { SnapshotRow } from './views';

interface NewSnapshot {
  planId: string;
  kind: 'issue' | 'manual' | 'pre-restore';
  label: string | null;
  orderType?: string | null;
  orderNumber?: string | null;
  documentId?: string | null;
  state: Uint8Array;
  content: PlanContent;
  overallMarking: string;
  createdBy: string;
}

/** Inserts a snapshot with the next number for the plan (retrying if another snapshot took the number). */
async function insertSnapshot(db: DbOrTx, s: NewSnapshot): Promise<SnapshotRow> {
  for (let attempt = 0; ; attempt++) {
    try {
      const [{ next }] = (await db
        .select({ next: sql<number>`coalesce(max(${snapshots.number}), 0)::int + 1` })
        .from(snapshots)
        .where(eq(snapshots.planId, s.planId))) as [{ next: number }];
      const [row] = await db
        .insert(snapshots)
        .values({ ...s, number: next })
        .returning();
      if (!row) throw new Error('snapshot insert failed');
      return row;
    } catch (error) {
      const code =
        (error as { code?: string; cause?: { code?: string } }).code ??
        (error as { cause?: { code?: string } }).cause?.code;
      if (code === '23505' && attempt < 3) continue;
      throw error;
    }
  }
}

async function snapshotViews(db: Db, rows: SnapshotRow[]): Promise<SnapshotView[]> {
  if (rows.length === 0) return [];
  const files = await db
    .select({
      id: exportFiles.id,
      snapshotId: exportFiles.snapshotId,
      documentId: exportFiles.documentId,
      format: exportFiles.format,
      filename: exportFiles.filename,
      size: exportFiles.size,
    })
    .from(exportFiles)
    .where(
      inArray(
        exportFiles.snapshotId,
        rows.map((r) => r.id),
      ),
    );
  const creatorIds = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => Boolean(x)))];
  const creators =
    creatorIds.length > 0
      ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, creatorIds))
      : [];
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    kind: r.kind as SnapshotView['kind'],
    label: r.label,
    orderType: r.orderType,
    orderNumber: r.orderNumber,
    overallMarking: r.overallMarking,
    createdBy: r.createdBy,
    createdByName: creators.find((c) => c.id === r.createdBy)?.name ?? null,
    createdAt: r.createdAt.toISOString(),
    exports: files
      .filter((f) => f.snapshotId === r.id)
      .map(
        (f): ExportView => ({
          id: f.id,
          documentId: f.documentId,
          format: f.format as ExportView['format'],
          filename: f.filename,
          size: f.size,
        }),
      ),
  }));
}

export function snapshotRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;
  type IdParams = { Params: { id: string } };
  type SnapParams = { Params: { id: string; sid: string } };

  const actor = (ctx: PlanContext) => ({ userId: ctx.auth.user.id, name: ctx.auth.user.name });

  /** The live plan document: its state and its content as JSON. */
  const live = async (planId: string) => {
    const doc = await loadDoc(deps.planStore, planId);
    return { state: Y.encodeStateAsUpdate(doc), content: readPlanContentJson(doc) };
  };

  const findSnapshot = async (planId: string, sid: string) => {
    if (!isUuid(sid)) throw notFound('Version not found.');
    const [row] = await db
      .select()
      .from(snapshots)
      .where(and(eq(snapshots.id, sid), eq(snapshots.planId, planId)));
    if (!row) throw notFound('Version not found.');
    return row;
  };

  app.get<IdParams>('/api/plans/:id/snapshots', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.read');
    const rows = await db
      .select()
      .from(snapshots)
      .where(eq(snapshots.planId, ctx.plan.id))
      .orderBy(desc(snapshots.number));
    return snapshotViews(db, rows);
  });

  app.post<IdParams>('/api/plans/:id/snapshots', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.snapshot');
    const body = parse(SnapshotBody, req.body);
    const settings = await getOrgSettings(db, ctx.plan.orgId);
    const { state, content } = await live(ctx.plan.id);
    const row = await insertSnapshot(db, {
      planId: ctx.plan.id,
      kind: 'manual',
      label: body.label,
      state,
      content,
      overallMarking: highestMarking(settings.markings, planMarkingIds(content)).id,
      createdBy: ctx.auth.user.id,
    });
    await recordActivity(db, {
      orgId: ctx.plan.orgId,
      planId: ctx.plan.id,
      actorUserId: ctx.auth.user.id,
      action: 'snapshot.created',
      targetType: 'snapshot',
      targetId: row.id,
      summary: `Saved version ${row.number}${row.label ? ` (${row.label})` : ''}`,
    });
    const [view] = await snapshotViews(db, [row]);
    return view;
  });

  app.get<SnapParams>('/api/plans/:id/snapshots/:sid', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.read');
    const row = await findSnapshot(ctx.plan.id, req.params.sid);
    const [view] = await snapshotViews(db, [row]);
    return { snapshot: view, content: row.content };
  });

  /** Compares a version with another version or with the live plan (`to=live`, the default). */
  app.get<IdParams & { Querystring: { from?: string; to?: string } }>(
    '/api/plans/:id/compare',
    async (req): Promise<PlanComparisonView> => {
      const ctx = await requirePlan(db, req, req.params.id, 'plan.read');
      if (!req.query.from) throw badRequest('Choose a version to compare.');
      const from = (await findSnapshot(ctx.plan.id, req.query.from)).content as PlanContent;
      const to =
        req.query.to && req.query.to !== 'live'
          ? ((await findSnapshot(ctx.plan.id, req.query.to)).content as PlanContent)
          : (await live(ctx.plan.id)).content;
      const pack = deps.packs.get(ctx.plan.packId, ctx.plan.packVersion);
      const settings = await getOrgSettings(db, ctx.plan.orgId);
      // The comparison shows text from both versions, so its banner covers everything in either.
      const overall = highestMarking(settings.markings, [...planMarkingIds(from), ...planMarkingIds(to)]);
      return { ...comparePlanContent(from, to, { formats: pack?.orders.numbering }), overallMarking: overall.id };
    },
  );

  app.post<SnapParams>('/api/plans/:id/snapshots/:sid/restore', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.restore');
    const target = await findSnapshot(ctx.plan.id, req.params.sid);
    const settings = await getOrgSettings(db, ctx.plan.orgId);
    // A version saved before the highest allowed marking was lowered may carry markings that are no longer allowed.
    const above = [...new Set(planMarkingIds(target.content as PlanContent))].filter(
      (id): id is string => !!id && !isAllowedMarking(settings.markings, id),
    );
    if (above.length > 0) {
      throw conflict(
        `Version ${target.number} carries markings above ${ceilingMarking(settings.markings).label}, the highest your organization allows (${above.join(', ')}). An administrator can raise the highest allowed marking first.`,
      );
    }
    const current = await live(ctx.plan.id);
    // Keep the current state first, so a restore can itself be undone.
    const before = await insertSnapshot(db, {
      planId: ctx.plan.id,
      kind: 'pre-restore',
      label: `Before restoring version ${target.number}`,
      state: current.state,
      content: current.content,
      overallMarking: highestMarking(settings.markings, planMarkingIds(current.content)).id,
      createdBy: ctx.auth.user.id,
    });
    await deps.planStore.replaceContent(ctx.plan.id, target.content as PlanContent, actor(ctx));
    await recordActivity(db, {
      orgId: ctx.plan.orgId,
      planId: ctx.plan.id,
      actorUserId: ctx.auth.user.id,
      action: 'snapshot.restored',
      targetType: 'snapshot',
      targetId: target.id,
      summary: `Restored version ${target.number}${target.label ? ` (${target.label})` : ''}`,
      details: { preRestoreSnapshotId: before.id },
    });
    return { ok: true, preRestoreSnapshotId: before.id };
  });

  /** Issues an order: next order number, a numbered snapshot, and PDF and DOCX exports with banners. */
  app.post<IdParams>('/api/plans/:id/issue', async (req) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.issue');
    const body = parse(IssueOrderBody, req.body);
    const settings = await getOrgSettings(db, ctx.plan.orgId);
    const { state, content } = await live(ctx.plan.id);
    const order = content.documents.find((d) => d.id === body.documentId);
    if (!order) throw notFound('Document not found.');
    const pack = deps.packs.get(ctx.plan.packId, ctx.plan.packVersion);
    const [unit] = await db.select().from(units).where(eq(units.id, ctx.plan.unitId));

    const issuedAt = new Date();
    const orderType = orderTypeFor(pack, order);
    const year = issuedAt.getUTCFullYear();
    const [counter] = await db
      .insert(orderCounters)
      .values({ unitId: ctx.plan.unitId, year, orderType, last: 1 })
      .onConflictDoUpdate({
        target: [orderCounters.unitId, orderCounters.year, orderCounters.orderType],
        set: { last: sql`${orderCounters.last} + 1` },
      })
      .returning({ last: orderCounters.last });
    const orderNumber = formatOrderNumber(orderType, year, counter?.last ?? 1);

    const product = buildProduct({
      content,
      documentId: order.id,
      pack,
      markings: settings.markings,
      planTitle: ctx.plan.title,
      unitName: unit?.name ?? '',
      timeZone: ctx.plan.timeZone,
      orderNumber,
      issuedAt,
    });
    const pdf = await deps.pdf({ html: orderHtml(product), ...pdfHeaderFooter(product) });
    const docx = await orderDocx(product);

    const row = await db.transaction(async (tx) => {
      const snap = await insertSnapshot(tx, {
        planId: ctx.plan.id,
        kind: 'issue',
        label: `${orderNumber} ${order.title}`,
        orderType,
        orderNumber,
        documentId: order.id,
        state,
        content,
        overallMarking: product.marking.id,
        createdBy: ctx.auth.user.id,
      });
      await tx.insert(exportFiles).values([
        {
          snapshotId: snap.id,
          documentId: order.id,
          format: 'pdf',
          filename: exportFilename(orderNumber, order.title, 'pdf'),
          contentType: 'application/pdf',
          bytes: pdf,
          size: pdf.byteLength,
        },
        {
          snapshotId: snap.id,
          documentId: order.id,
          format: 'docx',
          filename: exportFilename(orderNumber, order.title, 'docx'),
          contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          bytes: docx,
          size: docx.byteLength,
        },
      ]);
      if (ctx.plan.status === 'draft') {
        await tx.update(plans).set({ status: 'issued', updatedAt: new Date() }).where(eq(plans.id, ctx.plan.id));
      }
      await recordActivity(tx, {
        orgId: ctx.plan.orgId,
        planId: ctx.plan.id,
        actorUserId: ctx.auth.user.id,
        action: 'order.issued',
        targetType: 'snapshot',
        targetId: snap.id,
        summary: `Issued ${orderNumber} (${order.title}), marked ${product.banner}`,
      });
      return snap;
    });
    const [view] = await snapshotViews(db, [row]);
    return view;
  });

  /** An HTML preview of a document as it would be issued now, with banners. */
  app.get<{ Params: { id: string; docId: string } }>('/api/plans/:id/documents/:docId/preview', async (req, reply) => {
    const ctx = await requirePlan(db, req, req.params.id, 'plan.read');
    const settings = await getOrgSettings(db, ctx.plan.orgId);
    const { content } = await live(ctx.plan.id);
    if (!content.documents.some((d) => d.id === req.params.docId)) throw notFound('Document not found.');
    const [unit] = await db.select().from(units).where(eq(units.id, ctx.plan.unitId));
    const product = buildProduct({
      content,
      documentId: req.params.docId,
      pack: deps.packs.get(ctx.plan.packId, ctx.plan.packVersion),
      markings: settings.markings,
      planTitle: ctx.plan.title,
      unitName: unit?.name ?? '',
      timeZone: ctx.plan.timeZone,
      orderNumber: null,
      issuedAt: new Date(),
    });
    reply
      .header('content-type', 'text/html; charset=utf-8')
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'");
    return orderHtml(product, { withBanners: true });
  });

  app.get<{ Params: { fileId: string } }>('/api/exports/:fileId', async (req, reply) => {
    if (!isUuid(req.params.fileId)) throw notFound('File not found.');
    const [file] = await db
      .select({ file: exportFiles, planId: snapshots.planId })
      .from(exportFiles)
      .innerJoin(snapshots, eq(snapshots.id, exportFiles.snapshotId))
      .where(eq(exportFiles.id, req.params.fileId));
    if (!file) throw notFound('File not found.');
    await requirePlan(db, req, file.planId, 'plan.read');
    reply
      .header('content-type', file.file.contentType)
      .header('content-disposition', `attachment; filename="${file.file.filename}"`)
      .header('content-length', String(file.file.size));
    return reply.send(Buffer.from(file.file.bytes));
  });
}

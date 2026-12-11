import type { FastifyInstance } from 'fastify';
import { requireUser } from '../access';
import type { AppDeps } from '../app';
import { notFound } from '../errors';

/** Doctrine packs: process steps, order formats, terms and checklists. Not sensitive; any member may read them. */
export function packRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/packs', async (req) => {
    requireUser(req);
    return deps.packs.list();
  });

  app.get<{ Params: { id: string; version: string } }>('/api/packs/:id/:version', async (req) => {
    requireUser(req);
    const pack = deps.packs.get(req.params.id, req.params.version);
    if (!pack) throw notFound('Doctrine pack not found.');
    return pack;
  });
}

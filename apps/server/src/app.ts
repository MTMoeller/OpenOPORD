/**
 * The REST API. `buildApp` takes its dependencies so tests can run it against an in-memory database.
 */
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import type { Db } from '@openopord/db';
import type { PackRegistry } from '@openopord/doctrine/loader';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { resolveSession, SESSION_COOKIE } from './auth/session';
import type { Config } from './config';
import { HttpError } from './errors';
import type { PdfRenderer } from './exports/pdf';
import type { PlanStore } from './planStore';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { oidcRoutes } from './routes/oidc';
import { packRoutes } from './routes/packs';
import { planRoutes } from './routes/plans';
import { snapshotRoutes } from './routes/snapshots';

export interface AppDeps {
  db: Db;
  config: Config;
  packs: PackRegistry;
  planStore: PlanStore;
  pdf: PdfRenderer;
  logger?: FastifyServerOptions['logger'];
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.logger ?? false,
    trustProxy: deps.config.trustProxy,
    bodyLimit: 5 * 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  app.decorateRequest('auth', null);

  app.addHook('onRequest', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    if (!SAFE_METHODS.has(req.method)) {
      // Cross-site request forgery: browsers cannot send JSON cross-site without a CORS preflight, which we never
      // allow, and modern browsers label cross-site requests.
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        throw new HttpError(403, 'cross_site', 'Cross-site requests are not allowed.');
      }
      const type = req.headers['content-type'] ?? '';
      if (!type.startsWith('application/json')) {
        throw new HttpError(415, 'json_required', 'Send requests as JSON.');
      }
    }
    const token = req.cookies[SESSION_COOKIE];
    req.auth = token ? await resolveSession(deps.db, token) : null;
  });

  app.setErrorHandler((error: unknown, req, reply) => {
    if (error instanceof HttpError) {
      return reply
        .status(error.status)
        .send({ error: { code: error.code, message: error.message, fields: error.fields } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      const message =
        status === 429 ? 'Too many attempts. Wait a minute and try again.' : (error as Error).message || 'Bad request.';
      return reply.status(status).send({ error: { code: 'bad_request', message } });
    }
    req.log.error(error);
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong on the server.' } });
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: { code: 'not_found', message: 'Not found.' } });
  });

  app.get('/api/health', async () => ({ ok: true }));

  authRoutes(app, deps);
  await oidcRoutes(app, deps);
  adminRoutes(app, deps);
  packRoutes(app, deps);
  planRoutes(app, deps);
  snapshotRoutes(app, deps);

  return app;
}

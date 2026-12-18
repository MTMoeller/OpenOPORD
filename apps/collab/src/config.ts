/** Collaboration server settings from environment variables (see `.env.example`). */
import { readFileSync } from 'node:fs';

export interface CollabConfig {
  databaseUrl: string;
  secret: string;
  host: string;
  port: number;
}

export class ConfigError extends Error {}

export function loadCollabConfig(
  env: NodeJS.ProcessEnv,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): CollabConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new ConfigError('Set DATABASE_URL.');
  let secret = env.COLLAB_SECRET ?? '';
  if (!secret && env.COLLAB_SECRET_FILE) {
    try {
      secret = readFile(env.COLLAB_SECRET_FILE).trim();
    } catch {
      throw new ConfigError(`COLLAB_SECRET_FILE points to ${env.COLLAB_SECRET_FILE}, which cannot be read.`);
    }
  }
  if (secret.length < 32)
    throw new ConfigError(
      'Set COLLAB_SECRET (or COLLAB_SECRET_FILE) to the same random string (32+ characters) as the API server.',
    );
  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port <= 0) throw new ConfigError('PORT must be a positive whole number.');
  return { databaseUrl, secret, host: env.HOST ?? '0.0.0.0', port };
}

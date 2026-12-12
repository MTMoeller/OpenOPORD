/**
 * Server configuration from environment variables. See `.env.example` for descriptions and defaults.
 */
import { readFileSync } from 'node:fs';

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string | undefined;
  redirectUri: string;
  /** Create an account for a first-time OIDC user without an invite (no roles until an admin grants them). */
  autoProvision: boolean;
  /** Label on the sign-in button. */
  label: string;
  /** Only for tests and development against a plain-HTTP identity provider. */
  allowInsecure: boolean;
}

export interface Config {
  host: string;
  port: number;
  databaseUrl: string;
  /** Where people open the app; used to build invite and reset links. */
  publicUrl: string;
  collabInternalUrl: string;
  /** Shared with the collaboration server: signs collaboration tokens and protects internal endpoints. */
  collabSecret: string;
  sessionTtlHours: number;
  cookieSecure: boolean;
  packsDir: string | undefined;
  oidc: OidcConfig | null;
  trustProxy: boolean;
  migrateOnStart: boolean;
  seedDemo: boolean;
  orgName: string;
  /** Sign-in attempts allowed per minute per client address. */
  loginRateLimit: number;
}

export class ConfigError extends Error {}

/**
 * A secret from `NAME`, or from the file named by `NAME_FILE` (Docker secrets, or a volume the Compose init step
 * fills). Surrounding whitespace in the file is ignored.
 */
export function readSecret(
  env: NodeJS.ProcessEnv,
  name: string,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): string {
  const value = env[name];
  if (value) return value;
  const file = env[`${name}_FILE`];
  if (!file) return '';
  try {
    return readFile(file).trim();
  } catch {
    throw new ConfigError(`${name}_FILE points to ${file}, which cannot be read.`);
  }
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function int(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new ConfigError(`${name} must be a positive whole number.`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl)
    throw new ConfigError('Set DATABASE_URL, for example postgres://user:pass@localhost:5432/openopord.');
  const collabSecret = readSecret(env, 'COLLAB_SECRET');
  if (collabSecret.length < 32)
    throw new ConfigError('Set COLLAB_SECRET (or COLLAB_SECRET_FILE) to a random string of at least 32 characters.');
  const publicUrl = (env.PUBLIC_URL ?? 'http://localhost:5173').replace(/\/+$/, '');

  let oidc: OidcConfig | null = null;
  if (env.OIDC_ISSUER) {
    if (!env.OIDC_CLIENT_ID) throw new ConfigError('OIDC_ISSUER is set, so OIDC_CLIENT_ID is required.');
    oidc = {
      issuer: env.OIDC_ISSUER,
      clientId: env.OIDC_CLIENT_ID,
      clientSecret: env.OIDC_CLIENT_SECRET || undefined,
      redirectUri: env.OIDC_REDIRECT_URI ?? `${publicUrl}/api/auth/oidc/callback`,
      autoProvision: bool(env.OIDC_AUTO_PROVISION, false),
      label: env.OIDC_LABEL ?? 'Sign in with your organization account',
      allowInsecure: bool(env.OIDC_ALLOW_INSECURE, false),
    };
  }

  return {
    host: env.HOST ?? '0.0.0.0',
    port: int(env.PORT, 3000, 'PORT'),
    databaseUrl,
    publicUrl,
    collabInternalUrl: (env.COLLAB_INTERNAL_URL ?? 'http://localhost:3001').replace(/\/+$/, ''),
    collabSecret,
    sessionTtlHours: int(env.SESSION_TTL_HOURS, 12, 'SESSION_TTL_HOURS'),
    cookieSecure: bool(env.COOKIE_SECURE, publicUrl.startsWith('https://')),
    packsDir: env.PACKS_DIR || undefined,
    oidc,
    trustProxy: bool(env.TRUST_PROXY, false),
    migrateOnStart: bool(env.MIGRATE_ON_START, false),
    seedDemo: bool(env.SEED_DEMO, false),
    orgName: env.ORG_NAME ?? 'My organization',
    loginRateLimit: int(env.LOGIN_RATE_LIMIT, 10, 'LOGIN_RATE_LIMIT'),
  };
}

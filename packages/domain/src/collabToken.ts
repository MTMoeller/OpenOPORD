/**
 * Short-lived collaboration tokens (ADR-0001): the API server signs one for a user and plan; the collaboration
 * server verifies it, then re-reads the user's role from the database. HMAC-SHA256 over Web Crypto, so the same code
 * runs in Node and in tests.
 */

export interface CollabTokenPayload {
  /** User id. */
  uid: string;
  /** Plan id. */
  pid: string;
  /** Expiry, seconds since epoch. */
  exp: number;
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(value: string): Uint8Array<ArrayBuffer> {
  const s = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

type HmacKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

async function key(secret: string): Promise<HmacKey> {
  if (secret.length < 32) throw new Error('The collaboration secret must be at least 32 characters.');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signCollabToken(
  payload: Omit<CollabTokenPayload, 'exp'>,
  secret: string,
  ttlSeconds = 300,
  now = Date.now(),
): Promise<string> {
  const full: CollabTokenPayload = { ...payload, exp: Math.floor(now / 1000) + ttlSeconds };
  const body = b64url(enc.encode(JSON.stringify(full)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function verifyCollabToken(
  token: string,
  secret: string,
  now = Date.now(),
): Promise<CollabTokenPayload | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await key(secret), fromB64url(sig), enc.encode(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as CollabTokenPayload;
    if (typeof payload.uid !== 'string' || typeof payload.pid !== 'string' || typeof payload.exp !== 'number') {
      return null;
    }
    if (payload.exp * 1000 < now) return null;
    return payload;
  } catch {
    return null;
  }
}

import crypto from 'node:crypto';

// Ephemeral secure fallback for local development when AUTH_SECRET is not set.
// Production multi-instance deployments MUST set process.env.AUTH_SECRET.
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');

function getAuthSecret(): string {
  const envSecret = process.env.AUTH_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  return EPHEMERAL_DEV_SECRET;
}

export interface SignedSessionPayload {
  sub: string; // stable session key (survives reconnects)
  roomCode: string;
  role: 'host' | 'moderator' | 'participant';
  iat: number;
  exp: number;
}

export interface SignedInvitePayload {
  roomCode: string;
  invitedBy: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

function signHmac(data: string): string {
  return base64UrlEncode(
    crypto.createHmac('sha256', getAuthSecret()).update(data).digest()
  );
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function issueSessionToken(
  payload: Omit<SignedSessionPayload, 'iat' | 'exp'>,
  ttlSec = 12 * 3600
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const full: SignedSessionPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSec,
  };
  const body = base64UrlEncode(JSON.stringify(full));
  const sig = signHmac(body);
  return `wt1.${body}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SignedSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'wt1') return null;
  const [, body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = signHmac(body);
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(body)) as SignedSessionPayload;
    if (!parsed.sub || !parsed.roomCode || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function issueInviteToken(
  roomCode: string,
  invitedBy: string,
  ttlSec = 24 * 3600
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SignedInvitePayload = {
    roomCode: roomCode.toUpperCase(),
    invitedBy,
    iat: nowSec,
    exp: nowSec + ttlSec,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = signHmac(body);
  return `wti1.${body}.${sig}`;
}

export function verifyInviteToken(
  token: string | undefined | null,
  expectedRoomCode?: string
): SignedInvitePayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'wti1') return null;
  const [, body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = signHmac(body);
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(body)) as SignedInvitePayload;
    if (!parsed.roomCode || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (expectedRoomCode && parsed.roomCode !== expectedRoomCode.toUpperCase()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

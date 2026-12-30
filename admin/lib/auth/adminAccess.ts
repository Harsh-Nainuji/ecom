import crypto from 'crypto';
import { headers, cookies } from 'next/headers';
import { getCloudflareAccessConfig, isProductionRuntime } from '@/lib/config/env';
import { Errors } from '@/lib/core/errors';

export interface VerifiedAdmin {
  email: string;
  sub: string;
  source: 'cloudflare_access' | 'local_dev_bypass';
}

interface JwkKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

let jwksCache: { teamDomain: string; keys: JwkKey[]; fetchedAt: number } | null = null;
const JWKS_TTL_MS = 10 * 60 * 1000;

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  return Buffer.from(padded, 'base64');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function fetchCloudflareJwks(teamDomain: string): Promise<JwkKey[]> {
  const now = Date.now();
  if (jwksCache && jwksCache.teamDomain === teamDomain && now - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }

  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  const res = await fetch(certsUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw Errors.unavailable('Unable to verify administrator identity certificates');
  }
  const body = (await res.json()) as { keys?: JwkKey[] };
  if (!Array.isArray(body.keys) || body.keys.length === 0) {
    throw Errors.unavailable('Invalid identity certificate set');
  }

  jwksCache = { teamDomain, keys: body.keys, fetchedAt: now };
  return body.keys;
}

export async function verifyCloudflareAccessJwt(
  token: string,
  teamDomain: string,
  expectedAud: string
): Promise<{ email: string; sub: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw Errors.unauthorized('Malformed access assertion');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let jwtHeader: { alg?: string; kid?: string };
  let payload: { iss?: string; aud?: string | string[]; exp?: number; nbf?: number; email?: string; sub?: string };

  try {
    jwtHeader = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
  } catch {
    throw Errors.unauthorized('Invalid access assertion encoding');
  }

  if (jwtHeader.alg !== 'RS256' || !jwtHeader.kid) {
    throw Errors.unauthorized('Unsupported access assertion algorithm');
  }

  const keys = await fetchCloudflareJwks(teamDomain);
  const jwk = keys.find((k) => k.kid === jwtHeader.kid);
  if (!jwk) {
    // Force refresh once in case Cloudflare rotated keys
    jwksCache = null;
    const freshKeys = await fetchCloudflareJwks(teamDomain);
    const retryJwk = freshKeys.find((k) => k.kid === jwtHeader.kid);
    if (!retryJwk) {
      throw Errors.unauthorized('Unknown access assertion signing key');
    }
    return verifySignatureAndClaims(headerB64, payloadB64, signatureB64, retryJwk, payload, teamDomain, expectedAud);
  }

  return verifySignatureAndClaims(headerB64, payloadB64, signatureB64, jwk, payload, teamDomain, expectedAud);
}

function verifySignatureAndClaims(
  headerB64: string,
  payloadB64: string,
  signatureB64: string,
  jwk: JwkKey,
  payload: { iss?: string; aud?: string | string[]; exp?: number; nbf?: number; email?: string; sub?: string },
  teamDomain: string,
  expectedAud: string
): { email: string; sub: string } {
  const publicKey = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = base64UrlDecode(signatureB64);

  const valid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  if (!valid) {
    throw Errors.unauthorized('Invalid access assertion signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw Errors.unauthorized('Access assertion expired');
  }
  if (payload.nbf && payload.nbf > nowSec + 60) {
    throw Errors.unauthorized('Access assertion not yet valid');
  }

  const expectedIss = `https://${teamDomain}`;
  if (payload.iss !== expectedIss) {
    throw Errors.unauthorized('Invalid access assertion issuer');
  }

  const audiences = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!audiences.includes(expectedAud)) {
    throw Errors.unauthorized('Invalid access assertion audience');
  }

  const email = (payload.email || '').trim().toLowerCase();
  const sub = (payload.sub || '').trim();
  if (!email || !sub) {
    throw Errors.unauthorized('Access assertion missing verified identity claims');
  }

  return { email, sub };
}

/**
 * Passwordless Admin Authorization Guard.
 * MUST be called at the top of every Admin Page, Server Action, and /api/v1/admin/* route.
 * Fails CLOSED whenever Cloudflare Access is unconfigured outside explicit local dev mode.
 */
export async function requireAdminFromHeaders(
  headerList: { get(name: string): string | null },
  cookieToken?: string | null
): Promise<VerifiedAdmin> {
  const isProd = isProductionRuntime();
  const localBypassEnabled =
    !isProd &&
    process.env.NODE_ENV === 'development' &&
    !process.env.VERCEL &&
    process.env.ADMIN_DEV_BYPASS === 'true';

  if (localBypassEnabled) {
    return {
      email: 'local-dev@localhost',
      sub: 'local-dev',
      source: 'local_dev_bypass',
    };
  }

  const cfg = getCloudflareAccessConfig();
  if (!cfg.isConfigured) {
    throw Errors.unavailable(
      'Admin access gateway (Cloudflare Access) is not configured. Refusing unauthenticated access.'
    );
  }

  // Enforce origin-verify secret to prevent direct bypass via *.vercel.app
  if (cfg.originVerifySecret) {
    const incomingOriginSecret = headerList.get('x-origin-verify') || '';
    if (!timingSafeStringEqual(incomingOriginSecret, cfg.originVerifySecret)) {
      throw Errors.forbidden('Direct origin access blocked');
    }
  }

  const token =
    headerList.get('cf-access-jwt-assertion') ||
    cookieToken ||
    null;

  if (!token) {
    throw Errors.unauthorized('Missing Cloudflare Access authentication assertion');
  }

  const verified = await verifyCloudflareAccessJwt(token, cfg.teamDomain, cfg.audience);

  if (!cfg.allowlist.includes(verified.email)) {
    throw Errors.forbidden('Your verified identity is not in the administrator allowlist');
  }

  return {
    email: verified.email,
    sub: verified.sub,
    source: 'cloudflare_access',
  };
}

/**
 * Convenience helper for Next.js Server Components & Server Actions.
 */
export async function requireAdmin(): Promise<VerifiedAdmin> {
  const h = await headers();
  const c = await cookies();
  const cookieToken = c.get('CF_Authorization')?.value || null;
  return requireAdminFromHeaders(h, cookieToken);
}

/**
 * Convenience helper for Next.js Route Handlers.
 */
export async function requireAdminRequest(request: Request): Promise<VerifiedAdmin> {
  const cookieHeader = request.headers.get('cookie') || '';
  const match = cookieHeader.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  const cookieToken = match ? decodeURIComponent(match[1]) : null;
  return requireAdminFromHeaders(request.headers, cookieToken);
}

export const SECURITY_HEADERS = Object.freeze({
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Strict-Transport-Security': 'max-age=31536000',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://static.cloudflareinsights.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://cloudflareinsights.com https://static.cloudflareinsights.com",
    "frame-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
});

const MAX_BODY = 512 * 1024;
const HOST_SESSION_SECONDS = 12 * 60 * 60;

function base64UrlEncode(value) {
  const bytes =
    typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
  let binary = '';

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function json(payload, status = 200, headers = {}) {
  const body = JSON.stringify(payload);
  return new Response(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(new TextEncoder().encode(body).length),
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

export function serverError(error) {
  const status = Number(error?.status) || 500;
  return json(
    {
      error:
        status >= 500
          ? 'Server error.'
          : error?.message || 'The request could not be completed.',
    },
    status,
  );
}

export function bearerToken(request) {
  const header = String(request.headers.get('authorization') || '').trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

export function requestOriginAllowed(request, url) {
  if (String(request.headers.get('sec-fetch-site') || '').toLowerCase() === 'cross-site') {
    return false;
  }

  const origin = String(request.headers.get('origin') || '').trim();

  if (!origin) {
    return true;
  }

  return origin === url.origin;
}

export async function readJson(request) {
  const declared = Number(request.headers.get('content-length') || 0);

  if (Number.isFinite(declared) && declared > MAX_BODY) {
    const error = new Error('Request body is too large.');
    error.status = 413;
    throw error;
  }

  const text = await request.text();

  if (!text) {
    return {};
  }

  if (new TextEncoder().encode(text).length > MAX_BODY) {
    const error = new Error('Request body is too large.');
    error.status = 413;
    throw error;
  }

  let parsed;

  try {
    parsed = JSON.parse(text);
  } catch {
    const error = new Error('Invalid JSON body.');
    error.status = 400;
    throw error;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const error = new Error('Request body must be a JSON object.');
    error.status = 400;
    throw error;
  }

  return parsed;
}

export function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

export const MAX_NAME_LENGTH = 60;

export function sanitizeName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
}

export function safeGooglePicture(value) {
  const picture = String(value ?? '').trim();
  return /^https:\/\//i.test(picture) && picture.length <= 2000 ? picture : '';
}

export function isProfilePicture(value) {
  const picture = String(value ?? '');
  return (
    picture.length > 0 &&
    picture.length <= 300 * 1024 &&
    /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(picture)
  );
}

export function timingSafeEqualHex(left, right) {
  const a = String(left);
  const b = String(right);

  if (a.length !== b.length) {
    return false;
  }

  let result = 0;

  for (let index = 0; index < a.length; index += 1) {
    result |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }

  return result === 0;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(String(value)),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashToken(token) {
  return sha256Hex(token);
}

export async function passwordMatches(candidate, expected) {
  const left = await sha256Hex(candidate);
  const right = await sha256Hex(expected);
  return timingSafeEqualHex(left, right);
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
}

function parseCookies(header) {
  const cookies = {};

  for (const part of String(header ?? '').split(';')) {
    const index = part.indexOf('=');

    if (index === -1) {
      continue;
    }

    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();

    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }

  return cookies;
}

export async function createHostToken(env) {
  const payload = base64UrlEncode(
    JSON.stringify({
      exp: Date.now() + HOST_SESSION_SECONDS * 1000,
      nonce: crypto.randomUUID(),
    }),
  );
  const signature = base64UrlEncode(await hmac(env.HOST_COOKIE_SECRET, payload));
  return `${payload}.${signature}`;
}

async function verifyHostToken(env, token) {
  if (!env.HOST_COOKIE_SECRET) {
    return false;
  }

  const [payload, signature] = String(token || '').split('.');

  if (!payload || !signature) {
    return false;
  }

  let expected;

  try {
    expected = base64UrlEncode(await hmac(env.HOST_COOKIE_SECRET, payload));
  } catch {
    return false;
  }

  if (!timingSafeEqualHex(expected, signature)) {
    return false;
  }

  try {
    const data = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
    return Number(data.exp) > Date.now();
  } catch {
    return false;
  }
}

export async function getHostSession(request, env) {
  const token = parseCookies(request.headers.get('cookie')).ph_host;
  return verifyHostToken(env, token);
}

export function hostCookie(request, token, maxAgeSeconds) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `ph_host=${encodeURIComponent(
    token,
  )}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secure}`;
}

export function clearHostCookie(request) {
  return hostCookie(request, '', 0);
}

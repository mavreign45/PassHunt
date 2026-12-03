'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;

function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

function isValidEmail(value) {
  const email = normalizeEmail(value);
  return (
    email.length >= 3 &&
    email.length <= 190 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

function validateName(value) {
  const name = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (name.length < 2 || name.length > 24) {
    return { ok: false, error: 'Use a display name between 2 and 24 characters.' };
  }

  return { ok: true, name };
}

function validatePassword(value) {
  const password = String(value ?? '');

  if (password.length < 10 || password.length > 128) {
    return { ok: false, error: 'Use a password between 10 and 128 characters.' };
  }

  if (!/[a-z]/i.test(password) || !/[0-9]/.test(password)) {
    return { ok: false, error: 'Use at least one letter and one number.' };
  }

  return { ok: true, password };
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });

  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join('$');
}

async function verifyPassword(password, stored) {
  const parts = String(stored ?? '').split('$');

  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');

  if (
    !Number.isInteger(N) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    salt.length === 0 ||
    expected.length === 0
  ) {
    return false;
  }

  try {
    const actual = await scryptAsync(password, salt, expected.length, {
      N,
      r,
      p,
      maxmem: 64 * 1024 * 1024,
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function createSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function verifyGoogleAccessToken(accessToken, clientId) {
  if (!clientId) {
    throw new Error('Google login is not configured.');
  }

  const token = String(accessToken ?? '');

  if (token.length < 20 || token.length > 4096) {
    throw new Error('Google sign-in token is invalid.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const infoUrl = new URL('https://oauth2.googleapis.com/tokeninfo');
    infoUrl.searchParams.set('access_token', token);
    const infoResponse = await fetch(infoUrl, { signal: controller.signal });

    if (!infoResponse.ok) {
      throw new Error('Google sign-in token could not be verified.');
    }

    const info = await infoResponse.json();
    const audience = info.aud || info.audience || info.issued_to || info.azp;

    if (audience !== clientId) {
      throw new Error('Google sign-in token was issued for another app.');
    }

    if (Number(info.expires_in) <= 0) {
      throw new Error('Google sign-in token has expired.');
    }

    if (
      info.verified_email === false ||
      String(info.verified_email).toLowerCase() === 'false'
    ) {
      throw new Error('Your Google email is not verified.');
    }

    const profileResponse = await fetch(
      'https://www.googleapis.com/oauth2/v3/userinfo',
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      },
    );

    if (!profileResponse.ok) {
      throw new Error('Your Google profile could not be loaded.');
    }

    const profile = await profileResponse.json();
    const sub = String(profile.sub || info.user_id || '');

    if (!sub) {
      throw new Error('Google did not return an account ID.');
    }

    if (
      profile.email_verified === false ||
      String(profile.email_verified).toLowerCase() === 'false'
    ) {
      throw new Error('Your Google email is not verified.');
    }

    const email = normalizeEmail(profile.email || info.email || '');

    if (info.email && normalizeEmail(info.email) !== email) {
      throw new Error('Google returned inconsistent account details.');
    }

    return {
      sub,
      name: String(profile.name || info.email || '').slice(0, 64),
      email,
      picture: String(profile.picture || ''),
    };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  isValidEmail,
  normalizeEmail,
  validateName,
  validatePassword,
  verifyGoogleAccessToken,
  verifyPassword,
};

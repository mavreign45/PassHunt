import { createPassSentence } from './passphrase.js';

const PLAYER_KEY = 'passhunt.player.v1';
const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PLAYER_ID_PATTERN = /^(?:P|G)-[A-Za-z0-9_-]{6,40}$/;

export function loadPlayer() {
  try {
    const raw = window.localStorage.getItem(PLAYER_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.id !== 'string' || !PLAYER_ID_PATTERN.test(parsed.id)) {
      return null;
    }

    const name = sanitizeName(parsed.name);
    if (!name) {
      return null;
    }

    const passPhrase = Array.isArray(parsed.passPhrase)
      ? parsed.passPhrase.filter((word) => typeof word === 'string' && word.length > 0).slice(0, 5)
      : [];
    const picture =
      typeof parsed.picture === 'string' && /^https:\/\//i.test(parsed.picture)
        ? parsed.picture
        : '';

    return {
      id: parsed.id,
      name,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
      passPhrase,
      email: typeof parsed.email === 'string' ? parsed.email.slice(0, 120) : '',
      picture,
      source: parsed.source === 'google' ? 'google' : 'guest',
    };
  } catch {
    return null;
  }
}

export function createPlayer(name) {
  const player = {
    id: `P-${randomId(10)}`,
    name: sanitizeName(name) || `Guest ${randomId(4)}`,
    createdAt: new Date().toISOString(),
    passPhrase: createPassSentence().words,
    email: '',
    picture: '',
    source: 'guest',
  };
  savePlayer(player);
  return player;
}

export function createGooglePlayer(profile) {
  const accountId = String(profile?.sub ?? '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 36);
  const email = String(profile?.email ?? '')
    .replace(/[<>\s]/g, '')
    .slice(0, 120);
  const name =
    sanitizeName(profile?.name) ||
    sanitizeName(email.split('@')[0]) ||
    `Guest ${randomId(4)}`;
  const picture =
    typeof profile?.picture === 'string' && /^https:\/\//i.test(profile.picture)
      ? profile.picture
      : '';
  const player = {
    id: accountId ? `G-${accountId}` : `P-${randomId(10)}`,
    name,
    createdAt: new Date().toISOString(),
    passPhrase: createPassSentence().words,
    email,
    picture,
    source: 'google',
  };
  savePlayer(player);
  return player;
}

export function ensurePassPhrase(player) {
  if (Array.isArray(player.passPhrase) && player.passPhrase.length === 5) {
    return player;
  }

  const next = {
    ...player,
    passPhrase: createPassSentence().words,
  };
  savePlayer(next);
  return next;
}

export function renamePlayer(player, name) {
  const next = {
    ...player,
    name: sanitizeName(name) || player.name,
  };
  savePlayer(next);
  return next;
}

export function sanitizeName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

function savePlayer(player) {
  try {
    window.localStorage.setItem(PLAYER_KEY, JSON.stringify(player));
  } catch {
    // A private-mode player can still play; the profile just will not persist.
  }
}

function randomId(length) {
  const values = new Uint8Array(length);

  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(values);
  } else {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = Math.floor(Math.random() * 256);
    }
  }

  return [...values].map((value) => ID_ALPHABET[value % ID_ALPHABET.length]).join('');
}

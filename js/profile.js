import { createPassSentence, normalizePassPhrase } from './passphrase.js';

const PLAYER_KEY = 'passhunt.player.v1';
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

    const passPhrase = normalizePassPhrase(parsed.passPhrase) ?? [];
    const picture = normalizePicture(parsed.picture);

    return {
      id: parsed.id,
      name,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
      passPhrase,
      email: typeof parsed.email === 'string' ? parsed.email.slice(0, 120) : '',
      fullName: typeof parsed.fullName === 'string' ? parsed.fullName.slice(0, 80) : '',
      gmail: typeof parsed.gmail === 'string' ? parsed.gmail.slice(0, 120) : '',
      gmailName:
        typeof parsed.gmailName === 'string' ? parsed.gmailName.slice(0, 80) : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone.slice(0, 24) : '',
      checkin:
        parsed.checkin && typeof parsed.checkin === 'object' ? parsed.checkin : null,
      checkinPhoto: Boolean(parsed.checkinPhoto),
      picture,
      source:
        parsed.source === 'google'
          ? 'google'
          : parsed.source === 'manual'
            ? 'manual'
            : 'guest',
    };
  } catch {
    return null;
  }
}

export function createPlayerFromAccount(account, passPhrase = null) {
  const words = normalizePassPhrase(passPhrase) ?? createPassSentence().words;
  const player = {
    id: String(account.id),
    name: sanitizeName(account.name) || 'Hunter',
    createdAt: new Date().toISOString(),
    passPhrase: words,
    email: String(account.email || '').slice(0, 120),
    fullName: String(account.fullName || '').slice(0, 80),
    gmail: String(account.gmail || '').slice(0, 120),
    gmailName: String(account.gmailName || '').slice(0, 80),
    phone: String(account.phone || '').slice(0, 24),
    checkin:
      account.checkin && typeof account.checkin === 'object' ? account.checkin : null,
    checkinPhoto: Boolean(account.photo || account.checkinPhoto),
    picture: normalizePicture(account.picture),
    source: account.source === 'google' ? 'google' : 'manual',
  };
  savePlayer(player);
  return player;
}

export function clearPlayer() {
  try {
    window.localStorage.removeItem(PLAYER_KEY);
  } catch {
    // Nothing to clean up.
  }
}

export function updatePlayerPicture(player, picture) {
  const next = {
    ...player,
    picture: normalizePicture(picture),
  };
  savePlayer(next);
  return next;
}

export function updatePlayerName(player, name) {
  const next = {
    ...player,
    name: sanitizeName(name) || player.name,
  };
  savePlayer(next);
  return next;
}

export function updatePlayerCheckin(
  player,
  {
    phone = '',
    fullName = '',
    gmail = '',
    gmailName = '',
    checkin = null,
    checkinPhoto = false,
  } = {},
) {
  const next = {
    ...player,
    phone: String(phone || '').slice(0, 24),
    fullName: String(fullName || '').slice(0, 80),
    gmail: String(gmail || '').slice(0, 120),
    gmailName: String(gmailName || '').slice(0, 80),
    checkin: checkin && typeof checkin === 'object' ? checkin : null,
    checkinPhoto: Boolean(checkinPhoto || player.checkinPhoto),
  };
  savePlayer(next);
  return next;
}

export function ensurePassPhrase(player) {
  const normalized = normalizePassPhrase(player.passPhrase);

  if (
    normalized &&
    Array.isArray(player.passPhrase) &&
    normalized.every((word, index) => word === player.passPhrase[index])
  ) {
    return player;
  }

  const next = {
    ...player,
    passPhrase: normalized ?? createPassSentence().words,
  };
  savePlayer(next);
  return next;
}

export const MAX_NAME_LENGTH = 60;

export function sanitizeName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
}

function normalizePicture(value) {
  const picture = String(value ?? '');

  if (/^https:\/\//i.test(picture)) {
    return picture;
  }

  if (
    /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(picture) &&
    picture.length <= 500000
  ) {
    return picture;
  }

  return '';
}

function savePlayer(player) {
  try {
    window.localStorage.setItem(PLAYER_KEY, JSON.stringify(player));
  } catch {
    // A private-mode player can still play; the profile just will not persist.
  }
}

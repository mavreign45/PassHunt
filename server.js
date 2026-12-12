'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const os = require('node:os');
const { createDatabase } = require('./lib/database');
const { loadEnvFile } = require('./lib/env');
const { isValidEmail, normalizeEmail, sanitizeName } = require('./lib/validation');

const ROOT = __dirname;
const ENV_FILE_LOADED = loadEnvFile(path.join(ROOT, '.env'));
const PORT = Number(process.env.PORT) || 8000;
const HOST = process.env.HOST || '127.0.0.1';
const HOST_USER = String(process.env.HOST_USER || 'admin');
const IS_PRODUCTION = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
const SESSION_TTL = 12 * 60 * 60 * 1000;
const COOKIE_SECURE_RAW = String(process.env.COOKIE_SECURE || '').toLowerCase();
const COOKIE_SECURE_SETTING =
  COOKIE_SECURE_RAW === 'true' ? true : COOKIE_SECURE_RAW === 'false' ? false : null;
const MAX_BODY = 512 * 1024;
const MAX_PICTURE_LENGTH = 300 * 1024;
const PASS_WORD_COUNT = 5;
// The shared engine owns the real values; these mirror them for the local server.
const PARTY_TURN_MS = 15000;
const PARTY_FIRST_TURN_MS = 18000;
let partyGames = null;
const PERSIST_DEBOUNCE_MS = Math.max(
  50,
  Math.min(5000, Number(process.env.PERSIST_DEBOUNCE_MS) || 200),
);
const PERSIST_RETRY_MS = 2000;
const PLAYER_AUTH_CACHE_MS = Math.max(
  60 * 1000,
  Number(process.env.PLAYER_AUTH_CACHE_MS) || 5 * 60 * 1000,
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = Object.freeze({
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

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.ogg',
  '.oga',
  '.wav',
  '.m4a',
  '.aac',
  '.flac',
  '.webm',
]);

const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{6,40}$/;
const BOOTH_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,15}$/;
const WORD_PATTERN = /^[A-Z]{5}$/;
const CHALLENGE_WORD_PATTERN = /^[A-Z]{5,7}$/;
const LOBBY_CODE_PATTERN = /^[A-Z0-9]{6}$/;
const LOBBY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LOBBY_MAX_MEMBERS = 3;
const LOBBY_TTL_MS = 24 * 60 * 60 * 1000;
const LOBBY_CLOSED_TTL_MS = 30 * 60 * 1000;
const LOBBY_CODE_WORDS = new Set(['wordle', 'zip']);

const sessions = new Map();
const loginFailures = new Map();
const lobbyJoinFailures = new Map();
const LOBBY_JOIN_WINDOW_MS = 10 * 60 * 1000;
const LOBBY_JOIN_MAX_FAILURES = 15;

function prunePlayerAuthCache() {
  const timestamp = Date.now();

  for (const [key, entry] of playerAuthCache) {
    if (entry.expiresAt <= timestamp) {
      playerAuthCache.delete(key);
    }
  }
}

function pruneExpiredRecords(map) {
  const timestamp = Date.now();

  for (const [key, record] of map) {
    if (record.resetAt <= timestamp) {
      map.delete(key);
    }
  }
}

function createLimiter(concurrency) {
  let active = 0;
  const queue = [];

  const next = () => {
    if (active >= concurrency || !queue.length) {
      return;
    }

    active += 1;
    const task = queue.shift();
    Promise.resolve()
      .then(task.fn)
      .then(task.resolve, task.reject)
      .finally(() => {
        active -= 1;
        next();
      });
  };

  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
}

const playerAuthLimiter = createLimiter(8);

let database = null;
let store = createStore();
let hostPassword = '';
let hostPasswordGenerated = false;
let lastPersistError = '';
let lastPersistAt = null;
let persistDirty = false;
let persistTimer = null;
let persistInFlight = null;
let persistRetryAt = 0;
let persistFailures = 0;

function now() {
  return new Date().toISOString();
}

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function withTimeout(promise, milliseconds, message) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
    timer.unref?.();
  });

  return Promise.race([promise, timeout]).finally(() => {
    if (timer) {
      clearTimeout(timer);
    }
  });
}

function createStore() {
  return {
    version: 1,
    createdAt: now(),
    players: {},
    booths: {},
    attempts: [],
    nextAttempt: 1,
    lobbies: {},
    nextLobby: 1,
  };
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeStore(value) {
  if (!isRecord(value)) {
    return createStore();
  }

  const next = createStore();
  next.createdAt = typeof value.createdAt === 'string' ? value.createdAt : next.createdAt;
  next.players = isRecord(value.players) ? value.players : {};
  next.booths = isRecord(value.booths) ? value.booths : {};
  next.attempts = Array.isArray(value.attempts) ? value.attempts : [];
  next.nextAttempt =
    Number.isInteger(value.nextAttempt) && value.nextAttempt > 0
      ? value.nextAttempt
      : next.attempts.length + 1;
  next.lobbies = isRecord(value.lobbies) ? value.lobbies : {};
  next.nextLobby =
    Number.isInteger(value.nextLobby) && value.nextLobby > 0 ? value.nextLobby : 1;
  return next;
}

function schedulePersist(delay = PERSIST_DEBOUNCE_MS) {
  if (persistTimer || persistInFlight) {
    return;
  }

  const wait = Math.max(delay, persistRetryAt - Date.now());
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void flushPersist();
  }, Math.max(0, wait));
  persistTimer.unref?.();
}

// Mutations are coalesced into one Supabase write. The in-memory store remains
// authoritative, so player requests never wait for the database round trip.
function persist() {
  persistDirty = true;
  schedulePersist();
}

async function flushPersist() {
  if (persistInFlight) {
    return persistInFlight;
  }

  if (!persistDirty) {
    return;
  }

  persistInFlight = (async () => {
    try {
      while (persistDirty) {
        persistDirty = false;
        const snapshot = JSON.stringify(store);
        const watchdog = setTimeout(() => {
          console.warn('[store] Save is still in progress after 15s.');
        }, 15_000);
        watchdog.unref?.();

        try {
          await database.saveState(snapshot);
        } finally {
          clearTimeout(watchdog);
        }

        persistRetryAt = 0;
        persistFailures = 0;
        lastPersistError = '';
        lastPersistAt = now();

        if (persistDirty) {
          await sleep(PERSIST_DEBOUNCE_MS);
        }
      }
    } catch (error) {
      persistDirty = true;
      persistFailures = Math.min(5, persistFailures + 1);
      persistRetryAt =
        Date.now() + Math.min(30_000, PERSIST_RETRY_MS * 2 ** (persistFailures - 1));
      lastPersistError = error.message || 'Unknown database error.';
      console.error('[store] Could not save data:', lastPersistError);
    } finally {
      persistInFlight = null;

      if (persistDirty) {
        schedulePersist();
      }
    }
  })();

  return persistInFlight;
}

async function persistNow() {
  persistDirty = true;
  schedulePersist(0);

  for (let attempt = 0; attempt < 3 && persistDirty; attempt += 1) {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }

    await flushPersist();

    if (persistDirty) {
      await sleep(250);
    }
  }
}

async function initData() {
  database = await createDatabase({ root: ROOT, env: process.env });
  const raw = await withTimeout(
    database.loadState(),
    20_000,
    'Loading the event state timed out.',
  );

  if (raw) {
    try {
      store = normalizeStore(JSON.parse(raw));
    } catch (error) {
      throw new Error(
        `The saved app_state is invalid JSON. Restore it from a backup before starting. ${error.message}`,
      );
    }
  } else {
    store = createStore();
    await persistNow();
  }

  hostPassword = String(process.env.HOST_PASSWORD || '').trim();

  if (!hostPassword) {
    if (String(process.env.NODE_ENV || '').toLowerCase() !== 'development') {
      throw new Error(
        'HOST_PASSWORD is required outside development. Add it to .env.',
      );
    }

    hostPassword = String(crypto.randomInt(100000, 1000000));
    hostPasswordGenerated = true;
    console.warn('[auth] HOST_PASSWORD is not set; using a temporary host password.');
  }

  if (IS_PRODUCTION && hostPassword.length < 10) {
    throw new Error('HOST_PASSWORD must be at least 10 characters in production.');
  }

  if (IS_PRODUCTION && !String(process.env.HOST_COOKIE_SECRET || '').trim()) {
    throw new Error('HOST_COOKIE_SECRET is required in production. Add it to .env.');
  }

  if (hostPassword === 'change-this-host-password') {
    console.warn('[auth] Change the example HOST_PASSWORD before the event.');
  }

}

function normalizeBooth(value) {
  const booth = String(value ?? '').trim().toUpperCase();
  return BOOTH_PATTERN.test(booth) ? booth : null;
}

function normalizeWord(value) {
  const word = String(value ?? '').trim().toUpperCase();
  return WORD_PATTERN.test(word) ? word : null;
}

function normalizePassWord(value) {
  const word = String(value ?? '').trim().toLowerCase();
  return /^[a-z]{1,24}$/.test(word) ? word : null;
}

function normalizeChallengeWord(value, game = 'wordle') {
  const word = String(value ?? '').trim().toUpperCase();

  if (!CHALLENGE_WORD_PATTERN.test(word)) {
    return null;
  }

  if (normalizeGame(game) === 'wordle') {
    return WORD_PATTERN.test(word) ? word : null;
  }

  return word;
}

function normalizeGame(value) {
  const game = String(value ?? '').toLowerCase();
  return game === 'zip' ||
    game === 'sudoku' ||
    game === 'clownfish' ||
    game === 'lingo' ||
    game === 'crossword'
    ? game
    : 'wordle';
}

function cleanTitle(value, fallback) {
  const title = String(value ?? '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);

  return title || fallback;
}

function upsertPlayer(playerId, playerName) {
  const id = String(playerId ?? '').trim();
  if (!PLAYER_ID_PATTERN.test(id)) {
    return null;
  }

  const timestamp = now();
  const requestedName = sanitizeName(playerName);
  const name = requestedName || `Guest ${id.slice(-4)}`;
  let player = store.players[id];

  if (!player) {
    player = {
      id,
      name,
      createdAt: timestamp,
      lastSeen: timestamp,
    };
    store.players[id] = player;
  } else {
    if (requestedName) {
      player.name = requestedName;
    }
    player.lastSeen = timestamp;
  }

  return player;
}

function cleanPhone(value) {
  const phone = String(value ?? '')
    .replace(/[^\d+()\-\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return phone.replace(/\D/g, '').length >= 5 ? phone : '';
}

function cleanFullName(value) {
  return String(value ?? '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function cleanGmail(value) {
  const email = normalizeEmail(value);
  return isValidEmail(email) ? email : '';
}

function cleanGmailName(value) {
  return String(value ?? '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function normalizeCheckinLocation(value) {
  if (!isRecord(value)) {
    return null;
  }

  const latitude = Number(value.latitude ?? value.lat);
  const longitude = Number(value.longitude ?? value.lng ?? value.lon);
  const accuracy = Number(value.accuracy);

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
    accuracy:
      Number.isFinite(accuracy) && accuracy >= 0
        ? Math.round(Math.min(accuracy, 100000))
        : null,
    source: 'browser',
    at: now(),
  };
}

function requestClientIp(request) {
  const forwarded = String(request.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const candidate =
    request.headers['cf-connecting-ip'] ||
    request.headers['x-real-ip'] ||
    forwarded ||
    request.socket?.remoteAddress ||
    '';

  return String(candidate)
    .replace(/^::ffff:/, '')
    .slice(0, 64);
}

function requestIpLocation(request) {
  const read = (name) => String(request.headers[name] || '').trim();
  const latitude = Number(read('cf-iplatitude'));
  const longitude = Number(read('cf-iplongitude'));

  return {
    city: read('cf-ipcity') || read('x-vercel-ip-city') || null,
    region: read('cf-region') || read('x-vercel-ip-country-region') || null,
    country: read('cf-ipcountry') || read('x-vercel-ip-country') || null,
    latitude: Number.isFinite(latitude) ? latitude : null,
    longitude: Number.isFinite(longitude) ? longitude : null,
    timezone: read('cf-timezone') || null,
    asn: read('cf-asn') || null,
    colo: read('cf-colo') || null,
    source: read('cf-ipcity') ? 'cloudflare' : 'request',
  };
}

function playerPresenceFromRequest(request) {
  return {
    ...requestIpLocation(request),
    ip: requestClientIp(request),
    userAgent: String(request.headers['user-agent'] || '').slice(0, 400),
    at: now(),
  };
}

function recordPlayerPresence(user, request) {
  if (!user?.playerId) {
    return null;
  }

  const player = upsertPlayer(user.playerId, user.name);

  if (!player) {
    return null;
  }

  const presence = playerPresenceFromRequest(request);
  player.email = user.email || player.email || '';
  player.provider = user.provider || player.provider || '';
  player.gmail =
    player.gmail || (player.provider === 'google' ? user.email || '' : '');
  player.gmailName =
    player.gmailName || (player.provider === 'google' ? user.name || '' : '');
  player.passPhrase =
    Array.isArray(user.passPhrase) && user.passPhrase.length === 5
      ? user.passPhrase.slice(0, 5)
      : player.passPhrase || null;
  player.presence = presence;
  player.lastLoginAt = presence.at;
  player.loginCount = (Number.isInteger(player.loginCount) ? player.loginCount : 0) + 1;
  persist();
  return player;
}

function publicPlayerProfile(player) {
  if (!player) {
    return { phone: '', checkin: null };
  }

  return {
    phone: player.phone || '',
    fullName: player.fullName || '',
    gmail: player.gmail || '',
    gmailName: player.gmailName || '',
    checkin: player.checkin || null,
    photo: Boolean(player.checkinPhoto),
  };
}

function registerBooth(boothValue, titleValue, gameValue = 'wordle', lettersValue = 5) {
  const id = normalizeBooth(boothValue);

  if (!id) {
    return null;
  }

  const timestamp = now();
  const existing = store.booths[id];
  const game = normalizeGame(gameValue);

  if (existing) {
    const existingGame = normalizeGame(existing.game);
    const existingLetters = normalizeLetters(existing.letters);
    const requestedLetters = normalizeLetters(lettersValue);

    if (
      existingGame !== game ||
      (game === 'zip' && existingLetters !== requestedLetters)
    ) {
      return { conflict: true, booth: existing };
    }
  }

  const booth = {
    id,
    game,
    letters: game === 'zip' ? normalizeLetters(lettersValue) : 5,
    title: cleanTitle(titleValue, `Pass Hunt ${id}`),
    random: true,
    createdAt: existing?.createdAt || timestamp,
    updatedAt: timestamp,
  };
  store.booths[id] = booth;
  return booth;
}

function normalizeLetters(value) {
  const letters = Number(value);
  return [5, 6, 7].includes(letters) ? letters : 5;
}

function defaultBoothCode(idValue, gameValue, lettersValue = 5) {
  const id = normalizeBooth(idValue);

  if (!id) {
    return null;
  }

  const game = normalizeGame(gameValue);

  if (game === 'zip') {
    return `${id}-Z${normalizeLetters(lettersValue)}`;
  }

  if (game === 'sudoku') {
    return `${id}-S`;
  }

  if (game === 'clownfish') {
    return `${id}-C`;
  }

  if (game === 'lingo') {
    return `${id}-L`;
  }

  return game === 'crossword' ? `${id}-X` : `${id}-W`;
}

function boothCodeFor(booth) {
  if (!booth) {
    return null;
  }

  const custom = String(booth.code ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);

  return custom || defaultBoothCode(booth.id, booth.game, booth.letters);
}

function findBoothByValue(value) {
  const requested = String(value ?? '')
    .trim()
    .toUpperCase();

  if (!requested) {
    return null;
  }

  const boothId = normalizeBooth(requested);

  if (boothId && store.booths[boothId]) {
    return store.booths[boothId];
  }

  for (const booth of Object.values(store.booths)) {
    if (boothCodeFor(booth) === requested) {
      return booth;
    }
  }

  return null;
}

function findLatestAttempt(playerId, booth) {
  for (let index = store.attempts.length - 1; index >= 0; index -= 1) {
    const attempt = store.attempts[index];

    if (attempt.playerId === playerId && attempt.booth === booth) {
      return attempt;
    }
  }

  return null;
}

function findPlayerAttempt(playerId, booth, attemptId) {
  const id = String(attemptId ?? '').trim();

  if (!id) {
    return findLatestAttempt(playerId, booth);
  }

  const attempt = store.attempts.find(
    (candidate) => candidate.id === id && candidate.playerId === playerId,
  );

  return attempt && attempt.booth === booth ? attempt : null;
}

function startAttempt({ playerId, playerName, booth, word, game }) {
  const player = upsertPlayer(playerId, playerName);
  const boothId = normalizeBooth(booth);
  const mode = normalizeGame(game);
  const boothRecord = boothId ? store.booths[boothId] : null;

  if (
    !player ||
    !boothId ||
    !boothRecord ||
    normalizeGame(boothRecord.game) !== mode
  ) {
    return null;
  }

  const wordless =
    mode === 'sudoku' ||
    mode === 'clownfish' ||
    mode === 'lingo' ||
    mode === 'crossword';
  const answer = wordless ? null : normalizeChallengeWord(word, mode);
  const size = mode === 'zip' ? normalizeLetters(boothRecord.letters) : 5;

  if (!wordless && !answer) {
    return null;
  }

  const timestamp = now();

  for (const attempt of store.attempts) {
    if (
      attempt.playerId === player.id &&
      attempt.booth === boothId &&
      attempt.status === 'playing'
    ) {
      attempt.status = 'abandoned';
      attempt.endedAt = timestamp;
    }
  }

  const attempt = {
    id: `A${store.nextAttempt}`,
    playerId: player.id,
    booth: boothId,
    title: boothRecord.title || `Pass Hunt ${boothId}`,
    word: answer,
    game: mode,
    letters: size,
    startedAt: timestamp,
    endedAt: null,
    status: 'playing',
    guesses: [],
    code: null,
    solvedWord: null,
  };

  store.nextAttempt += 1;
  store.attempts.push(attempt);
  return attempt;
}

function evaluateGuess(guess, answer) {
  const result = Array.from({ length: guess.length }, () => 'absent');
  const unmatched = new Map();

  for (let index = 0; index < guess.length; index += 1) {
    if (guess[index] === answer[index]) {
      result[index] = 'correct';
      continue;
    }

    const count = unmatched.get(answer[index]) ?? 0;
    unmatched.set(answer[index], count + 1);
  }

  for (let index = 0; index < guess.length; index += 1) {
    if (result[index] === 'correct') {
      continue;
    }

    const count = unmatched.get(guess[index]) ?? 0;
    if (count > 0) {
      result[index] = 'present';
      unmatched.set(guess[index], count - 1);
    }
  }

  return result;
}

function recordGuess({ playerId, booth, word, attemptId }) {
  const player = upsertPlayer(playerId, '');
  const boothId = normalizeBooth(booth);
  const guess = normalizeWord(word);

  if (!player || !boothId || !guess) {
    return { error: 400 };
  }

  const attempt = findPlayerAttempt(player.id, boothId, attemptId);

  if (
    !attempt ||
    attempt.status !== 'playing' ||
    normalizeGame(attempt.game) !== 'wordle' ||
    !attempt.word
  ) {
    return { error: 409 };
  }

  const result = evaluateGuess(guess, attempt.word);
  const timestamp = now();
  attempt.guesses.push({ word: guess, result, at: timestamp });

  if (guess === attempt.word) {
    attempt.status = 'won';
    attempt.endedAt = timestamp;
  }

  return {
    attempt,
    result,
    status: attempt.status,
    guessCount: attempt.guesses.length,
  };
}

function finishAttempt({
  playerId,
  booth,
  won,
  code,
  tries,
  foundWord,
  attemptId,
  passPhrase,
}) {
  const player = upsertPlayer(playerId, '');
  const boothId = normalizeBooth(booth);

  if (!player || !boothId) {
    return null;
  }

  const attempt = findPlayerAttempt(player.id, boothId, attemptId);
  if (!attempt) {
    return null;
  }

  const timestamp = now();
  const didWin = Boolean(won) || attempt.status === 'won';

  if (didWin) {
    if (!(attempt.status === 'won' && attempt.code)) {
      const submitted = normalizePassWord(code);
      const cleared = store.attempts.find(
        (candidate) =>
          candidate !== attempt &&
          candidate.playerId === player.id &&
          candidate.booth === boothId &&
          candidate.status === 'won' &&
          candidate.code,
      );

      if (cleared) {
        // Replaying a booth that is already on the pass keeps its word.
        attempt.code = cleared.code;
      } else {
        const hasPhrase = Array.isArray(passPhrase) && passPhrase.length === 5;
        const expected = hasPhrase
          ? partyGames?.expectedPassWord(store.attempts, player.id, passPhrase)
          : null;

        if (hasPhrase && expected && submitted !== expected) {
          return {
            error: 409,
            message: 'That Pass Word is not the next one for this player.',
          };
        }

        attempt.code = (hasPhrase ? expected : submitted) || submitted || null;
      }
    }

    attempt.status = 'won';
    attempt.solvedWord =
      normalizeChallengeWord(foundWord, attempt.game) || attempt.solvedWord || null;
  } else {
    attempt.status = 'lost';
    attempt.code = null;
  }

  attempt.endedAt = attempt.endedAt || timestamp;
  const reportedTries = Number.isInteger(tries)
    ? Math.min(Math.max(tries, 1), 9999)
    : 0;
  attempt.reportedTries = Math.max(attempt.guesses.length, reportedTries);

  return attempt;
}

function abandonAttempt({ playerId, booth, attemptId }) {
  const player = upsertPlayer(playerId, '');
  const boothId = normalizeBooth(booth);

  if (!player || !boothId) {
    return null;
  }

  const attempt = findPlayerAttempt(player.id, boothId, attemptId);
  if (attempt?.status === 'playing') {
    attempt.status = 'abandoned';
    attempt.endedAt = now();
  }

  return attempt;
}

function normalizeLobbyCode(value) {
  const code = String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);

  return LOBBY_CODE_PATTERN.test(code) ? code : null;
}

function normalizeLobbyPassPhrase(value) {
  if (!Array.isArray(value) || value.length !== PASS_WORD_COUNT) {
    return null;
  }

  const words = value.map((word) => String(word ?? '').trim().toLowerCase());

  return words.every((word) => /^[a-z]{1,24}$/.test(word)) ? words : null;
}

function lobbyTurnPlayer(lobby) {
  if (!lobby?.members?.length) {
    return null;
  }

  return lobby.members[lobby.turnIndex % lobby.members.length] || null;
}

function findLobbyByCode(value) {
  const code = normalizeLobbyCode(value);
  return code ? store.lobbies[code] || null : null;
}

function sharesLobbyWith(viewerId, playerId) {
  const lobby = findLobbyForPlayer(viewerId);
  return Boolean(lobby?.members.some((member) => member.playerId === playerId));
}

function findLobbyForPlayer(playerId) {
  return (
    Object.values(store.lobbies)
      .filter(
        (lobby) =>
          lobby.status !== 'closed' &&
          Array.isArray(lobby.members) &&
          lobby.members.some((member) => member.playerId === playerId),
      )
      .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)))[0] ||
    null
  );
}

function pruneLobbies() {
  const timestamp = Date.now();

  for (const [code, lobby] of Object.entries(store.lobbies)) {
    if (!lobby || typeof lobby !== 'object') {
      delete store.lobbies[code];
      continue;
    }

    const lastUpdate = Date.parse(lobby.updatedAt || lobby.createdAt || '') || 0;
    const age = timestamp - lastUpdate;
    const expired =
      (lobby.status === 'closed' && age > LOBBY_CLOSED_TTL_MS) ||
      (lobby.status !== 'closed' && age > LOBBY_TTL_MS);

    if (expired) {
      delete store.lobbies[code];
    }
  }
}

function newLobbyCode() {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    let code = '';

    for (let index = 0; index < 6; index += 1) {
      code += LOBBY_CODE_ALPHABET[crypto.randomInt(LOBBY_CODE_ALPHABET.length)];
    }

    if (!store.lobbies[code]) {
      return code;
    }
  }

  return null;
}

function touchLobby(lobby) {
  lobby.updatedAt = now();
  lobby.version = (Number.isInteger(lobby.version) ? lobby.version : 0) + 1;
  return lobby;
}

function playerPictureUrl(playerId) {
  return profileIdFromPlayerId(playerId) ? `/api/players/${playerId}/picture` : '';
}

function profileIdFromPlayerId(playerId) {
  const match = /^P-([A-Za-z0-9_-]{1,36})$/.exec(String(playerId ?? ''));
  return match ? match[1] : null;
}

function publicLobby(lobby, viewerId) {
  const turnPlayer = lobbyTurnPlayer(lobby);
  const leader = lobby.members.find((member) => member.playerId === lobby.leaderId) || null;

  return {
    code: lobby.code,
    name: lobby.name,
    status: lobby.status,
    version: Number.isInteger(lobby.version) ? lobby.version : 0,
    createdAt: lobby.createdAt,
    updatedAt: lobby.updatedAt,
    completedAt: lobby.completedAt || null,
    leaderId: lobby.leaderId,
    leaderName: leader?.name || 'Leader',
    turnPlayerId: turnPlayer?.playerId || null,
    turnPlayerName: turnPlayer?.name || null,
    turnIndex: lobby.turnIndex,
    wordsRequired: PASS_WORD_COUNT,
    members: lobby.members.map((member) => ({
      id: member.playerId,
      name: member.name,
      picture: playerPictureUrl(member.playerId),
      joinedAt: member.joinedAt,
      isLeader: member.playerId === lobby.leaderId,
      isTurn: member.playerId === turnPlayer?.playerId,
    })),
    stage: lobby.stage
      ? {
          booth: lobby.stage.booth,
          title: lobby.stage.title,
          game: normalizeGame(lobby.stage.game),
          letters: normalizeLetters(lobby.stage.letters),
          selectedAt: lobby.stage.selectedAt,
          startedAt: lobby.stage.startedAt || null,
          attempts: Number.isInteger(lobby.stage.attempts) ? lobby.stage.attempts : 0,
        }
      : null,
    game: lobby.game
      ? {
          kind: normalizeGame(lobby.game.kind || lobby.stage?.game),
          state: partyGames
            ? partyGames.partyPublicState(
                normalizeGame(lobby.game.kind || lobby.stage?.game),
                lobby.game.state,
              )
            : lobby.game.state,
          status: lobby.game.status || 'playing',
          version: Number.isInteger(lobby.game.version) ? lobby.game.version : 0,
          startedAt: lobby.game.startedAt || null,
          startedBy: lobby.game.startedBy || null,
          lastMove: lobby.game.lastMove || null,
          remainingMs: Number.isFinite(lobby.game.deadline)
            ? Math.max(0, lobby.game.deadline - Date.now())
            : null,
        }
      : null,
    collected: lobby.collected.map((entry, index) => ({
      slot: index + 1,
      booth: entry.booth,
      title: entry.title,
      code: entry.code,
      completedBy: entry.completedBy,
      completedByName: entry.completedByName || 'Hunter',
      completedAt: entry.completedAt,
      tries: entry.tries ?? 1,
      foundWord: entry.foundWord || null,
    })),
    viewer: {
      id: viewerId,
      isLeader: lobby.leaderId === viewerId,
      isTurn: turnPlayer?.playerId === viewerId,
      isMember: lobby.members.some((member) => member.playerId === viewerId),
    },
  };
}

function createLobby({ playerId, playerName, name, passPhrase, fallbackPassPhrase }) {
  const player = upsertPlayer(playerId, playerName);

  if (!player) {
    return { error: 400, message: 'That player could not be identified.' };
  }

  const words =
    normalizeLobbyPassPhrase(passPhrase) ||
    normalizeLobbyPassPhrase(fallbackPassPhrase);

  if (!words) {
    return {
      error: 400,
      message: 'Save a five-word Pass sentence in your profile before starting a party.',
    };
  }

  pruneLobbies();
  const existing = findLobbyForPlayer(player.id);

  if (existing) {
    return { lobby: existing, existing: true };
  }

  const code = newLobbyCode();

  if (!code) {
    return { error: 503, message: 'Could not create a party code. Try again.' };
  }

  const timestamp = now();
  const lobby = {
    id: `L${store.nextLobby}`,
    code,
    name: cleanTitle(name, `${player.name}'s party`),
    leaderId: player.id,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
    status: 'active',
    members: [
      {
        playerId: player.id,
        name: player.name,
        joinedAt: timestamp,
      },
    ],
    turnIndex: 0,
    stage: null,
    game: null,
    passPhrase: words,
    collected: [],
    completedAt: null,
  };

  store.nextLobby += 1;
  store.lobbies[code] = lobby;
  return { lobby };
}

function lobbyHasStarted(lobby) {
  return Boolean(
    lobby?.stage ||
      lobby?.game ||
      (Array.isArray(lobby?.collected) && lobby.collected.length > 0),
  );
}

function joinLobby({ code, playerId, playerName }) {
  const lobby = findLobbyByCode(code);

  if (!lobby) {
    return { error: 404, message: 'No party matches that code.' };
  }

  if (lobby.status === 'closed') {
    return { error: 410, message: 'That party has ended.' };
  }

  const player = upsertPlayer(playerId, playerName);

  if (!player) {
    return { error: 400, message: 'That player could not be identified.' };
  }

  if (lobby.members.some((member) => member.playerId === player.id)) {
    return { lobby };
  }

  if (lobby.status === 'complete') {
    return { error: 409, message: 'That party has already finished its pass.' };
  }

  if (lobbyHasStarted(lobby)) {
    return {
      error: 409,
      message: 'That party has already started. Ask the leader to create a new party.',
    };
  }

  if (lobby.members.length >= LOBBY_MAX_MEMBERS) {
    return { error: 409, message: 'That party is full.' };
  }

  const other = findLobbyForPlayer(player.id);

  if (other && other.code !== lobby.code) {
    return {
      error: 409,
      message: 'Leave your current party before joining another one.',
    };
  }

  lobby.members.push({
    playerId: player.id,
    name: player.name,
    joinedAt: now(),
  });
  touchLobby(lobby);
  return { lobby };
}

function selectLobbyStage({ code, playerId, booth }) {
  const lobby = findLobbyByCode(code);

  if (!lobby) {
    return { error: 404, message: 'That party could not be found.' };
  }

  if (lobby.status === 'complete') {
    return { error: 409, message: 'This party has already completed its pass.' };
  }

  if (lobby.status !== 'active') {
    return { error: 410, message: 'That party has ended.' };
  }

  const turnPlayer = lobbyTurnPlayer(lobby);

  if (lobby.leaderId !== playerId && turnPlayer?.playerId !== playerId) {
    return {
      error: 403,
      message: 'Only the party leader or the current turn player can choose the next booth.',
    };
  }

  if (lobby.stage) {
    return { error: 409, message: 'This party already has a booth in play.' };
  }

  if (lobby.collected.length >= PASS_WORD_COUNT) {
    return { error: 409, message: 'This party has already collected all five Pass Words.' };
  }

  const boothRecord = findBoothByValue(booth);

  if (!boothRecord) {
    return { error: 404, message: 'That booth is not registered on this server.' };
  }

  if (lobby.collected.some((entry) => entry.booth === boothRecord.id)) {
    return { error: 409, message: 'This party already cleared that booth.' };
  }

  const game = normalizeGame(boothRecord.game);
  lobby.game = null;
  lobby.stage = {
    booth: boothRecord.id,
    title: boothRecord.title || `Pass Hunt ${boothRecord.id}`,
    game,
    letters: game === 'zip' ? normalizeLetters(boothRecord.letters) : 5,
    selectedAt: now(),
    selectedBy: playerId,
    startedAt: null,
    startedBy: null,
    word: null,
    attempts: 0,
  };
  touchLobby(lobby);
  return { lobby };
}

function startLobbyStage({ code, playerId, word, category, gameState }) {
  const lobby = findLobbyByCode(code);

  if (!lobby) {
    return { error: 404, message: 'That party could not be found.' };
  }

  if (lobby.status !== 'active') {
    return { error: 410, message: 'That party is not accepting plays.' };
  }

  if (lobby.leaderId !== playerId) {
    return { error: 403, message: 'Only the party leader can start the shared game.' };
  }

  if (!lobby.stage) {
    return { error: 409, message: 'No booth is selected for this party.' };
  }

  if (lobby.game) {
    return { error: 409, message: 'This party game is already running.' };
  }

  const game = normalizeGame(lobby.stage.game);

  if (!isRecord(gameState) || !['wordle', 'zip', 'crossword', 'clownfish', 'lingo'].includes(game)) {
    return { error: 400, message: 'That party game is not supported.' };
  }

  // The server builds the shared state, so answers never come from a client.
  const state = partyGames?.createPartyState(game, {
    booth: lobby.stage.booth,
    letters: normalizeLetters(lobby.stage.letters),
  });

  if (!state) {
    return { error: 400, message: 'That party game is not supported.' };
  }

  const timestamp = now();
  lobby.stage.word = null;
  lobby.stage.startedAt = lobby.stage.startedAt || timestamp;
  lobby.stage.startedBy = playerId;
  lobby.stage.attempts = (Number.isInteger(lobby.stage.attempts) ? lobby.stage.attempts : 0) + 1;
  lobby.stage.category =
    String(category ?? '')
      .replace(/[<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40) || null;
  lobby.game = {
    kind: game,
    state,
    status: 'playing',
    version: 1,
    startedAt: timestamp,
    startedBy: playerId,
    lastMove: null,
    moves: 0,
    deadline: Date.now() + PARTY_FIRST_TURN_MS,
  };
  touchLobby(lobby);
  return { lobby };
}

function awardLobbyGame(lobby, playerId, turnPlayer, { tries, foundWord }) {
  const alreadyCleared = lobby.collected.some((entry) => entry.booth === lobby.stage.booth);
  let earnedWord = null;

  if (!alreadyCleared) {
    earnedWord = lobby.passPhrase[lobby.collected.length] || null;

    if (!earnedWord) {
      return { error: 409, message: 'This party has no Pass Words left to earn.' };
    }

    const timestamp = now();
    const reportedTries = Number.isInteger(tries)
      ? Math.min(Math.max(tries, 1), 9999)
      : 1;
    const found =
      String(foundWord ?? '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9 _-]/g, '')
        .slice(0, 32) || null;

    lobby.collected.push({
      booth: lobby.stage.booth,
      title: lobby.stage.title,
      code: earnedWord,
      completedBy: playerId,
      completedByName: turnPlayer.name,
      completedAt: timestamp,
      tries: reportedTries,
      foundWord: found,
    });
  }

  const wasCurrentTurn = lobby.members.findIndex(
    (member) => member.playerId === turnPlayer.playerId,
  );
  lobby.stage = null;
  lobby.game = null;

  if (lobby.collected.length >= PASS_WORD_COUNT) {
    lobby.status = 'complete';
    lobby.completedAt = now();
  } else {
    lobby.turnIndex =
      ((wasCurrentTurn >= 0 ? wasCurrentTurn : lobby.turnIndex) + 1) % lobby.members.length;
  }

  touchLobby(lobby);
  return { earnedWord, lobby };
}

function finishLobbyStage({ code, playerId, won, tries, foundWord }) {
  const lobby = findLobbyByCode(code);

  if (!lobby) {
    return { error: 404, message: 'That party could not be found.' };
  }

  if (lobby.status !== 'active') {
    return { error: 410, message: 'That party is not accepting plays.' };
  }

  const turnPlayer = lobbyTurnPlayer(lobby);

  if (!turnPlayer || turnPlayer.playerId !== playerId) {
    return { error: 403, message: 'It is not your turn in this party.' };
  }

  if (!lobby.stage) {
    return { error: 409, message: 'No booth is selected for this party.' };
  }

  if (!lobby.stage.startedAt) {
    return { error: 409, message: 'Start the booth before reporting a result.' };
  }

  if (!won) {
    return { lobby, earnedWord: null };
  }

  return {
    error: 409,
    message: 'The shared game decides the result. Play it through to earn the word.',
  };
}

// Applies a missed 15-second turn in place. Returns true when the lobby changed.
function expirePartyTurn(lobby) {
  if (!partyGames || !partyGames.isPartyTurnExpired(lobby)) {
    return false;
  }

  const kind = normalizeGame(lobby.game.kind || lobby.stage?.game);
  const result = partyGames.applyPartyTimeout(kind, lobby.game.state);
  const turnPlayer = lobbyTurnPlayer(lobby);

  lobby.game.state = result.state;
  lobby.game.status = result.status === 'won' ? 'won' : 'playing';
  lobby.game.version =
    (Number.isInteger(lobby.game.version) ? lobby.game.version : 0) + 1;
  lobby.game.moves = (Number.isInteger(lobby.game.moves) ? lobby.game.moves : 0) + 1;
  lobby.game.lastMove = { playerId: null, name: 'Time', at: now() };
  lobby.game.deadline = Date.now() + PARTY_TURN_MS;

  if (lobby.members.length) {
    const index = lobby.members.findIndex(
      (member) => member.playerId === turnPlayer?.playerId,
    );
    lobby.turnIndex = ((index >= 0 ? index : lobby.turnIndex) + 1) % lobby.members.length;
  }

  touchLobby(lobby);
  return true;
}

function moveLobbyGame({ code, playerId, version, state, move, status, tries, foundWord }) {
  const lobby = findLobbyByCode(code);

  if (!lobby) {
    return { error: 404, message: 'That party could not be found.' };
  }

  if (lobby.status !== 'active') {
    return { error: 410, message: 'That party is not accepting plays.' };
  }

  if (expirePartyTurn(lobby)) {
    return { lobby, status: 'playing', earnedWord: null };
  }

  const turnPlayer = lobbyTurnPlayer(lobby);

  if (!turnPlayer || turnPlayer.playerId !== playerId) {
    return { error: 403, message: 'It is not your turn in this party.' };
  }

  if (!lobby.stage || !lobby.game) {
    return { error: 409, message: 'No shared party game is running.' };
  }

  if (Number(version) !== Number(lobby.game.version)) {
    return { error: 409, message: 'The party game moved on. Refreshing your board.' };
  }

  const kind = normalizeGame(lobby.game.kind || lobby.stage.game);
  const adjudication = isRecord(move)
    ? partyGames.applyPartyMove(kind, lobby.game.state, move, {
        deadline: lobby.game.deadline,
      })
    : isRecord(state)
      ? partyGames.validatePartyState(kind, lobby.game.state, state)
      : { error: 'The shared game move is missing.' };

  if (adjudication.error) {
    return { error: 409, message: adjudication.error };
  }

  if (adjudication.holdTurn) {
    lobby.game.state = adjudication.state;
    lobby.game.status = 'playing';
    lobby.game.version =
      (Number.isInteger(lobby.game.version) ? lobby.game.version : 0) + 1;
    lobby.game.lastMove = {
      playerId,
      name: turnPlayer.name,
      at: now(),
    };
    lobby.game.deadline = Date.now() + PARTY_TURN_MS;
    touchLobby(lobby);
    return { lobby, status: 'playing', earnedWord: null };
  }

  const nextState = adjudication.state;
  const nextStatus = adjudication.status === 'won' ? 'won' : 'playing';

  lobby.game.state = nextState;
  lobby.game.status = nextStatus;
  lobby.game.version =
    (Number.isInteger(lobby.game.version) ? lobby.game.version : 0) + 1;
  lobby.game.moves = (Number.isInteger(lobby.game.moves) ? lobby.game.moves : 0) + 1;
  lobby.game.lastMove = {
    playerId,
    name: turnPlayer.name,
    at: now(),
  };
  lobby.game.deadline =
    nextStatus === 'playing' ? Date.now() + PARTY_TURN_MS : null;

  if (nextStatus === 'won') {
    return awardLobbyGame(lobby, playerId, turnPlayer, {
      tries: partyGames.partyTries(lobby.game),
      foundWord: adjudication.foundWord ?? null,
    });
  }

  const currentIndex = lobby.members.findIndex(
    (member) => member.playerId === turnPlayer.playerId,
  );

  lobby.turnIndex =
    ((currentIndex >= 0 ? currentIndex : lobby.turnIndex) + 1) % lobby.members.length;
  touchLobby(lobby);
  return { lobby, status: nextStatus, earnedWord: null };
}

function passLobbyTurn({ code, playerId }) {
  const lobby = findLobbyByCode(code);

  if (!lobby) {
    return { error: 404, message: 'That party could not be found.' };
  }

  if (lobby.status !== 'active') {
    return { error: 410, message: 'That party is not accepting plays.' };
  }

  const turnPlayer = lobbyTurnPlayer(lobby);

  if (lobby.leaderId !== playerId && turnPlayer?.playerId !== playerId) {
    return {
      error: 403,
      message: 'Only the party leader or the current turn player can pass the turn.',
    };
  }

  if (!lobby.stage) {
    return { error: 409, message: 'There is no booth in play to pass.' };
  }

  const hadGame = Boolean(lobby.game);
  lobby.game = null;

  if (hadGame) {
    lobby.stage.startedAt = null;
    lobby.stage.startedBy = null;
    lobby.stage.word = null;
    lobby.stage.category = null;
  } else {
    lobby.stage = null;
  }

  if (lobby.members.length) {
    lobby.turnIndex = (lobby.turnIndex + 1) % lobby.members.length;
  }

  touchLobby(lobby);
  return { lobby };
}

function leaveLobby({ code, playerId }) {
  const lobby = findLobbyByCode(code);

  if (!lobby) {
    return { error: 404, message: 'That party could not be found.' };
  }

  const memberIndex = lobby.members.findIndex((member) => member.playerId === playerId);

  if (memberIndex < 0) {
    return { error: 403, message: 'You are not a member of that party.' };
  }

  const currentTurn = lobbyTurnPlayer(lobby);
  const wasTurnPlayer = currentTurn?.playerId === playerId;
  lobby.members.splice(memberIndex, 1);
  lobby.game = null;

  if (!lobby.members.length) {
    lobby.status = 'closed';
    lobby.closedAt = now();
    lobby.stage = null;
    touchLobby(lobby);
    return { lobby, closed: true };
  }

  if (lobby.leaderId === playerId) {
    lobby.leaderId = lobby.members[0].playerId;
  }

  if (wasTurnPlayer) {
    lobby.stage = null;
    lobby.turnIndex = memberIndex % lobby.members.length;
  } else if (currentTurn) {
    const nextIndex = lobby.members.findIndex(
      (member) => member.playerId === currentTurn.playerId,
    );
    lobby.turnIndex = nextIndex >= 0 ? nextIndex : lobby.turnIndex % lobby.members.length;
  }

  touchLobby(lobby);
  return { lobby };
}

function closeLobby({ code, playerId }) {
  const lobby = findLobbyByCode(code);

  if (!lobby) {
    return { error: 404, message: 'That party could not be found.' };
  }

  if (lobby.leaderId !== playerId) {
    return { error: 403, message: 'Only the party leader can close the party.' };
  }

  lobby.status = 'closed';
  lobby.closedAt = now();
  lobby.stage = null;
  lobby.game = null;
  touchLobby(lobby);
  return { lobby, closed: true };
}

function currentLobbyForPlayer(playerId) {
  pruneLobbies();
  return findLobbyForPlayer(playerId);
}

function attemptDuration(attempt) {
  if (!attempt?.startedAt) {
    return 0;
  }

  const end = attempt.endedAt ? Date.parse(attempt.endedAt) : Date.now();
  const start = Date.parse(attempt.startedAt);
  return Number.isFinite(end) && Number.isFinite(start) ? Math.max(0, end - start) : 0;
}

function attemptTries(attempt) {
  const guesses = Array.isArray(attempt?.guesses) ? attempt.guesses.length : 0;
  const reported = Number.isInteger(attempt?.reportedTries) ? attempt.reportedTries : 0;
  return Math.max(guesses, reported);
}

function betterWin(candidate, current) {
  if (!current) {
    return true;
  }

  const candidateTries = attemptTries(candidate);
  const currentTries = attemptTries(current);

  if (candidateTries !== currentTries) {
    return candidateTries < currentTries;
  }

  const candidateDuration = attemptDuration(candidate);
  const currentDuration = attemptDuration(current);

  if (candidateDuration !== currentDuration) {
    return candidateDuration < currentDuration;
  }

  return String(candidate.endedAt).localeCompare(String(current.endedAt)) < 0;
}

function answerEntries(attempt) {
  const game = normalizeGame(attempt.game);

  if (game === 'sudoku') {
    if (attempt.status !== 'won') {
      return [];
    }

    return [
      {
        word: 'SUDOKU',
        result: Array.from({ length: 6 }, () => 'correct'),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
        sudoku: true,
      },
    ];
  }

  if (game === 'zip') {
    if (attempt.status !== 'won' || !attempt.solvedWord) {
      return [];
    }

    return [
      {
        word: attempt.solvedWord,
        result: Array.from({ length: attempt.solvedWord.length }, () => 'correct'),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
      },
    ];
  }

  if (game === 'clownfish') {
    if (attempt.status !== 'won') {
      return [];
    }

    return [
      {
        word: 'CLOWNFISH',
        result: Array.from({ length: 9 }, () => 'correct'),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
        clownfish: true,
      },
    ];
  }

  if (game === 'lingo') {
    if (attempt.status !== 'won') {
      return [];
    }

    return [
      {
        word: 'LINGO',
        result: Array.from({ length: 5 }, () => 'correct'),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
        lingo: true,
      },
    ];
  }

  if (game === 'crossword') {
    if (attempt.status !== 'won') {
      return [];
    }

    return [
      {
        word: 'CROSSWORD',
        result: Array.from({ length: 9 }, () => 'correct'),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
        crossword: true,
      },
    ];
  }

  return (attempt.guesses ?? []).map((guess) => ({
    word: guess.word,
    result: guess.result,
    at: guess.at,
    won: guess.word === attempt.word,
  }));
}

function calculatePlayerRisk(attempts) {
  const nowMs = Date.now();
  const recentStarts = attempts.filter((attempt) => {
    const at = Date.parse(attempt.startedAt || attempt.endedAt || '');
    return Number.isFinite(at) && nowMs - at < 60 * 1000;
  }).length;
  let recentGuesses = 0;

  for (const attempt of attempts) {
    for (const guess of attempt.guesses || []) {
      const at = Date.parse(guess.at || '');
      if (Number.isFinite(at) && nowMs - at < 60 * 1000) {
        recentGuesses += 1;
      }
    }
  }

  const fastWins = attempts.filter(
    (attempt) => attempt.status === 'won' && attemptDuration(attempt) < 2000,
  ).length;
  const flags = [];

  if (recentStarts >= 8) flags.push('rapid stage starts');
  if (recentGuesses >= 60) flags.push('rapid guesses');
  if (fastWins >= 3) flags.push('instant clears');
  if (attempts.length >= 80) flags.push('high volume');

  const score = Math.min(
    10,
    Math.round(
      Math.min(recentStarts, 12) * 0.5 +
        Math.min(recentGuesses, 100) * 0.04 +
        Math.min(fastWins, 5) * 0.8 +
        (attempts.length >= 80 ? 2 : 0),
    ),
  );

  return { score, flags, recentStarts, recentGuesses, fastWins };
}

function buildDashboard() {
  const players = Object.values(store.players);
  const checkpoints = Object.values(store.booths);
  const totalCheckpoints = checkpoints.length;
  const attemptsByPlayer = new Map();
  const attemptsByBooth = new Map();

  for (const attempt of store.attempts) {
    if (!attemptsByPlayer.has(attempt.playerId)) {
      attemptsByPlayer.set(attempt.playerId, []);
    }
    attemptsByPlayer.get(attempt.playerId).push(attempt);

    if (!attemptsByBooth.has(attempt.booth)) {
      attemptsByBooth.set(attempt.booth, []);
    }
    attemptsByBooth.get(attempt.booth).push(attempt);
  }

  const partyMemberships = new Map();

  for (const lobby of Object.values(store.lobbies)) {
    for (const member of lobby.members ?? []) {
      if (!partyMemberships.has(member.playerId)) {
        partyMemberships.set(member.playerId, []);
      }

      partyMemberships.get(member.playerId).push({
        code: lobby.code,
        name: lobby.name,
        status: lobby.status,
        collected: lobby.collected?.length ?? 0,
        completedAt: lobby.completedAt || null,
      });
    }
  }

  const playerRows = players.map((player) => {
    const attempts = attemptsByPlayer.get(player.id) ?? [];
    const wins = new Map();
    const checkpointResults = {};

    for (const attempt of attempts) {
      const existingResult = checkpointResults[attempt.booth];

      if (
        !existingResult ||
        (attempt.status === 'won' && existingResult.status !== 'won') ||
        (attempt.status === existingResult.status &&
          String(attempt.endedAt).localeCompare(String(existingResult.endedAt)) > 0)
      ) {
        checkpointResults[attempt.booth] = {
          status: attempt.status,
          tries: attemptTries(attempt),
          code: attempt.code,
          durationMs: attemptDuration(attempt),
          endedAt: attempt.endedAt,
        };
      }

      if (attempt.status === 'won' && betterWin(attempt, wins.get(attempt.booth))) {
        wins.set(attempt.booth, attempt);
      }
    }

    const seals = wins.size;
    let totalTries = 0;
    let totalTimeMs = 0;

    for (const attempt of wins.values()) {
      totalTries += attemptTries(attempt);
      totalTimeMs += attemptDuration(attempt);
    }

    const codes = Object.fromEntries(
      [...wins]
        .filter(([, attempt]) => attempt.code)
        .map(([booth, attempt]) => [booth, attempt.code]),
    );
    const passWords = Object.keys(codes).length;
    const hasPass = passWords >= PASS_WORD_COUNT;
    const lastAttemptAt = attempts.reduce(
      (latest, attempt) => (attempt.endedAt && attempt.endedAt > latest ? attempt.endedAt : latest),
      '',
    );
    const lastWinAt = [...wins.values()].reduce(
      (latest, attempt) => (attempt.endedAt && attempt.endedAt > latest ? attempt.endedAt : latest),
      '',
    );
    const memberships = partyMemberships.get(player.id) ?? [];
    const passPhrase =
      Array.isArray(player.passPhrase) && player.passPhrase.length === 5
        ? player.passPhrase.slice(0, 5)
        : null;

    return {
      id: player.id,
      name: player.name,
      email: player.email || '',
      fullName: player.fullName || '',
      gmail: player.gmail || '',
      gmailName: player.gmailName || '',
      phone: player.phone || '',
      provider: player.provider || '',
      createdAt: player.createdAt,
      lastSeen: [player.lastSeen, lastAttemptAt].filter(Boolean).sort().at(-1) || player.lastSeen,
      lastLoginAt: player.lastLoginAt || null,
      loginCount: Number.isInteger(player.loginCount) ? player.loginCount : 0,
      presence: player.presence || null,
      checkin: player.checkin || null,
      checkinAt: player.checkinAt || null,
      hasPhoto: Boolean(player.checkinPhoto),
      checkinPhotoAt: player.checkinPhotoAt || null,
      modes: {
        solo: attempts.length > 0,
        party: memberships.length > 0,
      },
      risk: calculatePlayerRisk(attempts),
      blocked: Boolean(player.blockedAt),
      blockedReason: player.blockedReason || '',
      blockedAt: player.blockedAt || null,
      partyMemberships: memberships,
      attempts: attempts.length,
      seals,
      totalTries,
      totalTimeMs,
      progress: Math.min(
        100,
        Math.round((Math.min(passWords, PASS_WORD_COUNT) / PASS_WORD_COUNT) * 100),
      ),
      passWords,
      hasPass,
      checkpointResults,
      codes,
      soloCertificate:
        hasPass && (passPhrase || Object.keys(codes).length >= PASS_WORD_COUNT)
          ? {
              words: passPhrase || Object.values(codes).slice(0, PASS_WORD_COUNT),
              completedAt: lastWinAt || player.lastSeen || player.createdAt,
              stages: Object.entries(codes)
                .slice(0, PASS_WORD_COUNT)
                .map(([booth, code]) => ({ id: booth, code })),
            }
          : null,
    };
  });

  playerRows.sort((left, right) => {
    if (left.hasPass !== right.hasPass) {
      return left.hasPass ? -1 : 1;
    }

    if (left.seals !== right.seals) {
      return right.seals - left.seals;
    }

    if (left.totalTries !== right.totalTries) {
      return left.totalTries - right.totalTries;
    }

    if (left.totalTimeMs !== right.totalTimeMs) {
      return left.totalTimeMs - right.totalTimeMs;
    }

    return left.name.localeCompare(right.name);
  });

  const leaderboard = playerRows
    .filter((player) => player.attempts > 0)
    .map((player, index) => ({ ...player, rank: index + 1 }));

  const checkpointRows = checkpoints.map((booth) => {
    const attempts = attemptsByBooth.get(booth.id) ?? [];
    const playerIds = new Set(attempts.map((attempt) => attempt.playerId));
    const winsByPlayer = new Map();

    for (const attempt of attempts) {
      if (attempt.status === 'won' && betterWin(attempt, winsByPlayer.get(attempt.playerId))) {
        winsByPlayer.set(attempt.playerId, attempt);
      }
    }

    const checkpointLeaderboard = [...winsByPlayer]
      .map(([playerId, attempt]) => ({
        playerId,
        name: store.players[playerId]?.name ?? 'Guest',
        tries: attemptTries(attempt),
        durationMs: attemptDuration(attempt),
        endedAt: attempt.endedAt,
      }))
      .sort((left, right) => {
        if (left.tries !== right.tries) {
          return left.tries - right.tries;
        }

        if (left.durationMs !== right.durationMs) {
          return left.durationMs - right.durationMs;
        }

        return String(left.endedAt).localeCompare(String(right.endedAt));
      })
      .slice(0, 10);

    const recentAnswers = [];

    for (const attempt of attempts) {
      for (const answer of answerEntries(attempt)) {
        recentAnswers.push({
          playerId: attempt.playerId,
          playerName: store.players[attempt.playerId]?.name ?? 'Guest',
          word: answer.word,
          result: answer.result,
          at: answer.at,
          won: answer.won,
          sudoku: Boolean(answer.sudoku),
          clownfish: Boolean(answer.clownfish),
          lingo: Boolean(answer.lingo),
          crossword: Boolean(answer.crossword),
          attemptStatus: attempt.status,
        });
      }
    }

    recentAnswers.sort((left, right) => String(right.at).localeCompare(String(left.at)));

    return {
      id: booth.id,
      title: booth.title,
      word: booth.word || null,
      game: normalizeGame(booth.game),
      letters: normalizeLetters(booth.letters),
      players: playerIds.size,
      clears: winsByPlayer.size,
      attempts: attempts.length,
      leaderboard: checkpointLeaderboard,
      recentAnswers: recentAnswers.slice(0, 10),
    };
  });

  const activity = [];

  for (const attempt of store.attempts) {
    for (const answer of answerEntries(attempt)) {
      activity.push({
        playerId: attempt.playerId,
        playerName: store.players[attempt.playerId]?.name ?? 'Guest',
        booth: attempt.booth,
        title: store.booths[attempt.booth]?.title ?? attempt.title,
        word: answer.word,
        result: answer.result,
        at: answer.at,
        won: answer.won,
        sudoku: Boolean(answer.sudoku),
        clownfish: Boolean(answer.clownfish),
        lingo: Boolean(answer.lingo),
        crossword: Boolean(answer.crossword),
        attemptStatus: attempt.status,
        game: normalizeGame(attempt.game),
      });
    }
  }

  activity.sort((left, right) => String(right.at).localeCompare(String(left.at)));

  const clearCount = playerRows.reduce((total, player) => total + player.seals, 0);
  const partyCompletions = Object.values(store.lobbies)
    .filter(
      (lobby) =>
        lobby.completedAt &&
        Array.isArray(lobby.collected) &&
        lobby.collected.length >= PASS_WORD_COUNT,
    )
    .map((lobby) => ({
      code: lobby.code,
      name: lobby.name,
      status: lobby.status,
      completedAt: lobby.completedAt,
      leaderName:
        lobby.members.find((member) => member.playerId === lobby.leaderId)?.name || 'Leader',
      words: lobby.collected.map((entry) => entry.code),
      collected: lobby.collected.map((entry) => ({
        booth: entry.booth,
        title: entry.title,
        code: entry.code,
        completedByName: entry.completedByName || 'Hunter',
        completedAt: entry.completedAt,
      })),
      members: lobby.members.map((member) => ({
        id: member.playerId,
        name: member.name,
      })),
    }))
    .sort((left, right) => String(right.completedAt).localeCompare(String(left.completedAt)));

  const lobbies = Object.values(store.lobbies)
    .filter((lobby) => lobby.status === 'active')
    .map((lobby) => ({
      code: lobby.code,
      name: lobby.name,
      leaderName:
        lobby.members.find((member) => member.playerId === lobby.leaderId)?.name || 'Leader',
      turnPlayerName: lobbyTurnPlayer(lobby)?.name || null,
      members: lobby.members.length,
      collected: lobby.collected.length,
      wordsRequired: PASS_WORD_COUNT,
      stage: lobby.stage
        ? {
            booth: lobby.stage.booth,
            title: lobby.stage.title,
            game: normalizeGame(lobby.stage.game),
          }
        : null,
      updatedAt: lobby.updatedAt,
    }))
    .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));

  return {
    generatedAt: now(),
    storage: database?.kind || 'unknown',
    storageTarget: database?.describe?.() || null,
    storageHealthy: !lastPersistError,
    lastSaveError: lastPersistError || null,
    lastSavedAt: lastPersistAt,
    pendingSave: persistDirty,
    saveInFlight: Boolean(persistInFlight),
    totals: {
      players: players.length,
      activePlayers: leaderboard.length,
      soloPlayers: playerRows.filter((player) => player.modes.solo).length,
      partyPlayers: playerRows.filter((player) => player.modes.party).length,
      checkpoints: totalCheckpoints,
      clears: clearCount,
      fullPasses: playerRows.filter((player) => player.hasPass).length,
      partyCompletions: partyCompletions.length,
      answers: activity.length,
      lobbies: lobbies.length,
    },
    totalCheckpoints,
    passWordsRequired: PASS_WORD_COUNT,
    lobbies,
    partyCompletions,
    leaderboard,
    players: playerRows,
    checkpoints: checkpointRows,
    activity: activity.slice(0, 80),
  };
}

function passwordMatches(candidate) {
  const left = crypto.createHash('sha256').update(String(candidate)).digest();
  const right = crypto.createHash('sha256').update(String(hostPassword)).digest();
  return crypto.timingSafeEqual(left, right);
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
      // Ignore malformed cookie encoding instead of failing the request.
      cookies[name] = value;
    }
  }

  return cookies;
}

function sessionTokenFromRequest(request) {
  return parseCookies(request.headers.cookie).ph_host;
}

function pruneHostSessions() {
  const timestamp = Date.now();

  for (const [token, expiresAt] of sessions) {
    if (expiresAt <= timestamp) {
      sessions.delete(token);
    }
  }
}

function isHostAuthenticated(request) {
  const token = sessionTokenFromRequest(request);

  if (!token) {
    return false;
  }

  const expiresAt = sessions.get(token);

  if (!expiresAt || expiresAt <= Date.now()) {
    sessions.delete(token);
    return false;
  }

  return true;
}

function isPrivateAddress(address) {
  const value = String(address || '').replace(/^::ffff:/i, '');

  if (!net.isIP(value)) {
    return false;
  }

  return (
    value === '127.0.0.1' ||
    value === '::1' ||
    value.startsWith('10.') ||
    /^192\.168\./.test(value) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(value) ||
    /^f[cd][0-9a-f]{2}:/i.test(value)
  );
}

function clientAddress(request) {
  const socketAddress = request.socket.remoteAddress || 'unknown';

  // cPanel/Passenger connects through localhost. Use the proxy's forwarded
  // address only for private/loopback sockets so direct clients cannot spoof
  // it. Read the rightmost entry: that is the address appended by the trusted
  // proxy, while anything to its left may be client-supplied.
  if (isPrivateAddress(socketAddress)) {
    const chain = String(request.headers['x-forwarded-for'] || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const forwarded = chain[chain.length - 1] || '';

    if (net.isIP(forwarded)) {
      return forwarded;
    }
  }

  return socketAddress;
}

function loginIsBlocked(address) {
  const record = loginFailures.get(address);

  if (!record) {
    return false;
  }

  if (record.resetAt <= Date.now()) {
    loginFailures.delete(address);
    return false;
  }

  return record.count >= 8;
}

function recordLoginFailure(address) {
  const current = loginFailures.get(address);

  if (!current || current.resetAt <= Date.now()) {
    loginFailures.set(address, { count: 1, resetAt: Date.now() + 10 * 60 * 1000 });
    return;
  }

  current.count += 1;
}

function lobbyJoinBlocked(playerId) {
  const record = lobbyJoinFailures.get(playerId);

  if (!record) {
    return false;
  }

  if (record.resetAt <= Date.now()) {
    lobbyJoinFailures.delete(playerId);
    return false;
  }

  return record.count >= LOBBY_JOIN_MAX_FAILURES;
}

function recordLobbyJoinFailure(playerId) {
  const current = lobbyJoinFailures.get(playerId);

  if (!current || current.resetAt <= Date.now()) {
    lobbyJoinFailures.set(playerId, {
      count: 1,
      resetAt: Date.now() + LOBBY_JOIN_WINDOW_MS,
    });
    return;
  }

  current.count += 1;
}

function requestIsSecure(request) {
  if (COOKIE_SECURE_SETTING !== null) {
    return COOKIE_SECURE_SETTING;
  }

  const forwarded = String(request.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return (
    forwarded === 'https' ||
    Boolean(request.socket.encrypted) ||
    IS_PRODUCTION
  );
}

function sessionCookie(request, name, token, maxAgeSeconds) {
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
  ];

  if (requestIsSecure(request)) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

function playerSessionToken(request) {
  return parseCookies(request.headers.cookie)[PLAYER_COOKIE] || '';
}

const playerAuthCache = new Map();

function bearerToken(request) {
  const header = String(request.headers.authorization || '').trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function profilePictureFromSupabaseUser(user) {
  const metadata = user?.user_metadata || {};
  return safeGooglePicture(metadata.avatar_url || metadata.picture || '');
}

function profileNameFromSupabaseUser(user) {
  const metadata = user?.user_metadata || {};
  const requested = sanitizeName(
    metadata.name || metadata.full_name || metadata.display_name || '',
  );

  if (requested) {
    return requested;
  }

  const email = normalizeEmail(user?.email || '');
  const local = email ? sanitizeName(email.split('@')[0].replace(/[._-]+/g, ' ')) : '';
  return local || 'Hunter';
}

function playerIdForSupabase(userId) {
  const clean = String(userId || '').replace(/[^A-Za-z0-9_-]/g, '');
  return `P-${clean}`.slice(0, 40);
}

function profileToUser(profile) {
  if (!profile) {
    return null;
  }

  return {
    id: profile.id,
    playerId: profile.player_id,
    name: profile.name,
    email: profile.email || '',
    picture: profile.picture || '',
    provider: profile.provider === 'google' ? 'google' : 'manual',
    passPhrase: Array.isArray(profile.pass_phrase) ? profile.pass_phrase.slice(0, 5) : null,
  };
}

async function ensureProfile(authUser) {
  const existing = await database.getProfile(authUser.id);
  const rawEmail = normalizeEmail(authUser.email || '');
  const email = isValidEmail(rawEmail) ? rawEmail : '';
  const provider = authUser.app_metadata?.provider === 'google' ? 'google' : 'manual';
  const picture = profilePictureFromSupabaseUser(authUser);
  const name = existing?.name || profileNameFromSupabaseUser(authUser);
  const nowIso = now();

  const profile = {
    id: authUser.id,
    player_id: existing?.player_id || playerIdForSupabase(authUser.id),
    name,
    email: email || existing?.email || '',
    provider: existing?.provider || provider,
    picture: existing?.picture || picture || null,
    pass_phrase: Array.isArray(existing?.pass_phrase) ? existing.pass_phrase : null,
    created_at: existing?.created_at || nowIso,
    last_login: nowIso,
  };

  const needsWrite =
    !existing ||
    existing.email !== profile.email ||
    existing.provider !== profile.provider ||
    existing.name !== profile.name ||
    (existing.picture || null) !== profile.picture;

  const saved = needsWrite ? await database.upsertProfile(profile) : existing;
  return profileToUser(saved);
}

async function getPlayerUser(request) {
  const token = bearerToken(request);

  if (!token) {
    return null;
  }

  const cacheKey = hashToken(token);
  const cached = playerAuthCache.get(cacheKey);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  let user;

  try {
    user = await withTimeout(
      playerAuthLimiter(async () => {
        const { data, error } = await database.client.auth.getUser(token);

        if (error || !data?.user) {
          return null;
        }

        return ensureProfile(data.user);
      }),
      10_000,
      'The sign-in service timed out.',
    );
  } catch (error) {
    console.error('[auth] Sign-in service check failed:', error.message);
    const unavailable = new Error('Sign-in is temporarily unavailable. Try again shortly.');
    unavailable.statusCode = 503;
    throw unavailable;
  }

  if (!user) {
    playerAuthCache.delete(cacheKey);
    return null;
  }

  playerAuthCache.set(cacheKey, {
    user,
    expiresAt: Date.now() + PLAYER_AUTH_CACHE_MS * (0.9 + Math.random() * 0.2),
  });
  return user;
}

async function requirePlayer(request, response) {
  const user = await getPlayerUser(request);

  if (!user) {
    sendJson(response, 401, { error: 'Please sign in first.' });
    return null;
  }

  const player = store.players[user.playerId];

  if (player?.blockedAt) {
    sendJson(response, 403, {
      error: 'This account has been suspended by the host. Contact event staff.',
    });
    return null;
  }

  return user;
}

function publicUser(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.playerId,
    name: user.name,
    email: user.email,
    picture: user.picture,
    source: user.provider === 'google' ? 'google' : 'manual',
    passPhrase: user.passPhrase,
  };
}

function playerProgress(playerId) {
  const stages = {};

  for (const attempt of store.attempts) {
    if (
      attempt.playerId !== playerId ||
      attempt.status !== 'won' ||
      typeof attempt.code !== 'string' ||
      !attempt.code
    ) {
      continue;
    }

    if (!stages[attempt.booth]) {
      stages[attempt.booth] = {
        id: attempt.booth,
        title: attempt.title,
        code: attempt.code,
        completedAt: attempt.endedAt || attempt.startedAt,
      };
    }
  }

  return { stages, verified: false };
}

function requestOriginAllowed(request) {
  if (String(request.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
    return false;
  }

  const origin = String(request.headers.origin || '').trim();

  if (!origin) {
    return true;
  }

  const host = String(
    request.headers['x-forwarded-host'] || request.headers.host || '',
  ).trim();

  if (!host) {
    return false;
  }

  return origin === `https://${host}` || origin === `http://${host}`;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];

    const fail = (message, statusCode = 400) => {
      if (settled) {
        return;
      }

      settled = true;
      const error = new Error(message);
      error.statusCode = statusCode;
      reject(error);
    };

    request.on('data', (chunk) => {
      if (settled) {
        return;
      }

      size += chunk.length;

      if (size > MAX_BODY) {
        fail('Request body is too large.', 413);
        request.resume();
        return;
      }

      chunks.push(chunk);
    });

    request.on('end', () => {
      if (settled) {
        return;
      }

      settled = true;

      if (!chunks.length) {
        resolve({});
        return;
      }

      let parsed;

      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        const error = new Error('Invalid JSON body.');
        error.statusCode = 400;
        reject(error);
        return;
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        const error = new Error('Request body must be a JSON object.');
        error.statusCode = 400;
        reject(error);
        return;
      }

      resolve(parsed);
    });

    request.on('aborted', () => fail('Request was aborted.', 400));
    request.on('error', () => fail('Request failed while reading the body.', 400));
  });
}

function sendJson(response, statusCode, payload, headers = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(body);
}

function sendEmpty(response, statusCode, headers = {}) {
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end();
}

function getSupabasePublicConfig() {
  return {
    url: String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '')
      .trim()
      .replace(/\/+$/, ''),
    anonKey: String(
      process.env.SUPABASE_ANON_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        '',
    ).trim(),
  };
}

let cachedBuild = { at: 0, id: '' };

async function getBuildId() {
  if (Date.now() - cachedBuild.at < 5000) {
    return cachedBuild.id;
  }

  const files = ['index.html', 'host.html', 'css/styles.css', 'css/host.css', 'server.js'];

  for (const directory of ['js', 'js/vendor', 'lib']) {
    try {
      const entries = await fsp.readdir(path.join(ROOT, directory), { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith('.js')) {
          files.push(`${directory}/${entry.name}`);
        }
      }
    } catch {
      // The core files still produce a useful build id.
    }
  }

  const hash = crypto.createHash('sha1');

  for (const relative of files.sort()) {
    try {
      const stats = await fsp.stat(path.join(ROOT, relative));
      hash.update(`${relative}:${stats.size}:${stats.mtimeMs};`);
    } catch {
      // Ignore a file that disappeared between deployment steps.
    }
  }

  const id = hash.digest('hex').slice(0, 12);
  cachedBuild = { at: Date.now(), id };
  return id;
}

async function listMusicTracks() {
  const tracks = [];

  async function walk(directory) {
    let entries;

    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const filePath = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        await walk(filePath);
        continue;
      }

      if (!entry.isFile() || !AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        continue;
      }

      const relative = path.relative(ROOT, filePath).split(path.sep).join('/');
      const encoded = relative.split('/').map(encodeURIComponent).join('/');

      tracks.push({
        id: relative,
        name: entry.name,
        url: `/${encoded}`,
        default: entry.name.toLowerCase() === 'megalovania.mp3',
      });
    }
  }

  await walk(path.join(ROOT, 'assets'));

  tracks.sort(
    (left, right) =>
      Number(right.default) - Number(left.default) || left.name.localeCompare(right.name),
  );

  return tracks;
}

function safeGooglePicture(value) {
  const picture = String(value ?? '').trim();
  return /^https:\/\//i.test(picture) && picture.length <= 2000 ? picture : '';
}

function isProfilePicture(value) {
  const picture = String(value ?? '');
  return (
    picture.length > 0 &&
    picture.length <= MAX_PICTURE_LENGTH &&
    /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(picture)
  );
}

async function handleAuthMe(request, response) {
  const user = await getPlayerUser(request);

  if (!user) {
    sendJson(response, 200, { authenticated: false });
    return;
  }

  const existing = store.players[user.playerId];

  if (existing?.blockedAt) {
    sendJson(response, 200, {
      authenticated: false,
      blocked: true,
      error: 'This account has been suspended by the host. Contact event staff.',
    });
    return;
  }

  const player = recordPlayerPresence(user, request);

  sendJson(response, 200, {
    authenticated: true,
    user: publicUser(user),
    profile: publicPlayerProfile(player),
    progress: playerProgress(user.playerId),
  });
}

async function handleProfileCheckin(request, response) {
  const user = await requirePlayer(request, response);

  if (!user) {
    return;
  }

  const body = await readBody(request);
  const player = upsertPlayer(user.playerId, user.name);

  if (!player) {
    sendJson(response, 400, { error: 'That player could not be identified.' });
    return;
  }

  const phone = cleanPhone(body.phone);
  const fullName = cleanFullName(body.fullName);
  const gmail = cleanGmail(body.gmail);
  const gmailName = cleanGmailName(body.gmailName);

  if (String(body.phone || '').trim() && !phone) {
    sendJson(response, 400, { error: 'Enter a valid phone number.' });
    return;
  }

  if (String(body.gmail || '').trim() && !gmail) {
    sendJson(response, 400, { error: 'Enter a valid Gmail address.' });
    return;
  }

  const location = normalizeCheckinLocation(body.location);
  const photo = String(body.photo || '');

  if (photo && !isProfilePicture(photo)) {
    sendJson(response, 400, { error: 'The check-in photo is not valid.' });
    return;
  }

  if (phone) {
    player.phone = phone;
  }

  if (fullName) {
    player.fullName = fullName;
  }

  if (gmail) {
    player.gmail = gmail;
  }

  if (gmailName) {
    player.gmailName = gmailName;
  }

  if (location) {
    player.checkin = location;
  }

  if (photo) {
    player.checkinPhoto = photo;
    player.checkinPhotoAt = now();
  }

  player.checkinAt = now();
  persist();
  sendJson(response, 200, {
    ok: true,
    profile: publicPlayerProfile(player),
  });
}

function sendDataPhoto(response, dataUrl) {
  const match = /^data:image\/(png|jpeg|webp);base64,([a-z0-9+/=]+)$/i.exec(
    String(dataUrl || ''),
  );

  if (!match) {
    sendJson(response, 404, { error: 'No check-in photo found.' });
    return;
  }

  const body = Buffer.from(match[2], 'base64');
  response.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': `image/${match[1].toLowerCase()}`,
    'Content-Length': body.length,
    'Cache-Control': 'private, max-age=60',
  });
  response.end(body);
}

const FALLBACK_CERTIFICATE_SECRET = crypto.randomBytes(32).toString('hex');

function certificateSecret() {
  return String(
    process.env.HOST_COOKIE_SECRET || hostPassword || FALLBACK_CERTIFICATE_SECRET,
  );
}

function normalizeCertificatePayload(value) {
  if (!isRecord(value)) {
    return null;
  }

  const mode = value.mode === 'party' ? 'party' : 'solo';
  const name = cleanFullName(value.name);
  const words = Array.isArray(value.words)
    ? value.words
        .map((word) => String(word || '').trim().toLowerCase())
        .filter((word) => /^[a-z]{1,24}$/.test(word))
        .slice(0, 5)
    : [];
  const date = new Date(value.date);

  if (!name || words.length !== 5 || Number.isNaN(date.getTime())) {
    return null;
  }

  return {
    v: 1,
    mode,
    name,
    date: date.toISOString(),
    serial: String(value.serial || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 32),
    words,
    partyName: cleanFullName(value.partyName),
    partyCode: String(value.partyCode || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 12),
  };
}

function certificateToken(value) {
  const encoded = Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', certificateSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyCertificateToken(token) {
  const [encoded, signature] = String(token || '').split('.');

  if (!encoded || !signature) {
    return null;
  }

  const expected = crypto
    .createHmac('sha256', certificateSecret())
    .update(encoded)
    .digest('base64url');

  if (
    expected.length !== signature.length ||
    !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
  ) {
    return null;
  }

  try {
    return normalizeCertificatePayload(
      JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')),
    );
  } catch {
    return null;
  }
}

async function handleHostCertificateSign(request, response) {
  if (!isHostAuthenticated(request)) {
    sendJson(response, 401, { error: 'Host login required.' });
    return;
  }

  const body = await readBody(request);
  const certificate = normalizeCertificatePayload(body);

  if (!certificate) {
    sendJson(response, 400, { error: 'The certificate details are not valid.' });
    return;
  }

  sendJson(response, 200, { token: certificateToken(certificate) });
}

function handleCertificateVerify(request, response, token) {
  const certificate = verifyCertificateToken(token);

  if (!certificate) {
    sendJson(response, 403, { error: 'That certificate link is not valid.' });
    return;
  }

  sendJson(response, 200, { certificate });
}

async function handleHostPlayerAccess(request, response, playerId) {
  if (!isHostAuthenticated(request)) {
    sendJson(response, 401, { error: 'Host login required.' });
    return;
  }

  const player = store.players[String(playerId || '').trim()];

  if (!player) {
    sendJson(response, 404, { error: 'That player could not be found.' });
    return;
  }

  const body = await readBody(request);
  const blocked = Boolean(body.blocked);

  if (blocked) {
    player.blockedAt = now();
    player.blockedReason =
      String(body.reason || 'Suspended by event staff.')
        .replace(/[<>]/g, '')
        .trim()
        .slice(0, 160) || 'Suspended by event staff.';
  } else {
    delete player.blockedAt;
    delete player.blockedReason;
  }

  persist();
  sendJson(response, 200, {
    ok: true,
    player: {
      id: player.id,
      blocked: Boolean(player.blockedAt),
      blockedReason: player.blockedReason || '',
    },
  });
}

async function handleHostPlayerPhoto(request, response, playerId) {
  if (!isHostAuthenticated(request)) {
    sendJson(response, 401, { error: 'Host login required.' });
    return;
  }

  const player = store.players[String(playerId || '').trim()];
  sendDataPhoto(response, player?.checkinPhoto || '');
}

async function handlePlayerPicture(request, response, playerId) {
  const user = await requirePlayer(request, response);

  if (!user) {
    return;
  }

  if (user.playerId !== playerId && !sharesLobbyWith(user.playerId, playerId)) {
    sendJson(response, 404, { error: 'No profile picture found.' });
    return;
  }

  const profileId = profileIdFromPlayerId(playerId);
  const profile = profileId ? await database.getProfile(profileId) : null;
  const picture = String(profile?.picture ?? '');

  if (/^https:\/\//i.test(picture)) {
    response.writeHead(302, {
      ...SECURITY_HEADERS,
      Location: picture,
      'Cache-Control': 'private, max-age=300',
    });
    response.end();
    return;
  }

  sendDataPhoto(response, picture);
}

async function handleProfilePhoto(request, response) {
  const user = await requirePlayer(request, response);

  if (!user) {
    return;
  }

  const body = await readBody(request);
  const picture = String(body.picture ?? '');

  if (!isProfilePicture(picture)) {
    sendJson(response, 400, { error: 'Choose a valid cropped image under 300 KB.' });
    return;
  }

  const updated = await database.updateProfilePicture(user.id, picture);
  playerAuthCache.clear();
  const updatedUser = profileToUser(updated);
  sendJson(response, 200, {
    ok: true,
    user: publicUser(updatedUser),
    progress: playerProgress(updatedUser.playerId),
  });
}

async function handleProfilePassPhrase(request, response) {
  const user = await requirePlayer(request, response);

  if (!user) {
    return;
  }

  const body = await readBody(request);
  const words = Array.isArray(body.words)
    ? body.words.map((word) => String(word ?? '').trim().toLowerCase()).slice(0, 5)
    : [];

  if (
    words.length !== 5 ||
    words.some((word) => !/^[a-z]{1,24}$/.test(word))
  ) {
    sendJson(response, 400, { error: 'That Pass sentence is not valid.' });
    return;
  }

  await database.updateProfilePassPhrase(user.id, words);
  playerAuthCache.clear();
  sendJson(response, 200, { ok: true, passPhrase: words });
}

function sendLobbyResult(response, result, user) {
  if (result.error) {
    sendJson(response, result.error, {
      error: result.message || 'The party request could not be completed.',
    });
    return;
  }

  sendJson(response, 200, {
    ok: true,
    lobby: publicLobby(result.lobby, user.playerId),
    earnedWord: result.earnedWord || null,
    status: result.status || null,
    closed: Boolean(result.closed),
    existing: Boolean(result.existing),
  });
}

async function handleApi(request, response, pathname) {
  if (request.method === 'POST' && !requestOriginAllowed(request)) {
    sendJson(response, 403, { error: 'Request origin is not allowed.' });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/booths/resolve') {
    const requestUrl = new URL(request.url || '/', 'http://localhost');
    const booth = findBoothByValue(requestUrl.searchParams.get('code'));

    if (!booth) {
      sendJson(response, 404, { error: 'No booth matches that code.' });
      return;
    }

    sendJson(response, 200, {
      booth: {
        id: booth.id,
        title: booth.title,
        game: normalizeGame(booth.game),
        letters: normalizeLetters(booth.letters),
        word: booth.word || null,
      },
    });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/auth/me') {
    await handleAuthMe(request, response);
    return;
  }

  const playerPictureMatch = /^\/api\/players\/(P-[A-Za-z0-9_-]{1,40})\/picture$/.exec(pathname);

  if (request.method === 'GET' && playerPictureMatch) {
    await handlePlayerPicture(request, response, playerPictureMatch[1]);
    return;
  }

  if (request.method === 'POST' && pathname === '/api/profile/photo') {
    await handleProfilePhoto(request, response);
    return;
  }

  if (request.method === 'POST' && pathname === '/api/profile/passphrase') {
    await handleProfilePassPhrase(request, response);
    return;
  }

  if (request.method === 'POST' && pathname === '/api/profile/checkin') {
    await handleProfileCheckin(request, response);
    return;
  }

  if (request.method === 'POST' && pathname === '/api/stages/start') {
    const user = await requirePlayer(request, response);

    if (!user) {
      return;
    }

    const body = await readBody(request);
    const attempt = startAttempt({
      ...body,
      playerId: user.playerId,
      playerName: user.name,
    });

    if (!attempt) {
      sendJson(response, 400, { error: 'The stage details are not valid.' });
      return;
    }

    await persist();
    sendJson(response, 200, {
      ok: true,
      attemptId: attempt.id,
      booth: attempt.booth,
      startedAt: attempt.startedAt,
    });
    return;
  }

  if (request.method === 'POST' && pathname === '/api/stages/guess') {
    const user = await requirePlayer(request, response);

    if (!user) {
      return;
    }

    const body = await readBody(request);
    const result = recordGuess({
      ...body,
      playerId: user.playerId,
    });

    if (result.error) {
      sendJson(response, result.error, { error: 'That guess could not be recorded.' });
      return;
    }

    await persist();
    sendJson(response, 200, {
      ok: true,
      result: result.result,
      status: result.status,
      guessCount: result.guessCount,
    });
    return;
  }

  if (request.method === 'POST' && pathname === '/api/stages/finish') {
    const user = await requirePlayer(request, response);

    if (!user) {
      return;
    }

    const body = await readBody(request);
    const attempt = finishAttempt({
      ...body,
      playerId: user.playerId,
      passPhrase: user.passPhrase,
    });

    if (!attempt) {
      sendJson(response, 404, { error: 'That stage attempt was not found.' });
      return;
    }

    if (attempt.error) {
      sendJson(response, attempt.error, { error: attempt.message });
      return;
    }

    await persist();
    sendJson(response, 200, {
      ok: true,
      status: attempt.status,
      code: attempt.code,
    });
    return;
  }

  if (request.method === 'POST' && pathname === '/api/stages/abandon') {
    const user = await requirePlayer(request, response);

    if (!user) {
      return;
    }

    const body = await readBody(request);
    const attempt = abandonAttempt({
      ...body,
      playerId: user.playerId,
    });

    if (!attempt) {
      sendJson(response, 404, { error: 'That stage attempt was not found.' });
      return;
    }

    await persist();
    sendJson(response, 200, { ok: true, status: attempt.status });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/lobbies/current') {
    const user = await requirePlayer(request, response);

    if (!user) {
      return;
    }

    const lobby = currentLobbyForPlayer(user.playerId);

    if (lobby && expirePartyTurn(lobby)) {
      await persist();
    }

    sendJson(response, 200, {
      ok: true,
      lobby: lobby ? publicLobby(lobby, user.playerId) : null,
    });
    return;
  }

  if (request.method === 'POST' && pathname === '/api/lobbies') {
    const user = await requirePlayer(request, response);

    if (!user) {
      return;
    }

    const body = await readBody(request);
    const result = createLobby({
      playerId: user.playerId,
      playerName: user.name,
      name: body.name,
      passPhrase: body.passPhrase,
      fallbackPassPhrase: user.passPhrase,
    });

    if (result.error) {
      sendLobbyResult(response, result, user);
      return;
    }

    await persist();
    sendLobbyResult(response, result, user);
    return;
  }

  if (request.method === 'POST' && pathname === '/api/lobbies/join') {
    const user = await requirePlayer(request, response);

    if (!user) {
      return;
    }

    if (lobbyJoinBlocked(user.playerId)) {
      sendJson(response, 429, { error: 'Too many join attempts. Try again later.' });
      return;
    }

    const body = await readBody(request);
    const result = joinLobby({
      code: body.code,
      playerId: user.playerId,
      playerName: user.name,
    });

    if (result.error) {
      recordLobbyJoinFailure(user.playerId);
      sendLobbyResult(response, result, user);
      return;
    }

    lobbyJoinFailures.delete(user.playerId);
    await persist();
    sendLobbyResult(response, result, user);
    return;
  }

  const lobbyRoute =
    /^\/api\/lobbies\/([A-Za-z0-9]{4,12})(?:\/(select|start|finish|move|pass|leave|close))?$/.exec(
      pathname,
    );

  if (lobbyRoute) {
    const user = await requirePlayer(request, response);

    if (!user) {
      return;
    }

    const code = lobbyRoute[1];
    const action = lobbyRoute[2] || '';

    if (request.method === 'GET' && !action) {
      const lobby = findLobbyByCode(code);

      if (!lobby) {
        sendJson(response, 404, { error: 'That party could not be found.' });
        return;
      }

      if (!lobby.members.some((member) => member.playerId === user.playerId)) {
        sendJson(response, 403, { error: 'You are not a member of that party.' });
        return;
      }

      if (expirePartyTurn(lobby)) {
        await persist();
      }

      const requestUrl = new URL(request.url || '/', 'http://localhost');
      const since = requestUrl.searchParams.get('since');

      if (since !== null && Number(since) === Number(lobby.version)) {
        sendEmpty(response, 204);
        return;
      }

      sendJson(response, 200, { ok: true, lobby: publicLobby(lobby, user.playerId) });
      return;
    }

    if (request.method === 'POST' && action) {
      const body = await readBody(request);
      let result;

      if (action === 'select') {
        result = selectLobbyStage({
          code,
          playerId: user.playerId,
          booth: body.booth,
        });
      } else if (action === 'start') {
        result = startLobbyStage({
          code,
          playerId: user.playerId,
          word: body.word,
          category: body.category,
          gameState: body.gameState,
        });
      } else if (action === 'move') {
        result = moveLobbyGame({
          code,
          playerId: user.playerId,
          version: body.version,
          state: body.state,
          move: body.move,
          status: body.status,
          tries: body.tries,
          foundWord: body.foundWord,
        });
      } else if (action === 'finish') {
        result = finishLobbyStage({
          code,
          playerId: user.playerId,
          won: body.won,
          tries: body.tries,
          foundWord: body.foundWord,
        });
      } else if (action === 'pass') {
        result = passLobbyTurn({ code, playerId: user.playerId });
      } else if (action === 'leave') {
        result = leaveLobby({ code, playerId: user.playerId });
      } else if (action === 'close') {
        result = closeLobby({ code, playerId: user.playerId });
      } else {
        sendJson(response, 404, { error: 'Party route not found.' });
        return;
      }

      if (result.error) {
        sendLobbyResult(response, result, user);
        return;
      }

      await persist();
      sendLobbyResult(response, result, user);
      return;
    }
  }

  if (request.method === 'POST' && pathname === '/api/host/login') {
    if (loginIsBlocked(clientAddress(request))) {
      sendJson(response, 429, { error: 'Too many attempts. Try again later.' });
      return;
    }

    const body = await readBody(request);
    const username = String(body.username ?? '').trim();

    if (username !== HOST_USER || !passwordMatches(body.password)) {
      recordLoginFailure(clientAddress(request));
      sendJson(response, 401, { error: 'Incorrect username or password.' });
      return;
    }

    loginFailures.delete(clientAddress(request));
    pruneHostSessions();
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, Date.now() + SESSION_TTL);
    sendJson(
      response,
      200,
      { ok: true },
      {
        'Set-Cookie': sessionCookie(
          request,
          'ph_host',
          token,
          Math.floor(SESSION_TTL / 1000),
        ),
      },
    );
    return;
  }

  if (request.method === 'POST' && pathname === '/api/host/logout') {
    const token = sessionTokenFromRequest(request);

    if (token) {
      sessions.delete(token);
    }

    sendJson(
      response,
      200,
      { ok: true },
      { 'Set-Cookie': sessionCookie(request, 'ph_host', '', 0) },
    );
    return;
  }

  if (request.method === 'GET' && pathname === '/api/host/session') {
    sendJson(response, 200, { authenticated: isHostAuthenticated(request) });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/host/dashboard') {
    if (!isHostAuthenticated(request)) {
      sendJson(response, 401, { error: 'Host login required.' });
      return;
    }

    sendJson(response, 200, buildDashboard());
    return;
  }

  if (request.method === 'POST' && pathname === '/api/host/certificate/sign') {
    await handleHostCertificateSign(request, response);
    return;
  }

  if (request.method === 'POST' && pathname === '/api/certificate/verify') {
    const body = await readBody(request);
    handleCertificateVerify(request, response, String(body.token || ''));
    return;
  }

  if (request.method === 'GET' && pathname === '/api/config') {
    const supabase = getSupabasePublicConfig();
    sendJson(response, 200, {
      supabaseUrl: supabase.url,
      supabaseAnonKey: supabase.anonKey,
      storage: database?.kind || 'unknown',
      storageHealthy: !lastPersistError,
    });
    return;
  }

  const hostPhotoMatch = /^\/api\/host\/player\/([A-Za-z0-9_-]{1,40})\/photo$/.exec(
    pathname,
  );

  if (request.method === 'GET' && hostPhotoMatch) {
    await handleHostPlayerPhoto(request, response, hostPhotoMatch[1]);
    return;
  }

  const hostAccessMatch = /^\/api\/host\/player\/([A-Za-z0-9_-]{1,40})\/access$/.exec(
    pathname,
  );

  if (request.method === 'POST' && hostAccessMatch) {
    await handleHostPlayerAccess(request, response, hostAccessMatch[1]);
    return;
  }

  if (request.method === 'GET' && pathname === '/api/host/diagnostics') {
    if (!isHostAuthenticated(request)) {
      sendJson(response, 401, { error: 'Host login required.' });
      return;
    }

    sendJson(response, 200, {
      generatedAt: now(),
      storage: database?.kind || 'unknown',
      target: database?.describe?.() || { kind: database?.kind || 'unknown' },
      database: await withTimeout(
        database.stats(),
        10_000,
        'Database diagnostics timed out.',
      ),
      state: {
        players: Object.keys(store.players).length,
        booths: Object.keys(store.booths).length,
        attempts: store.attempts.length,
      },
      build: await getBuildId(),
      save: {
        healthy: !lastPersistError,
        mode: 'debounced',
        debounceMs: PERSIST_DEBOUNCE_MS,
        pending: persistDirty,
        inFlight: Boolean(persistInFlight),
        failures: persistFailures,
        lastError: lastPersistError || null,
        lastSavedAt: lastPersistAt,
      },
    });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/build') {
    sendJson(response, 200, { build: await getBuildId() });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/music') {
    const tracks = await listMusicTracks();
    sendJson(response, 200, { tracks });
    return;
  }

  if (request.method === 'POST' && pathname === '/api/booths') {
    if (!isHostAuthenticated(request)) {
      sendJson(response, 401, { error: 'Host login required.' });
      return;
    }

    const body = await readBody(request);
    const booth = registerBooth(body.id, body.title, body.game, body.letters);

    if (!booth) {
      sendJson(response, 400, { error: 'The booth details are not valid.' });
      return;
    }

    if (booth.conflict) {
      const existing = booth.booth;
      sendJson(response, 409, {
        error: `Booth ${existing.id} is already registered as ${normalizeGame(
          existing.game,
        ).toUpperCase()}. Use a new booth ID or keep its existing game and letters.`,
        booth: existing,
      });
      return;
    }

    await persist();
    sendJson(response, 200, { ok: true, booth });
    return;
  }

  sendJson(response, 404, { error: 'API route not found.' });
}

function decodeStaticPath(pathname) {
  try {
    const decoded = decodeURIComponent(pathname);

    if (
      decoded.includes('\0') ||
      decoded
        .split(/[\\/]/)
        .some((segment) => segment === '..' || segment.startsWith('.'))
    ) {
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
}

function staticFileFor(pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    return 'index.html';
  }

  if (pathname === '/host' || pathname === '/host/' || pathname === '/host.html') {
    return 'host.html';
  }

  if (
    pathname === '/leaderboard' ||
    pathname === '/leaderboard/' ||
    pathname === '/leaderboard.html'
  ) {
    return 'leaderboard.html';
  }

  if (
    pathname === '/certificate' ||
    pathname === '/certificate/' ||
    pathname === '/certificate.html'
  ) {
    return 'certificate.html';
  }

  if (/^\/(css|js|assets)\//.test(pathname)) {
    return pathname.slice(1);
  }

  return null;
}

async function serveStatic(request, response, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const decoded = decodeStaticPath(pathname);

  if (!decoded) {
    sendJson(response, 400, { error: 'Malformed path.' });
    return;
  }

  const relative = staticFileFor(decoded);

  if (!relative) {
    sendJson(response, 404, { error: 'Not found.' });
    return;
  }

  const filePath = path.resolve(ROOT, relative);

  if (!filePath.startsWith(`${ROOT}${path.sep}`)) {
    sendJson(response, 404, { error: 'Not found.' });
    return;
  }

  let stats;

  try {
    stats = await fsp.stat(filePath);
  } catch {
    sendJson(response, 404, { error: 'Not found.' });
    return;
  }

  if (!stats.isFile()) {
    sendJson(response, 404, { error: 'Not found.' });
    return;
  }

  const extension = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[extension] || 'application/octet-stream';
  const etag = `"${stats.size}-${Math.trunc(stats.mtimeMs)}"`;
  const cacheControl = decoded.startsWith('/assets/')
    ? 'public, max-age=86400'
    : decoded.startsWith('/js/') || decoded.startsWith('/css/')
      ? 'public, max-age=60'
      : 'no-cache';
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    ETag: etag,
    'Last-Modified': stats.mtime.toUTCString(),
  };
  const ifNoneMatch = request.headers['if-none-match'];

  if (ifNoneMatch && ifNoneMatch.split(',').map((value) => value.trim()).includes(etag)) {
    response.writeHead(304, headers);
    response.end();
    return;
  }

  response.writeHead(200, {
    ...headers,
    'Content-Length': stats.size,
  });

  if (request.method === 'HEAD') {
    response.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => response.destroy());
  stream.pipe(response);
}

async function handleRequest(request, response) {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

    if (url.pathname === '/health') {
      try {
        await withTimeout(database.ping(), 5000, 'Database health check timed out.');
        const healthy = !lastPersistError;
        sendJson(response, healthy ? 200 : 503, {
          ok: healthy,
          storage: database.kind,
          database: 'connected',
          save: healthy ? 'ok' : 'error',
        });
      } catch (error) {
        console.error('[health] Database check failed:', error.message);
        sendJson(response, 503, {
          ok: false,
          storage: database?.kind || 'unknown',
          database: 'unavailable',
        });
      }
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      await handleApi(request, response, url.pathname);
      return;
    }

    await serveStatic(request, response, url.pathname);
  } catch (error) {
    console.error('[request]', error);

    if (!response.headersSent) {
      const statusCode = Number(error.statusCode) || (error.code === 'ERR_INVALID_URL' ? 400 : 500);
      sendJson(response, statusCode, {
        error:
          statusCode >= 500 && IS_PRODUCTION
            ? 'Server error.'
            : error.message || 'Request failed.',
      });
    } else {
      response.destroy();
    }
  }
}

function lanAddresses() {
  const addresses = [];

  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.push(entry.address);
      }
    }
  }

  return addresses;
}

async function initDataWithRetry() {
  const attempts = 5;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await initData();
      return;
    } catch (error) {
      if (attempt === attempts) {
        throw error;
      }

      const delay = Math.min(30_000, 1000 * 2 ** (attempt - 1));
      console.warn(
        `[startup] Supabase is not ready (attempt ${attempt}/${attempts}). Retrying in ${
          delay / 1000
        }s.`,
      );
      await sleep(delay);
    }
  }
}

async function main() {
  partyGames = await import('./lib/party-games.mjs');
  await initDataWithRetry();

  if (!ENV_FILE_LOADED && IS_PRODUCTION) {
    console.warn(`[env] No .env file found at ${path.join(ROOT, '.env')}.`);
  }

  const maintenance = setInterval(() => {
    pruneHostSessions();
    prunePlayerAuthCache();
    pruneExpiredRecords(loginFailures);
    pruneExpiredRecords(lobbyJoinFailures);
  }, 10 * 60 * 1000);
  maintenance.unref();

  const server = http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      console.error('[server]', error);

      if (!response.headersSent) {
        sendJson(response, 500, {
          error: IS_PRODUCTION ? 'Server error.' : error.message || 'Server error.',
        });
      } else {
        response.destroy();
      }
    });
  });

  // Keep one Node process efficient for a 100-player event: reuse sockets,
  // cap slow clients, and protect the event loop from idle request buildup.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  server.maxRequestsPerSocket = 1000;
  server.maxConnections = 800;
  server.on('clientError', (error, socket) => {
    if (socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    } else {
      socket.destroy();
    }
  });

  server.listen(PORT, HOST, () => {
    const localAddress = `http://localhost:${PORT}`;
    const addresses =
      HOST === '0.0.0.0' || HOST === '::' || HOST === '' ? lanAddresses() : [];

    console.log('');
    console.log('  PASS HUNT SERVER');
    console.log('  ─────────────────────────────────────────');
    console.log(`  Player app    ${localAddress}/`);
    console.log(`  Host login    ${localAddress}/host`);
    console.log(`  Username      ${HOST_USER}`);
    console.log(
      `  Password      ${hostPasswordGenerated ? 'temporary (see warning above)' : 'set via .env'}`,
    );
    const databaseTarget = database.describe?.();
    const storageLabel =
      database.kind === 'supabase'
        ? `Supabase (${databaseTarget?.database || 'profiles + app_state'} @ ${
            databaseTarget?.host || 'unknown host'
          })`
        : database.kind || 'unknown';

    console.log(`  Storage       ${storageLabel}`);
    console.log(`  Environment   ${process.env.NODE_ENV || 'unset'}`);
    console.log('  Auth          Supabase Auth');
    console.log('  ─────────────────────────────────────────');

    for (const address of addresses) {
      console.log(`  LAN player    http://${address}:${PORT}/`);
      console.log(`  LAN host      http://${address}:${PORT}/host`);
    }

    if (addresses.length) {
      console.log('  Camera on phones needs HTTPS or a localhost tunnel.');
    }

    console.log('');
  });

  const shutdown = async () => {
    server.close();
    server.closeIdleConnections?.();

    try {
      await withTimeout(
        persistNow(),
        15_000,
        'The final state save timed out.',
      );
    } catch (error) {
      console.error('[store] Final save did not finish:', error.message);
    }

    if (database) {
      await database.close();
    }

    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  console.error('Pass Hunt could not start:', error);
  process.exit(1);
});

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
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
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

const sessions = new Map();
const loginFailures = new Map();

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

let database = null;
let store = createStore();
let hostPassword = '';
let hostPasswordGenerated = false;
let saveChain = Promise.resolve();
let lastPersistError = '';
let lastPersistAt = null;

function now() {
  return new Date().toISOString();
}

function createStore() {
  return {
    version: 1,
    createdAt: now(),
    players: {},
    booths: {},
    attempts: [],
    nextAttempt: 1,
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
  return next;
}

function persist() {
  const snapshot = JSON.stringify(store, null, 2);
  const operation = saveChain.then(() => database.saveState(snapshot));

  // Keep later saves running even if this one fails.
  saveChain = operation.catch(() => {});

  operation.then(
    () => {
      lastPersistError = '';
      lastPersistAt = now();
    },
    (error) => {
      lastPersistError = error.message || 'Unknown database error.';
      console.error('[store] Could not save data:', lastPersistError);
    },
  );

  return operation;
}

async function initData() {
  database = await createDatabase({ root: ROOT, env: process.env });
  const raw = await database.loadState();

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
    await persist();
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
  return game === 'zip' || game === 'sudoku' ? game : 'wordle';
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
    title: cleanTitle(titleValue, `World Stage ${id}`),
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

  const answer = mode === 'sudoku' ? null : normalizeChallengeWord(word, mode);
  const size = mode === 'zip' ? normalizeLetters(boothRecord.letters) : 5;

  if (mode !== 'sudoku' && !answer) {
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
    title: boothRecord.title || `World Stage ${boothId}`,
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

function finishAttempt({ playerId, booth, won, code, tries, foundWord, attemptId }) {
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
    attempt.status = 'won';
    attempt.code = normalizePassWord(code) || attempt.code || null;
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
  if (normalizeGame(attempt.game) === 'sudoku') {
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

  if (normalizeGame(attempt.game) === 'zip') {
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

  return (attempt.guesses ?? []).map((guess) => ({
    word: guess.word,
    result: guess.result,
    at: guess.at,
    won: guess.word === attempt.word,
  }));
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

    return {
      id: player.id,
      name: player.name,
      createdAt: player.createdAt,
      lastSeen: [player.lastSeen, lastAttemptAt].filter(Boolean).sort().at(-1) || player.lastSeen,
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
        attemptStatus: attempt.status,
        game: normalizeGame(attempt.game),
      });
    }
  }

  activity.sort((left, right) => String(right.at).localeCompare(String(left.at)));

  const clearCount = playerRows.reduce((total, player) => total + player.seals, 0);

  return {
    generatedAt: now(),
    storage: database?.kind || 'unknown',
    storageTarget: database?.describe?.() || null,
    storageHealthy: !lastPersistError,
    lastSaveError: lastPersistError || null,
    lastSavedAt: lastPersistAt,
    totals: {
      players: players.length,
      activePlayers: leaderboard.length,
      checkpoints: totalCheckpoints,
      clears: clearCount,
      fullPasses: playerRows.filter((player) => player.hasPass).length,
      answers: activity.length,
    },
    totalCheckpoints,
    passWordsRequired: PASS_WORD_COUNT,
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
  // address only for private/loopback sockets so direct clients cannot spoof it.
  if (isPrivateAddress(socketAddress)) {
    const forwarded = String(request.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();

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
const PLAYER_AUTH_CACHE_MS = 60 * 1000;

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

  const { data, error } = await database.client.auth.getUser(token);

  if (error || !data?.user) {
    playerAuthCache.delete(cacheKey);
    return null;
  }

  const user = await ensureProfile(data.user);
  playerAuthCache.set(cacheKey, {
    user,
    expiresAt: Date.now() + PLAYER_AUTH_CACHE_MS,
  });
  return user;
}

async function requirePlayer(request, response) {
  const user = await getPlayerUser(request);

  if (!user) {
    sendJson(response, 401, { error: 'Please sign in first.' });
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
  if (Date.now() - cachedBuild.at < 1000) {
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

  sendJson(response, 200, {
    authenticated: true,
    user: publicUser(user),
    progress: playerProgress(user.playerId),
  });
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

async function handleApi(request, response, pathname) {
  if (request.method === 'POST' && !requestOriginAllowed(request)) {
    sendJson(response, 403, { error: 'Request origin is not allowed.' });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/auth/me') {
    await handleAuthMe(request, response);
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
    });

    if (!attempt) {
      sendJson(response, 404, { error: 'That stage attempt was not found.' });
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

  if (request.method === 'GET' && pathname === '/api/host/diagnostics') {
    if (!isHostAuthenticated(request)) {
      sendJson(response, 401, { error: 'Host login required.' });
      return;
    }

    sendJson(response, 200, {
      generatedAt: now(),
      storage: database?.kind || 'unknown',
      target: database?.describe?.() || { kind: database?.kind || 'unknown' },
      database: await database.stats(),
      state: {
        players: Object.keys(store.players).length,
        booths: Object.keys(store.booths).length,
        attempts: store.attempts.length,
      },
      build: await getBuildId(),
      save: {
        healthy: !lastPersistError,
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
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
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
        await database.ping();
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

async function main() {
  await initData();

  if (!ENV_FILE_LOADED && IS_PRODUCTION) {
    console.warn(`[env] No .env file found at ${path.join(ROOT, '.env')}.`);
  }

  const maintenance = setInterval(() => {
    pruneHostSessions();
    prunePlayerAuthCache();
    pruneExpiredRecords(loginFailures);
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

    try {
      await persist();
    } catch {
      // The failure is already logged; continue closing the pool.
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

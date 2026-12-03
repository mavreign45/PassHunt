'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

function loadEnvFile(filePath) {
  let content;

  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return;
  }

  for (const rawLine of content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith('#')) {
      continue;
    }

    const separator = line.indexOf('=');

    if (separator < 1) {
      continue;
    }

    const key = line
      .slice(0, separator)
      .trim()
      .replace(/^export\s+/, '');
    let value = line.slice(separator + 1).trim();

    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

const ROOT = __dirname;
loadEnvFile(path.join(ROOT, '.env'));
const DATA_DIR = path.join(ROOT, 'data');
const STORE_FILE = path.join(DATA_DIR, 'passhunt.json');
const PASSWORD_FILE = path.join(DATA_DIR, 'host-password.txt');
const GOOGLE_CLIENT_FILE = path.join(DATA_DIR, 'google-client-id.txt');
const PORT = Number(process.env.PORT) || 8000;
const HOST = process.env.HOST || '0.0.0.0';
const HOST_USER = 'admin';
const SESSION_TTL = 12 * 60 * 60 * 1000;
const MAX_BODY = 64 * 1024;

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

let store = createStore();
let hostPassword = '';
let saveChain = Promise.resolve();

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

async function persist() {
  const snapshot = JSON.stringify(store, null, 2);
  saveChain = saveChain
    .then(async () => {
      const temporary = `${STORE_FILE}.${process.pid}.tmp`;
      await fsp.writeFile(temporary, snapshot, { encoding: 'utf8', mode: 0o600 });
      await fsp.rename(temporary, STORE_FILE);
    })
    .catch((error) => {
      console.error('[store] Could not save data:', error.message);
    });

  return saveChain;
}

async function initData() {
  await fsp.mkdir(DATA_DIR, { recursive: true });

  try {
    const raw = await fsp.readFile(STORE_FILE, 'utf8');
    store = normalizeStore(JSON.parse(raw));
  } catch {
    store = createStore();
    await persist();
  }

  if (process.env.HOST_PASSWORD) {
    hostPassword = process.env.HOST_PASSWORD;
    return;
  }

  try {
    hostPassword = (await fsp.readFile(PASSWORD_FILE, 'utf8')).trim();
  } catch {
    hostPassword = '';
  }

  if (!hostPassword) {
    hostPassword = String(crypto.randomInt(100000, 1000000));
    await fsp.writeFile(PASSWORD_FILE, `${hostPassword}\n`, { mode: 0o600 });
  }
}

function sanitizeName(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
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

function ensureBooth(boothValue, titleValue, gameValue = 'wordle', lettersValue = 5) {
  const id = normalizeBooth(boothValue);

  if (!id) {
    return null;
  }

  if (store.booths[id]) {
    return store.booths[id];
  }

  const timestamp = now();
  const game = normalizeGame(gameValue);
  const booth = {
    id,
    game,
    letters: game === 'zip' ? normalizeLetters(lettersValue) : 5,
    title: cleanTitle(titleValue, `World Stage ${id}`),
    random: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  store.booths[id] = booth;
  return booth;
}

function registerBooth(boothValue, titleValue, gameValue = 'wordle', lettersValue = 5) {
  const id = normalizeBooth(boothValue);

  if (!id) {
    return null;
  }

  const timestamp = now();
  const existing = store.booths[id];
  const game = normalizeGame(gameValue);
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

function startAttempt({ playerId, playerName, booth, title, word, game, letters }) {
  const player = upsertPlayer(playerId, playerName);
  const boothId = normalizeBooth(booth);
  const mode = normalizeGame(game);
  const answer = mode === 'sudoku' ? null : normalizeChallengeWord(word, mode);
  const size = mode === 'zip' ? normalizeLetters(letters) : 5;

  if (!player || !boothId || (mode !== 'sudoku' && !answer)) {
    return null;
  }

  ensureBooth(boothId, title, mode, size);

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
    title: cleanTitle(title, `World Stage ${boothId}`),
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

function recordGuess({ playerId, booth, word }) {
  const player = upsertPlayer(playerId, '');
  const boothId = normalizeBooth(booth);
  const guess = normalizeWord(word);

  if (!player || !boothId || !guess) {
    return { error: 400 };
  }

  const attempt = findLatestAttempt(player.id, boothId);

  if (!attempt || attempt.status !== 'playing') {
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

function finishAttempt({ playerId, booth, won, code, tries, foundWord }) {
  const player = upsertPlayer(playerId, '');
  const boothId = normalizeBooth(booth);

  if (!player || !boothId) {
    return null;
  }

  const attempt = findLatestAttempt(player.id, boothId);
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

function abandonAttempt({ playerId, booth }) {
  const player = upsertPlayer(playerId, '');
  const boothId = normalizeBooth(booth);

  if (!player || !boothId) {
    return null;
  }

  const attempt = findLatestAttempt(player.id, boothId);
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

    const hasPass = totalCheckpoints > 0 && seals >= totalCheckpoints;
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
      progress: totalCheckpoints ? Math.min(100, Math.round((seals / totalCheckpoints) * 100)) : 0,
      hasPass,
      checkpointResults,
      codes: Object.fromEntries(
        [...wins].filter(([, attempt]) => attempt.code).map(([booth, attempt]) => [booth, attempt.code]),
      ),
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
    totals: {
      players: players.length,
      activePlayers: leaderboard.length,
      checkpoints: totalCheckpoints,
      clears: clearCount,
      fullPasses: playerRows.filter((player) => player.hasPass).length,
      answers: activity.length,
    },
    totalCheckpoints,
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

    cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }

  return cookies;
}

function sessionTokenFromRequest(request) {
  return parseCookies(request.headers.cookie).ph_host;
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

function clientAddress(request) {
  return request.socket.remoteAddress || 'unknown';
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

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    request.on('data', (chunk) => {
      size += chunk.length;

      if (size > MAX_BODY) {
        reject(new Error('Request body is too large.'));
        request.destroy();
        return;
      }

      chunks.push(chunk);
    });

    request.on('end', () => {
      if (!chunks.length) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });

    request.on('error', reject);
  });
}

function sendJson(response, statusCode, payload, headers = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(body);
}

function sendEmpty(response, statusCode, headers = {}) {
  response.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end();
}

async function getGoogleClientId() {
  const fromEnvironment = String(process.env.GOOGLE_CLIENT_ID ?? '').trim();

  if (fromEnvironment) {
    return fromEnvironment;
  }

  try {
    return (await fsp.readFile(GOOGLE_CLIENT_FILE, 'utf8')).trim();
  } catch {
    return '';
  }
}

let cachedBuild = { at: 0, id: '' };

async function getBuildId() {
  if (Date.now() - cachedBuild.at < 1000) {
    return cachedBuild.id;
  }

  const files = ['index.html', 'host.html', 'css/styles.css', 'css/host.css', 'server.js'];

  try {
    const entries = await fsp.readdir(path.join(ROOT, 'js'), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.js')) {
        files.push(`js/${entry.name}`);
      }
    }
  } catch {
    // The core files still produce a useful build id.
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

async function handleApi(request, response, pathname) {
  if (request.method === 'POST' && pathname === '/api/players') {
    const body = await readBody(request);
    const player = upsertPlayer(body.id, body.name);

    if (!player) {
      sendJson(response, 400, { error: 'A valid player ID is required.' });
      return;
    }

    await persist();
    sendJson(response, 200, { ok: true, player });
    return;
  }

  if (request.method === 'POST' && pathname === '/api/stages/start') {
    const body = await readBody(request);
    const attempt = startAttempt(body);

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
    const body = await readBody(request);
    const result = recordGuess(body);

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
    const body = await readBody(request);
    const attempt = finishAttempt(body);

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
    const body = await readBody(request);
    const attempt = abandonAttempt(body);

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
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, Date.now() + SESSION_TTL);
    sendJson(
      response,
      200,
      { ok: true },
      {
        'Set-Cookie': `ph_host=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(
          SESSION_TTL / 1000,
        )}`,
      },
    );
    return;
  }

  if (request.method === 'POST' && pathname === '/api/host/logout') {
    const token = sessionTokenFromRequest(request);

    if (token) {
      sessions.delete(token);
    }

    sendJson(response, 200, { ok: true }, { 'Set-Cookie': 'ph_host=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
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
    sendJson(response, 200, { googleClientId: await getGoogleClientId() });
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
      decoded.split(/[\\/]/).some((segment) => segment === '..')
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
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
    ETag: etag,
    'Last-Modified': stats.mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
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
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

  try {
    if (url.pathname === '/health') {
      sendJson(response, 200, { ok: true });
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      await handleApi(request, response, url.pathname);
      return;
    }

    await serveStatic(request, response, url.pathname);
  } catch (error) {
    if (!response.headersSent) {
      sendJson(response, 500, { error: error.message || 'Server error.' });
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
  const googleConfigured = Boolean(await getGoogleClientId());

  const server = http.createServer((request, response) => {
    handleRequest(request, response);
  });

  server.listen(PORT, HOST, () => {
    const localAddress = `http://localhost:${PORT}`;
    const addresses = lanAddresses();

    console.log('');
    console.log('  PASS HUNT SERVER');
    console.log('  ─────────────────────────────────────────');
    console.log(`  Player app    ${localAddress}/`);
    console.log(`  Host login    ${localAddress}/host`);
    console.log(`  Username      ${HOST_USER}`);
    console.log(`  Password      ${hostPassword}`);
    console.log(`  Data file     ${path.relative(ROOT, STORE_FILE)}`);
    console.log(
      `  Google login  ${googleConfigured ? 'configured' : 'not configured (see README)'}`,
    );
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
    await persist();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  console.error('Pass Hunt could not start:', error);
  process.exit(1);
});

var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker/http.js
var SECURITY_HEADERS = Object.freeze({
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Strict-Transport-Security": "max-age=31536000",
  "Content-Security-Policy": [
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
    "frame-ancestors 'none'"
  ].join("; ")
});
var MAX_BODY = 512 * 1024;
var HOST_SESSION_SECONDS = 12 * 60 * 60;
function base64UrlEncode(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
__name(base64UrlEncode, "base64UrlEncode");
function base64UrlDecode(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
__name(base64UrlDecode, "base64UrlDecode");
function json(payload, status = 200, headers = {}) {
  const body = JSON.stringify(payload);
  return new Response(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(new TextEncoder().encode(body).length),
      "Cache-Control": "no-store",
      ...headers
    }
  });
}
__name(json, "json");
function serverError(error) {
  const status = Number(error?.status) || 500;
  return json(
    {
      error: status >= 500 ? "Server error." : error?.message || "The request could not be completed."
    },
    status
  );
}
__name(serverError, "serverError");
function bearerToken(request) {
  const header = String(request.headers.get("authorization") || "").trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : "";
}
__name(bearerToken, "bearerToken");
function requestOriginAllowed(request, url) {
  if (String(request.headers.get("sec-fetch-site") || "").toLowerCase() === "cross-site") {
    return false;
  }
  const origin = String(request.headers.get("origin") || "").trim();
  if (!origin) {
    return true;
  }
  return origin === url.origin;
}
__name(requestOriginAllowed, "requestOriginAllowed");
async function readJson(request) {
  const text = await request.text();
  if (!text) {
    return {};
  }
  if (new TextEncoder().encode(text).length > MAX_BODY) {
    const error = new Error("Request body is too large.");
    error.status = 413;
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const error = new Error("Invalid JSON body.");
    error.status = 400;
    throw error;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const error = new Error("Request body must be a JSON object.");
    error.status = 400;
    throw error;
  }
  return parsed;
}
__name(readJson, "readJson");
function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}
__name(normalizeEmail, "normalizeEmail");
function sanitizeName(value) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 24);
}
__name(sanitizeName, "sanitizeName");
function safeGooglePicture(value) {
  const picture = String(value ?? "").trim();
  return /^https:\/\//i.test(picture) && picture.length <= 2e3 ? picture : "";
}
__name(safeGooglePicture, "safeGooglePicture");
function isProfilePicture(value) {
  const picture = String(value ?? "");
  return picture.length > 0 && picture.length <= 300 * 1024 && /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(picture);
}
__name(isProfilePicture, "isProfilePicture");
function timingSafeEqualHex(left, right) {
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
__name(timingSafeEqualHex, "timingSafeEqualHex");
async function sha256Hex(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(String(value))
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex, "sha256Hex");
async function hashToken(token) {
  return sha256Hex(token);
}
__name(hashToken, "hashToken");
async function passwordMatches(candidate, expected) {
  const left = await sha256Hex(candidate);
  const right = await sha256Hex(expected);
  return timingSafeEqualHex(left, right);
}
__name(passwordMatches, "passwordMatches");
async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
}
__name(hmac, "hmac");
function parseCookies(header) {
  const cookies = {};
  for (const part of String(header ?? "").split(";")) {
    const index = part.indexOf("=");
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
__name(parseCookies, "parseCookies");
async function createHostToken(env) {
  const payload = base64UrlEncode(
    JSON.stringify({
      exp: Date.now() + HOST_SESSION_SECONDS * 1e3,
      nonce: crypto.randomUUID()
    })
  );
  const signature = base64UrlEncode(await hmac(env.HOST_COOKIE_SECRET, payload));
  return `${payload}.${signature}`;
}
__name(createHostToken, "createHostToken");
async function verifyHostToken(env, token) {
  if (!env.HOST_COOKIE_SECRET) {
    return false;
  }
  const [payload, signature] = String(token || "").split(".");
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
__name(verifyHostToken, "verifyHostToken");
async function getHostSession(request, env) {
  const token = parseCookies(request.headers.get("cookie")).ph_host;
  return verifyHostToken(env, token);
}
__name(getHostSession, "getHostSession");
function hostCookie(request, token, maxAgeSeconds) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `ph_host=${encodeURIComponent(
    token
  )}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secure}`;
}
__name(hostCookie, "hostCookie");
function clearHostCookie(request) {
  return hostCookie(request, "", 0);
}
__name(clearHostCookie, "clearHostCookie");

// worker/engine.js
var PASS_WORD_COUNT = 5;
var PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{6,40}$/;
var BOOTH_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,15}$/;
var BOOTH_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
var WORD_PATTERN = /^[A-Z]{5}$/;
var CHALLENGE_WORD_PATTERN = /^[A-Z]{5,7}$/;
function now() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
__name(now, "now");
function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
__name(isRecord, "isRecord");
function createStore() {
  return {
    version: 1,
    createdAt: now(),
    players: {},
    booths: {},
    attempts: [],
    nextAttempt: 1
  };
}
__name(createStore, "createStore");
function normalizeStore(value) {
  if (!isRecord(value)) {
    return createStore();
  }
  const next = createStore();
  next.createdAt = typeof value.createdAt === "string" ? value.createdAt : next.createdAt;
  next.players = isRecord(value.players) ? value.players : {};
  next.booths = isRecord(value.booths) ? value.booths : {};
  next.attempts = Array.isArray(value.attempts) ? value.attempts : [];
  next.nextAttempt = Number.isInteger(value.nextAttempt) && value.nextAttempt > 0 ? value.nextAttempt : next.attempts.length + 1;
  return next;
}
__name(normalizeStore, "normalizeStore");
function normalizeBooth(value) {
  const booth = String(value ?? "").trim().toUpperCase();
  return BOOTH_PATTERN.test(booth) ? booth : null;
}
__name(normalizeBooth, "normalizeBooth");
function normalizeBoothCodeValue(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return BOOTH_CODE_PATTERN.test(code) ? code : null;
}
__name(normalizeBoothCodeValue, "normalizeBoothCodeValue");
function defaultBoothCode(idValue, gameValue, lettersValue = 5) {
  const id = normalizeBooth(idValue);
  if (!id) {
    return null;
  }
  const game = normalizeGame(gameValue);
  if (game === "zip") {
    return `${id}-Z${normalizeLetters(lettersValue)}`;
  }
  if (game === "sudoku") {
    return `${id}-S`;
  }
  if (game === "clownfish") {
    return `${id}-C`;
  }
  if (game === "lingo") {
    return `${id}-L`;
  }
  return game === "crossword" ? `${id}-X` : `${id}-W`;
}
__name(defaultBoothCode, "defaultBoothCode");
function boothCode(booth) {
  if (!booth) {
    return null;
  }
  return normalizeBoothCodeValue(booth.code) || defaultBoothCode(booth.id, booth.game, booth.letters);
}
__name(boothCode, "boothCode");
function findBoothByCode(store, value) {
  const code = normalizeBoothCodeValue(value);
  if (code) {
    for (const booth of Object.values(store?.booths ?? {})) {
      if (boothCode(booth) === code) {
        return booth;
      }
    }
  }
  const boothId = normalizeBooth(value);
  return boothId && store?.booths?.[boothId] || null;
}
__name(findBoothByCode, "findBoothByCode");
function normalizeWord(value) {
  const word = String(value ?? "").trim().toUpperCase();
  return WORD_PATTERN.test(word) ? word : null;
}
__name(normalizeWord, "normalizeWord");
function normalizePassWord(value) {
  const word = String(value ?? "").trim().toLowerCase();
  return /^[a-z]{1,24}$/.test(word) ? word : null;
}
__name(normalizePassWord, "normalizePassWord");
function normalizeGame(value) {
  const game = String(value ?? "").toLowerCase();
  return game === "zip" || game === "sudoku" || game === "clownfish" || game === "lingo" || game === "crossword" ? game : "wordle";
}
__name(normalizeGame, "normalizeGame");
function normalizeLetters(value) {
  const letters = Number(value);
  return [5, 6, 7].includes(letters) ? letters : 5;
}
__name(normalizeLetters, "normalizeLetters");
function normalizeChallengeWord(value, game = "wordle") {
  const word = String(value ?? "").trim().toUpperCase();
  if (!CHALLENGE_WORD_PATTERN.test(word)) {
    return null;
  }
  if (normalizeGame(game) === "wordle") {
    return WORD_PATTERN.test(word) ? word : null;
  }
  return word;
}
__name(normalizeChallengeWord, "normalizeChallengeWord");
function cleanTitle(value, fallback) {
  const title = String(value ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 48);
  return title || fallback;
}
__name(cleanTitle, "cleanTitle");
function upsertPlayer(store, playerId, playerName) {
  const id = String(playerId ?? "").trim();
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
      lastSeen: timestamp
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
__name(upsertPlayer, "upsertPlayer");
function registerBooth(store, boothValue, titleValue, gameValue = "wordle", lettersValue = 5, codeValue = "") {
  const id = normalizeBooth(boothValue);
  if (!id) {
    return null;
  }
  const timestamp = now();
  const existing = store.booths[id];
  const game = normalizeGame(gameValue);
  const letters = game === "zip" ? normalizeLetters(lettersValue) : 5;
  const existingGame = existing ? normalizeGame(existing.game) : null;
  const existingLetters = existing ? normalizeLetters(existing.letters) : 5;
  const changesGame = Boolean(existing) && (existingGame !== game || game === "zip" && existingLetters !== letters);
  if (existing && changesGame) {
    const hasAttempts = store.attempts.some((attempt) => attempt.booth === id);
    if (hasAttempts) {
      return { conflict: true, booth: existing };
    }
  }
  const explicitCode = normalizeBoothCodeValue(codeValue);
  const existingCode = normalizeBoothCodeValue(existing?.code);
  const previousDefault = existing ? defaultBoothCode(id, existingGame, existingLetters) : null;
  let code = explicitCode || defaultBoothCode(id, game, letters);
  if (!explicitCode && existingCode && (!changesGame || existingCode !== previousDefault)) {
    code = existingCode;
  }
  const codeOwner = Object.values(store.booths).find(
    (candidate) => candidate && candidate.id !== id && boothCode(candidate) === code
  );
  if (codeOwner) {
    return { codeConflict: true, booth: codeOwner, code };
  }
  const booth = {
    id,
    game,
    letters,
    code,
    title: cleanTitle(titleValue, "") || existing?.title || `World Stage ${id}`,
    random: true,
    createdAt: existing?.createdAt || timestamp,
    updatedAt: timestamp
  };
  store.booths[id] = booth;
  return {
    ...booth,
    warning: code === id ? "booth-code-matches-id" : null,
    updated: Boolean(existing)
  };
}
__name(registerBooth, "registerBooth");
function findLatestAttempt(store, playerId, booth) {
  for (let index = store.attempts.length - 1; index >= 0; index -= 1) {
    const attempt = store.attempts[index];
    if (attempt.playerId === playerId && attempt.booth === booth) {
      return attempt;
    }
  }
  return null;
}
__name(findLatestAttempt, "findLatestAttempt");
function findPlayerAttempt(store, playerId, booth, attemptId) {
  const id = String(attemptId ?? "").trim();
  if (!id) {
    return findLatestAttempt(store, playerId, booth);
  }
  const attempt = store.attempts.find(
    (candidate) => candidate.id === id && candidate.playerId === playerId
  );
  return attempt && attempt.booth === booth ? attempt : null;
}
__name(findPlayerAttempt, "findPlayerAttempt");
function startAttempt(store, { playerId, playerName, booth, word, game }) {
  const player = upsertPlayer(store, playerId, playerName);
  const boothId = normalizeBooth(booth);
  const mode = normalizeGame(game);
  const boothRecord = boothId ? store.booths[boothId] : null;
  if (!player || !boothId || !boothRecord || normalizeGame(boothRecord.game) !== mode) {
    return null;
  }
  const answer = mode === "sudoku" || mode === "clownfish" || mode === "lingo" || mode === "crossword" ? null : normalizeChallengeWord(word, mode);
  const size = mode === "zip" ? normalizeLetters(boothRecord.letters) : 5;
  if (mode !== "sudoku" && mode !== "clownfish" && mode !== "lingo" && mode !== "crossword" && !answer) {
    return null;
  }
  const timestamp = now();
  for (const attempt2 of store.attempts) {
    if (attempt2.playerId === player.id && attempt2.booth === boothId && attempt2.status === "playing") {
      attempt2.status = "abandoned";
      attempt2.endedAt = timestamp;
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
    status: "playing",
    guesses: [],
    code: null,
    solvedWord: null
  };
  store.nextAttempt += 1;
  store.attempts.push(attempt);
  return attempt;
}
__name(startAttempt, "startAttempt");
function evaluateGuess(guess, answer) {
  const result = Array.from({ length: guess.length }, () => "absent");
  const unmatched = /* @__PURE__ */ new Map();
  for (let index = 0; index < guess.length; index += 1) {
    if (guess[index] === answer[index]) {
      result[index] = "correct";
      continue;
    }
    const count = unmatched.get(answer[index]) ?? 0;
    unmatched.set(answer[index], count + 1);
  }
  for (let index = 0; index < guess.length; index += 1) {
    if (result[index] === "correct") {
      continue;
    }
    const count = unmatched.get(guess[index]) ?? 0;
    if (count > 0) {
      result[index] = "present";
      unmatched.set(guess[index], count - 1);
    }
  }
  return result;
}
__name(evaluateGuess, "evaluateGuess");
function recordGuess(store, { playerId, booth, word, attemptId }) {
  const player = upsertPlayer(store, playerId, "");
  const boothId = normalizeBooth(booth);
  const guess = normalizeWord(word);
  if (!player || !boothId || !guess) {
    return { error: 400 };
  }
  const attempt = findPlayerAttempt(store, player.id, boothId, attemptId);
  if (!attempt || attempt.status !== "playing" || normalizeGame(attempt.game) !== "wordle" || !attempt.word) {
    return { error: 409 };
  }
  const result = evaluateGuess(guess, attempt.word);
  const timestamp = now();
  attempt.guesses.push({ word: guess, result, at: timestamp });
  if (guess === attempt.word) {
    attempt.status = "won";
    attempt.endedAt = timestamp;
  }
  return {
    attempt,
    result,
    status: attempt.status,
    guessCount: attempt.guesses.length
  };
}
__name(recordGuess, "recordGuess");
function finishAttempt(store, { playerId, booth, won, code, tries, foundWord, attemptId }) {
  const player = upsertPlayer(store, playerId, "");
  const boothId = normalizeBooth(booth);
  if (!player || !boothId) {
    return null;
  }
  const attempt = findPlayerAttempt(store, player.id, boothId, attemptId);
  if (!attempt) {
    return null;
  }
  const timestamp = now();
  const didWin = Boolean(won) || attempt.status === "won";
  if (didWin) {
    attempt.status = "won";
    attempt.code = normalizePassWord(code) || attempt.code || null;
    attempt.solvedWord = normalizeChallengeWord(foundWord, attempt.game) || attempt.solvedWord || null;
  } else {
    attempt.status = "lost";
    attempt.code = null;
  }
  attempt.endedAt = attempt.endedAt || timestamp;
  const reportedTries = Number.isInteger(tries) ? Math.min(Math.max(tries, 1), 9999) : 0;
  attempt.reportedTries = Math.max(attempt.guesses.length, reportedTries);
  return attempt;
}
__name(finishAttempt, "finishAttempt");
function abandonAttempt(store, { playerId, booth, attemptId }) {
  const player = upsertPlayer(store, playerId, "");
  const boothId = normalizeBooth(booth);
  if (!player || !boothId) {
    return null;
  }
  const attempt = findPlayerAttempt(store, player.id, boothId, attemptId);
  if (attempt?.status === "playing") {
    attempt.status = "abandoned";
    attempt.endedAt = now();
  }
  return attempt;
}
__name(abandonAttempt, "abandonAttempt");
function attemptDuration(attempt) {
  if (!attempt?.startedAt) {
    return 0;
  }
  const end = attempt.endedAt ? Date.parse(attempt.endedAt) : Date.now();
  const start = Date.parse(attempt.startedAt);
  return Number.isFinite(end) && Number.isFinite(start) ? Math.max(0, end - start) : 0;
}
__name(attemptDuration, "attemptDuration");
function attemptTries(attempt) {
  const guesses = Array.isArray(attempt?.guesses) ? attempt.guesses.length : 0;
  const reported = Number.isInteger(attempt?.reportedTries) ? attempt.reportedTries : 0;
  return Math.max(guesses, reported);
}
__name(attemptTries, "attemptTries");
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
__name(betterWin, "betterWin");
function answerEntries(attempt) {
  if (normalizeGame(attempt.game) === "sudoku") {
    if (attempt.status !== "won") {
      return [];
    }
    return [
      {
        word: "SUDOKU",
        result: Array.from({ length: 6 }, () => "correct"),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
        sudoku: true
      }
    ];
  }
  if (normalizeGame(attempt.game) === "zip") {
    if (attempt.status !== "won" || !attempt.solvedWord) {
      return [];
    }
    return [
      {
        word: attempt.solvedWord,
        result: Array.from({ length: attempt.solvedWord.length }, () => "correct"),
        at: attempt.endedAt || attempt.startedAt,
        won: true
      }
    ];
  }
  if (normalizeGame(attempt.game) === "clownfish") {
    if (attempt.status !== "won") {
      return [];
    }
    return [
      {
        word: "CLOWNFISH",
        result: Array.from({ length: 9 }, () => "correct"),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
        clownfish: true
      }
    ];
  }
  if (normalizeGame(attempt.game) === "lingo") {
    if (attempt.status !== "won") {
      return [];
    }
    return [
      {
        word: "LINGO",
        result: Array.from({ length: 5 }, () => "correct"),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
        lingo: true
      }
    ];
  }
  if (normalizeGame(attempt.game) === "crossword") {
    if (attempt.status !== "won") {
      return [];
    }
    return [
      {
        word: "CROSSWORD",
        result: Array.from({ length: 9 }, () => "correct"),
        at: attempt.endedAt || attempt.startedAt,
        won: true,
        crossword: true
      }
    ];
  }
  return (attempt.guesses ?? []).map((guess) => ({
    word: guess.word,
    result: guess.result,
    at: guess.at,
    won: guess.word === attempt.word
  }));
}
__name(answerEntries, "answerEntries");
function storageTarget(env) {
  let host = "";
  try {
    host = new URL(env.SUPABASE_URL).host;
  } catch {
    host = env.SUPABASE_URL;
  }
  return { kind: "supabase", host, database: "profiles + app_state" };
}
__name(storageTarget, "storageTarget");
function buildDashboard(store, env) {
  const players = Object.values(store.players);
  const checkpoints = Object.values(store.booths);
  const totalCheckpoints = checkpoints.length;
  const attemptsByPlayer = /* @__PURE__ */ new Map();
  const attemptsByBooth = /* @__PURE__ */ new Map();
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
    const wins = /* @__PURE__ */ new Map();
    const checkpointResults = {};
    for (const attempt of attempts) {
      const existingResult = checkpointResults[attempt.booth];
      if (!existingResult || attempt.status === "won" && existingResult.status !== "won" || attempt.status === existingResult.status && String(attempt.endedAt).localeCompare(String(existingResult.endedAt)) > 0) {
        checkpointResults[attempt.booth] = {
          status: attempt.status,
          tries: attemptTries(attempt),
          code: attempt.code,
          durationMs: attemptDuration(attempt),
          endedAt: attempt.endedAt
        };
      }
      if (attempt.status === "won" && betterWin(attempt, wins.get(attempt.booth))) {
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
      [...wins].filter(([, attempt]) => attempt.code).map(([booth, attempt]) => [booth, attempt.code])
    );
    const passWords = Object.keys(codes).length;
    const hasPass = passWords >= PASS_WORD_COUNT;
    const lastAttemptAt = attempts.reduce(
      (latest, attempt) => attempt.endedAt && attempt.endedAt > latest ? attempt.endedAt : latest,
      ""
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
        Math.round(Math.min(passWords, PASS_WORD_COUNT) / PASS_WORD_COUNT * 100)
      ),
      passWords,
      hasPass,
      checkpointResults,
      codes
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
  const leaderboard = playerRows.filter((player) => player.attempts > 0).map((player, index) => ({ ...player, rank: index + 1 }));
  const checkpointRows = checkpoints.map((booth) => {
    const attempts = attemptsByBooth.get(booth.id) ?? [];
    const playerIds = new Set(attempts.map((attempt) => attempt.playerId));
    const winsByPlayer = /* @__PURE__ */ new Map();
    for (const attempt of attempts) {
      if (attempt.status === "won" && betterWin(attempt, winsByPlayer.get(attempt.playerId))) {
        winsByPlayer.set(attempt.playerId, attempt);
      }
    }
    const checkpointLeaderboard = [...winsByPlayer].map(([playerId, attempt]) => ({
      playerId,
      name: store.players[playerId]?.name ?? "Guest",
      tries: attemptTries(attempt),
      durationMs: attemptDuration(attempt),
      endedAt: attempt.endedAt
    })).sort((left, right) => {
      if (left.tries !== right.tries) {
        return left.tries - right.tries;
      }
      if (left.durationMs !== right.durationMs) {
        return left.durationMs - right.durationMs;
      }
      return String(left.endedAt).localeCompare(String(right.endedAt));
    }).slice(0, 10);
    const recentAnswers = [];
    for (const attempt of attempts) {
      for (const answer of answerEntries(attempt)) {
        recentAnswers.push({
          playerId: attempt.playerId,
          playerName: store.players[attempt.playerId]?.name ?? "Guest",
          word: answer.word,
          result: answer.result,
          at: answer.at,
          won: answer.won,
          sudoku: Boolean(answer.sudoku),
          clownfish: Boolean(answer.clownfish),
          lingo: Boolean(answer.lingo),
          crossword: Boolean(answer.crossword),
          attemptStatus: attempt.status
        });
      }
    }
    recentAnswers.sort((left, right) => String(right.at).localeCompare(String(left.at)));
    return {
      id: booth.id,
      title: booth.title,
      code: boothCode(booth),
      word: booth.word || null,
      game: normalizeGame(booth.game),
      letters: normalizeLetters(booth.letters),
      players: playerIds.size,
      clears: winsByPlayer.size,
      attempts: attempts.length,
      leaderboard: checkpointLeaderboard,
      recentAnswers: recentAnswers.slice(0, 10)
    };
  });
  const activity = [];
  for (const attempt of store.attempts) {
    for (const answer of answerEntries(attempt)) {
      activity.push({
        playerId: attempt.playerId,
        playerName: store.players[attempt.playerId]?.name ?? "Guest",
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
        game: normalizeGame(attempt.game)
      });
    }
  }
  activity.sort((left, right) => String(right.at).localeCompare(String(left.at)));
  const clearCount = playerRows.reduce((total, player) => total + player.seals, 0);
  return {
    generatedAt: now(),
    storage: "supabase",
    storageTarget: storageTarget(env),
    storageHealthy: true,
    lastSaveError: null,
    lastSavedAt: now(),
    totals: {
      players: players.length,
      activePlayers: leaderboard.length,
      checkpoints: totalCheckpoints,
      clears: clearCount,
      fullPasses: playerRows.filter((player) => player.hasPass).length,
      answers: activity.length
    },
    totalCheckpoints,
    passWordsRequired: PASS_WORD_COUNT,
    leaderboard,
    players: playerRows,
    checkpoints: checkpointRows,
    activity: activity.slice(0, 80)
  };
}
__name(buildDashboard, "buildDashboard");
function playerProgress(store, playerId) {
  const stages = {};
  for (const attempt of store.attempts) {
    if (attempt.playerId !== playerId || attempt.status !== "won" || typeof attempt.code !== "string" || !attempt.code) {
      continue;
    }
    if (!stages[attempt.booth]) {
      stages[attempt.booth] = {
        id: attempt.booth,
        title: attempt.title,
        code: attempt.code,
        completedAt: attempt.endedAt || attempt.startedAt
      };
    }
  }
  return { stages, verified: false };
}
__name(playerProgress, "playerProgress");

// worker.js
var HOST_SESSION_SECONDS2 = 12 * 60 * 60;
var AUTH_CACHE_MS = 60 * 1e3;
var MUSIC_FILES = [
  "BlankSpace.mp3",
  "BreakFree.mp3",
  "CP2077.mp3",
  "Gnarly.mp3",
  "Gurenge.mp3",
  "IBetMyLife.mp3",
  "LoveMeHarder.mp3",
  "Megalovania.mp3",
  "Starboy.mp3",
  "Style.mp3",
  "SuperMario.mp3"
];
var MUSIC_TITLES = Object.freeze({
  "blankspace.mp3": "Blank Space",
  "breakfree.mp3": "Break Free",
  "cp2077.mp3": "I Really Want to Stay At Your House",
  "gnarly.mp3": "Gnarly",
  "gurenge.mp3": "Gurenge",
  "ibetmylife.mp3": "I Bet My Life",
  "lovemeharder.mp3": "Love Me Harder",
  "megalovania.mp3": "Megalovania",
  "starboy.mp3": "Starboy",
  "style.mp3": "Style",
  "supermario.mp3": "Super Mario Bros. Theme"
});
function musicTitle(fileName) {
  const known = MUSIC_TITLES[String(fileName).toLowerCase()];
  if (known) {
    return known;
  }
  return String(fileName).replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Music";
}
__name(musicTitle, "musicTitle");
var playerAuthCache = /* @__PURE__ */ new Map();
var hostLoginFailures = /* @__PURE__ */ new Map();
var signupAttempts = /* @__PURE__ */ new Map();
var SIGNUP_WINDOW_MS = 10 * 60 * 1e3;
var SIGNUP_MAX_ATTEMPTS = 60;
function now2() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
__name(now2, "now");
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
__name(sleep, "sleep");
function supabaseHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    ...extra
  };
}
__name(supabaseHeaders, "supabaseHeaders");
async function rest(env, path, { method = "GET", body, prefer, headers = {} } = {}) {
  const requestHeaders = supabaseHeaders(env, headers);
  if (body !== void 0) {
    requestHeaders["Content-Type"] = "application/json";
  }
  if (prefer) {
    requestHeaders.Prefer = prefer;
  }
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: requestHeaders,
    body: body === void 0 ? void 0 : JSON.stringify(body)
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!response.ok) {
    const error = new Error(
      data?.message || data?.error_description || `Supabase request failed (${response.status}).`
    );
    error.status = response.status;
    error.details = data;
    throw error;
  }
  return { data, headers: response.headers, status: response.status };
}
__name(rest, "rest");
async function getAuthUser(env, token) {
  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`
    }
  });
  if (!response.ok) {
    return null;
  }
  return response.json();
}
__name(getAuthUser, "getAuthUser");
async function getProfile(env, userId) {
  const { data } = await rest(
    env,
    `profiles?id=eq.${encodeURIComponent(userId)}&select=*`
  );
  return data?.[0] || null;
}
__name(getProfile, "getProfile");
async function upsertProfile(env, profile) {
  const { data } = await rest(env, "profiles?on_conflict=id", {
    method: "POST",
    body: profile,
    prefer: "resolution=merge-duplicates,return=representation"
  });
  return data?.[0] || null;
}
__name(upsertProfile, "upsertProfile");
async function updateProfile(env, userId, patch) {
  const { data } = await rest(
    env,
    `profiles?id=eq.${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      body: patch,
      prefer: "return=representation"
    }
  );
  return data?.[0] || null;
}
__name(updateProfile, "updateProfile");
function profilePictureFromAuthUser(user) {
  const metadata = user?.user_metadata || {};
  return safeGooglePicture(metadata.avatar_url || metadata.picture || "");
}
__name(profilePictureFromAuthUser, "profilePictureFromAuthUser");
function profileNameFromAuthUser(user) {
  const metadata = user?.user_metadata || {};
  const requested = sanitizeName(
    metadata.name || metadata.full_name || metadata.display_name || ""
  );
  if (requested) {
    return requested;
  }
  const email = normalizeEmail(user?.email || "");
  const local = email ? sanitizeName(email.split("@")[0].replace(/[._-]+/g, " ")) : "";
  return local || "Hunter";
}
__name(profileNameFromAuthUser, "profileNameFromAuthUser");
function playerIdForAuthUser(userId) {
  const clean = String(userId || "").replace(/[^A-Za-z0-9_-]/g, "");
  return `P-${clean}`.slice(0, 40);
}
__name(playerIdForAuthUser, "playerIdForAuthUser");
function profileToUser(profile) {
  if (!profile) {
    return null;
  }
  return {
    id: profile.id,
    playerId: profile.player_id,
    name: profile.name,
    email: profile.email || "",
    picture: profile.picture || "",
    provider: profile.provider === "google" ? "google" : "manual",
    passPhrase: Array.isArray(profile.pass_phrase) ? profile.pass_phrase.slice(0, 5) : null
  };
}
__name(profileToUser, "profileToUser");
function publicUser(user) {
  if (!user) {
    return null;
  }
  return {
    id: user.playerId,
    name: user.name,
    email: user.email,
    picture: user.picture,
    source: user.provider === "google" ? "google" : "manual",
    passPhrase: user.passPhrase
  };
}
__name(publicUser, "publicUser");
async function ensureProfile(env, authUser) {
  const existing = await getProfile(env, authUser.id);
  const rawEmail = normalizeEmail(authUser.email || "");
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : "";
  const provider = authUser.app_metadata?.provider === "google" ? "google" : "manual";
  const picture = profilePictureFromAuthUser(authUser);
  const name = existing?.name || profileNameFromAuthUser(authUser);
  const timestamp = now2();
  const profile = {
    id: authUser.id,
    player_id: existing?.player_id || playerIdForAuthUser(authUser.id),
    name,
    email: email || existing?.email || "",
    provider: existing?.provider || provider,
    picture: existing?.picture || picture || null,
    pass_phrase: Array.isArray(existing?.pass_phrase) ? existing.pass_phrase : null,
    created_at: existing?.created_at || timestamp,
    last_login: timestamp
  };
  const needsWrite = !existing || existing.email !== profile.email || existing.provider !== profile.provider || existing.name !== profile.name || (existing.picture || null) !== profile.picture;
  const saved = needsWrite ? await upsertProfile(env, profile) : existing;
  return profileToUser(saved);
}
__name(ensureProfile, "ensureProfile");
async function getPlayerUser(request, env) {
  const token = bearerToken(request);
  if (!token) {
    return null;
  }
  const cacheKey = await hashToken(token);
  const cached = playerAuthCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }
  const authUser = await getAuthUser(env, token);
  if (!authUser?.id) {
    playerAuthCache.delete(cacheKey);
    return null;
  }
  const user = await ensureProfile(env, authUser);
  playerAuthCache.set(cacheKey, {
    user,
    expiresAt: Date.now() + AUTH_CACHE_MS
  });
  if (playerAuthCache.size > 1e3) {
    const timestamp = Date.now();
    for (const [key, entry] of playerAuthCache) {
      if (entry.expiresAt <= timestamp) {
        playerAuthCache.delete(key);
      }
    }
  }
  return user;
}
__name(getPlayerUser, "getPlayerUser");
async function requirePlayer(request, env) {
  const user = await getPlayerUser(request, env);
  if (!user) {
    return { error: json({ error: "Please sign in first." }, 401) };
  }
  return { user };
}
__name(requirePlayer, "requirePlayer");
async function getStateRow(env) {
  const { data } = await rest(env, "app_state?id=eq.1&select=state,updated_at");
  return data?.[0] || null;
}
__name(getStateRow, "getStateRow");
async function saveStateRow(env, state, expectedUpdatedAt) {
  const updatedAt = now2();
  if (!expectedUpdatedAt) {
    try {
      const { data: data2 } = await rest(env, "app_state", {
        method: "POST",
        body: { id: 1, state, updated_at: updatedAt },
        prefer: "return=representation"
      });
      return data2?.[0] || null;
    } catch (error) {
      if (error.status === 409) {
        return null;
      }
      throw error;
    }
  }
  const { data } = await rest(
    env,
    `app_state?id=eq.1&updated_at=eq.${encodeURIComponent(expectedUpdatedAt)}`,
    {
      method: "PATCH",
      body: { state, updated_at: updatedAt },
      prefer: "return=representation"
    }
  );
  return data?.[0] || null;
}
__name(saveStateRow, "saveStateRow");
async function mutateState(env, mutator) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const row = await getStateRow(env);
    const store = normalizeStore(row?.state || {});
    const result = mutator(store);
    if (result?.error) {
      return result;
    }
    const saved = await saveStateRow(env, store, row?.updated_at || null);
    if (saved) {
      return result;
    }
    await sleep(20 + Math.random() * 50);
  }
  throw new Error("The event state changed too often. Try again.");
}
__name(mutateState, "mutateState");
async function countProfiles(env) {
  const { data } = await rest(env, "profiles?select=id");
  return Array.isArray(data) ? data.length : 0;
}
__name(countProfiles, "countProfiles");
function hostFailureKey(request) {
  return request.headers.get("cf-connecting-ip") || String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
}
__name(hostFailureKey, "hostFailureKey");
function hostLoginBlocked(key) {
  const record = hostLoginFailures.get(key);
  if (!record) {
    return false;
  }
  if (record.resetAt <= Date.now()) {
    hostLoginFailures.delete(key);
    return false;
  }
  return record.count >= 8;
}
__name(hostLoginBlocked, "hostLoginBlocked");
function recordHostFailure(key) {
  const current = hostLoginFailures.get(key);
  if (!current || current.resetAt <= Date.now()) {
    hostLoginFailures.set(key, { count: 1, resetAt: Date.now() + 10 * 60 * 1e3 });
    return;
  }
  current.count += 1;
}
__name(recordHostFailure, "recordHostFailure");
function clearHostFailures(key) {
  hostLoginFailures.delete(key);
}
__name(clearHostFailures, "clearHostFailures");
function signupBlocked(key) {
  const record = signupAttempts.get(key);
  if (!record) {
    return false;
  }
  if (record.resetAt <= Date.now()) {
    signupAttempts.delete(key);
    return false;
  }
  return record.count >= SIGNUP_MAX_ATTEMPTS;
}
__name(signupBlocked, "signupBlocked");
function recordSignupAttempt(key) {
  const current = signupAttempts.get(key);
  if (!current || current.resetAt <= Date.now()) {
    signupAttempts.set(key, { count: 1, resetAt: Date.now() + SIGNUP_WINDOW_MS });
    return;
  }
  current.count += 1;
}
__name(recordSignupAttempt, "recordSignupAttempt");
function musicTracks() {
  return MUSIC_FILES.map((name) => ({
    id: `assets/${name}`,
    name,
    title: musicTitle(name),
    url: `/assets/${encodeURIComponent(name)}`,
    default: name === "Megalovania.mp3"
  })).sort(
    (left, right) => Number(right.default) - Number(left.default) || left.name.localeCompare(right.name)
  );
}
__name(musicTracks, "musicTracks");
function storageTarget2(env) {
  let host = "";
  try {
    host = new URL(env.SUPABASE_URL).host;
  } catch {
    host = env.SUPABASE_URL;
  }
  return { kind: "supabase", host, database: "profiles + app_state" };
}
__name(storageTarget2, "storageTarget");
async function createConfirmedAuthUser(env, { email, password, name }) {
  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { name }
    })
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!response.ok) {
    const message = String(data?.msg || data?.message || data?.error_description || "");
    const code = String(data?.code || data?.error_code || "");
    if (response.status === 422 || code === "email_exists" || /already|registered|exists/i.test(message)) {
      const error2 = new Error(
        "That email is already registered. If it uses Google, continue with Google instead."
      );
      error2.status = 409;
      throw error2;
    }
    const error = new Error("Account creation is temporarily unavailable. Try again.");
    error.status = response.status >= 500 ? 502 : 400;
    throw error;
  }
  if (!data?.id) {
    const error = new Error("Account creation is temporarily unavailable. Try again.");
    error.status = 502;
    throw error;
  }
  return data;
}
__name(createConfirmedAuthUser, "createConfirmedAuthUser");
async function signInWithPasswordGrant(env, email, password) {
  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ email, password })
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!response.ok || !data?.access_token || !data?.refresh_token) {
    const error = new Error("Account created. Please log in with your new password.");
    error.status = 502;
    throw error;
  }
  return data;
}
__name(signInWithPasswordGrant, "signInWithPasswordGrant");
async function handleAuthRegister(request, env) {
  const key = hostFailureKey(request);
  if (signupBlocked(key)) {
    return json({ error: "Too many sign-up attempts. Try again later." }, 429);
  }
  recordSignupAttempt(key);
  const body = await readJson(request);
  const name = sanitizeName(body.name);
  const email = normalizeEmail(body.email);
  const password = String(body.password ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) {
    return json({ error: "Enter a valid email address." }, 400);
  }
  if (name.length < 2) {
    return json({ error: "Use a display name between 2 and 24 characters." }, 400);
  }
  if (password.length < 10 || password.length > 128 || !/[a-z]/i.test(password) || !/[0-9]/.test(password)) {
    return json({ error: "Use at least 10 characters with one letter and one number." }, 400);
  }
  await createConfirmedAuthUser(env, { email, password, name });
  const session = await signInWithPasswordGrant(env, email, password);
  return json({
    ok: true,
    session: {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: session.expires_in,
      token_type: session.token_type
    }
  });
}
__name(handleAuthRegister, "handleAuthRegister");
async function handleAuthMe(request, env) {
  const user = await getPlayerUser(request, env);
  if (!user) {
    return json({ authenticated: false });
  }
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});
  return json({
    authenticated: true,
    user: publicUser(user),
    progress: playerProgress(store, user.playerId)
  });
}
__name(handleAuthMe, "handleAuthMe");
async function handleProfilePhoto(request, env, user) {
  const body = await readJson(request);
  const picture = String(body.picture ?? "");
  if (!isProfilePicture(picture)) {
    return json({ error: "Choose a valid cropped image under 300 KB." }, 400);
  }
  const updated = await updateProfile(env, user.id, { picture });
  playerAuthCache.clear();
  const updatedUser = profileToUser(updated);
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});
  return json({
    ok: true,
    user: publicUser(updatedUser),
    progress: playerProgress(store, updatedUser.playerId)
  });
}
__name(handleProfilePhoto, "handleProfilePhoto");
async function handleProfileReset(request, env, user) {
  const result = await mutateState(env, (store) => {
    const before = store.attempts.length;
    store.attempts = store.attempts.filter(
      (attempt) => attempt.playerId !== user.playerId
    );
    return { removedAttempts: before - store.attempts.length };
  });
  await updateProfile(env, user.id, { pass_phrase: null }).catch(() => null);
  playerAuthCache.clear();
  return json({
    ok: true,
    removedAttempts: result.removedAttempts,
    progress: { stages: {}, verified: false }
  });
}
__name(handleProfileReset, "handleProfileReset");
async function handleProfilePassPhrase(request, env, user) {
  const body = await readJson(request);
  const words = Array.isArray(body.words) ? body.words.map((word) => String(word ?? "").trim().toLowerCase()).slice(0, 5) : [];
  if (words.length !== 5 || words.some((word) => !/^[a-z]{1,24}$/.test(word))) {
    return json({ error: "That Pass sentence is not valid." }, 400);
  }
  await updateProfile(env, user.id, { pass_phrase: words });
  playerAuthCache.clear();
  return json({ ok: true, passPhrase: words });
}
__name(handleProfilePassPhrase, "handleProfilePassPhrase");
async function handleStageStart(request, env, user) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const attempt = startAttempt(store, {
      ...body,
      playerId: user.playerId,
      playerName: user.name
    });
    return attempt ? { attempt } : { error: 400 };
  });
  if (result.error) {
    return json({ error: "The stage details are not valid." }, result.error);
  }
  return json({
    ok: true,
    attemptId: result.attempt.id,
    booth: result.attempt.booth,
    startedAt: result.attempt.startedAt
  });
}
__name(handleStageStart, "handleStageStart");
async function handleStageGuess(request, env, user) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const guess = recordGuess(store, {
      ...body,
      playerId: user.playerId
    });
    return guess.error ? guess : { guess };
  });
  if (result.error) {
    return json({ error: "That guess could not be recorded." }, result.error);
  }
  return json({
    ok: true,
    result: result.guess.result,
    status: result.guess.status,
    guessCount: result.guess.guessCount
  });
}
__name(handleStageGuess, "handleStageGuess");
async function handleStageFinish(request, env, user) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const attempt = finishAttempt(store, {
      ...body,
      playerId: user.playerId
    });
    return attempt ? { attempt } : { error: 404 };
  });
  if (result.error) {
    return json({ error: "That stage attempt was not found." }, result.error);
  }
  return json({
    ok: true,
    status: result.attempt.status,
    code: result.attempt.code
  });
}
__name(handleStageFinish, "handleStageFinish");
async function handleStageAbandon(request, env, user) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const attempt = abandonAttempt(store, {
      ...body,
      playerId: user.playerId
    });
    return attempt ? { attempt } : { error: 404 };
  });
  if (result.error) {
    return json({ error: "That stage attempt was not found." }, result.error);
  }
  return json({ ok: true, status: result.attempt.status });
}
__name(handleStageAbandon, "handleStageAbandon");
async function handleBoothRegister(request, env) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const booth = registerBooth(
      store,
      body.id,
      body.title,
      body.game,
      body.letters,
      body.code
    );
    if (!booth) {
      return { error: 400 };
    }
    if (booth.conflict) {
      return { conflict: booth.booth };
    }
    if (booth.codeConflict) {
      return { codeConflict: booth.booth, code: booth.code };
    }
    return { booth, warning: booth.warning || null };
  });
  if (result.error) {
    return json({ error: "The booth details are not valid." }, result.error);
  }
  if (result.conflict) {
    return json(
      {
        error: `Booth ${result.conflict.id} is already registered as ${String(
          result.conflict.game
        ).toUpperCase()}. Use a new booth ID or keep its existing game and letters.`,
        booth: result.conflict
      },
      409
    );
  }
  if (result.codeConflict) {
    return json(
      {
        error: `That booth code is already used by booth ${result.codeConflict.id}. Choose a different code.`,
        booth: result.codeConflict,
        code: result.code
      },
      409
    );
  }
  return json({ ok: true, booth: result.booth, warning: result.warning || null });
}
__name(handleBoothRegister, "handleBoothRegister");
async function handleHostLogin(request, env) {
  const key = hostFailureKey(request);
  if (hostLoginBlocked(key)) {
    return json({ error: "Too many attempts. Try again later." }, 429);
  }
  if (!env.HOST_COOKIE_SECRET) {
    return json({ error: "HOST_COOKIE_SECRET is not configured." }, 500);
  }
  if (String(env.HOST_PASSWORD || "").length < 10) {
    return json({ error: "HOST_PASSWORD must be at least 10 characters." }, 500);
  }
  const body = await readJson(request);
  const username = String(body.username ?? "").trim();
  if (username !== String(env.HOST_USER || "admin") || !await passwordMatches(body.password, env.HOST_PASSWORD)) {
    recordHostFailure(key);
    return json({ error: "Incorrect username or password." }, 401);
  }
  clearHostFailures(key);
  const token = await createHostToken(env);
  return json(
    { ok: true },
    200,
    { "Set-Cookie": hostCookie(request, token, HOST_SESSION_SECONDS2) }
  );
}
__name(handleHostLogin, "handleHostLogin");
async function handleHostDashboard(request, env) {
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});
  const dashboard = buildDashboard(store, env);
  return json(dashboard);
}
__name(handleHostDashboard, "handleHostDashboard");
async function handleHostDiagnostics(request, env) {
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});
  const profiles = await countProfiles(env);
  return json({
    generatedAt: now2(),
    storage: "supabase",
    target: storageTarget2(env),
    database: {
      profiles,
      stateBytes: row?.state ? JSON.stringify(row.state).length : 0,
      stateUpdatedAt: row?.updated_at || null
    },
    state: {
      players: Object.keys(store.players).length,
      booths: Object.keys(store.booths).length,
      attempts: store.attempts.length
    },
    build: env.BUILD_ID || "worker-1",
    save: { healthy: true, lastError: null, lastSavedAt: now2() }
  });
}
__name(handleHostDiagnostics, "handleHostDiagnostics");
async function handleBoothLookup(request, env, url) {
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});
  const booth = findBoothByCode(store, url.searchParams.get("code"));
  if (!booth) {
    return json({ error: "No booth matches that code." }, 404);
  }
  return json({
    booth: {
      id: booth.id,
      title: booth.title,
      game: booth.game,
      letters: booth.letters,
      word: booth.word || null
    }
  });
}
__name(handleBoothLookup, "handleBoothLookup");
async function handleApi(request, env, url) {
  if (request.method === "POST" && !requestOriginAllowed(request, url)) {
    return json({ error: "Request origin is not allowed." }, 403);
  }
  if (request.method === "GET" && url.pathname === "/api/config") {
    return json({
      supabaseUrl: env.SUPABASE_URL,
      supabaseAnonKey: env.SUPABASE_ANON_KEY,
      storage: "supabase",
      storageHealthy: true
    });
  }
  if (request.method === "GET" && url.pathname === "/api/build") {
    return json({ build: env.BUILD_ID || "worker-1" });
  }
  if (request.method === "GET" && url.pathname === "/api/music") {
    return json({ tracks: musicTracks() });
  }
  if (request.method === "GET" && url.pathname === "/api/auth/me") {
    return handleAuthMe(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/auth/register") {
    return handleAuthRegister(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/host/login") {
    return handleHostLogin(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/host/logout") {
    return json({ ok: true }, 200, { "Set-Cookie": clearHostCookie(request) });
  }
  if (request.method === "GET" && url.pathname === "/api/host/session") {
    return json({ authenticated: Boolean(await getHostSession(request, env)) });
  }
  if (request.method === "GET" && url.pathname === "/api/host/dashboard") {
    if (!await getHostSession(request, env)) {
      return json({ error: "Host login required." }, 401);
    }
    return handleHostDashboard(request, env);
  }
  if (request.method === "GET" && url.pathname === "/api/host/diagnostics") {
    if (!await getHostSession(request, env)) {
      return json({ error: "Host login required." }, 401);
    }
    return handleHostDiagnostics(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/booths") {
    if (!await getHostSession(request, env)) {
      return json({ error: "Host login required." }, 401);
    }
    return handleBoothRegister(request, env);
  }
  if (request.method === "GET" && url.pathname === "/api/booths/resolve") {
    return handleBoothLookup(request, env, url);
  }
  const player = await requirePlayer(request, env);
  if (player.error) {
    return player.error;
  }
  if (request.method === "POST" && url.pathname === "/api/profile/photo") {
    return handleProfilePhoto(request, env, player.user);
  }
  if (request.method === "POST" && url.pathname === "/api/profile/passphrase") {
    return handleProfilePassPhrase(request, env, player.user);
  }
  if (request.method === "POST" && url.pathname === "/api/profile/reset") {
    return handleProfileReset(request, env, player.user);
  }
  if (request.method === "POST" && url.pathname === "/api/stages/start") {
    return handleStageStart(request, env, player.user);
  }
  if (request.method === "POST" && url.pathname === "/api/stages/guess") {
    return handleStageGuess(request, env, player.user);
  }
  if (request.method === "POST" && url.pathname === "/api/stages/finish") {
    return handleStageFinish(request, env, player.user);
  }
  if (request.method === "POST" && url.pathname === "/api/stages/abandon") {
    return handleStageAbandon(request, env, player.user);
  }
  return json({ error: "API route not found." }, 404);
}
__name(handleApi, "handleApi");
function safeAssetPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("\0")) {
    return null;
  }
  if (decoded === "/" || decoded === "") {
    return "/index.html";
  }
  if (decoded === "/host" || decoded === "/host/") {
    return "/host.html";
  }
  if (decoded === "/index.html" || decoded === "/host.html") {
    return decoded;
  }
  if (!/^\/(css|js|assets)\//.test(decoded)) {
    return null;
  }
  if (decoded.split(/[\\/]/).some((segment) => segment === ".." || segment.startsWith("."))) {
    return null;
  }
  return decoded;
}
__name(safeAssetPath, "safeAssetPath");
async function serveAsset(request, env, url, pathname) {
  const assetUrl = new URL(pathname + url.search, url.origin);
  const assetRequest = new Request(assetUrl.toString(), {
    method: request.method,
    headers: request.headers
  });
  const response = await env.ASSETS.fetch(assetRequest);
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
__name(serveAsset, "serveAsset");
var worker_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/health") {
        try {
          await rest(env, "app_state?id=eq.1&select=id");
          return json({
            ok: true,
            storage: "supabase",
            database: "connected",
            save: "ok"
          });
        } catch (error) {
          return json(
            {
              ok: false,
              storage: "supabase",
              database: "unavailable"
            },
            503
          );
        }
      }
      if (url.pathname.startsWith("/api/")) {
        return await handleApi(request, env, url);
      }
      const assetPath = safeAssetPath(url.pathname);
      if (!assetPath) {
        return json({ error: "Not found." }, 404);
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed." }, 405);
      }
      return await serveAsset(request, env, url, assetPath);
    } catch (error) {
      console.error("[worker]", error);
      return serverError(error);
    }
  }
};
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map

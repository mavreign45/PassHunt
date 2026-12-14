import { sanitizeName } from './http.js';
import {
  applyPartyMove,
  applyPartyTimeout,
  createPartyState,
  expectedPassWord,
  isPartyTurnExpired,
  partyFirstTurnMs,
  partyPublicState,
  partyRevealMs,
  partyTries,
  partyTurnMs,
  validatePartyState,
} from '../lib/party-games.mjs';

export const PASS_WORD_COUNT = 5;

const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{6,40}$/;
const BOOTH_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,15}$/;
const BOOTH_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
const WORD_PATTERN = /^[A-Z]{5}$/;
const CHALLENGE_WORD_PATTERN = /^[A-Z]{5,7}$/;
const LOBBY_CODE_PATTERN = /^[A-Z0-9]{6}$/;
const LOBBY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LOBBY_MAX_MEMBERS = 3;
const LOBBY_TTL_MS = 24 * 60 * 60 * 1000;
const LOBBY_CLOSED_TTL_MS = 30 * 60 * 1000;
const MEMBER_HEARTBEAT_MS = 20 * 1000;
const LEADER_IDLE_MS = 2 * 60 * 1000;
// Finished attempts older than this are dropped from the event state.
const ATTEMPT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOBBY_CODE_WORDS = new Set(['wordle', 'zip']);

function now() {
  return new Date().toISOString();
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function createStore() {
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

export function pruneAttempts(store, nowMs = Date.now()) {
  if (!Array.isArray(store.attempts)) {
    store.attempts = [];
    return 0;
  }

  const before = store.attempts.length;
  store.attempts = store.attempts.filter((attempt) => {
    if (!attempt || typeof attempt !== 'object') {
      return false;
    }

    if (attempt.status === 'playing') {
      return true;
    }

    const ended = Date.parse(attempt.endedAt || attempt.startedAt || '') || 0;
    return ended === 0 || nowMs - ended < ATTEMPT_TTL_MS;
  });

  return before - store.attempts.length;
}

export function normalizeStore(value) {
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

function normalizeBooth(value) {
  const booth = String(value ?? '').trim().toUpperCase();
  return BOOTH_PATTERN.test(booth) ? booth : null;
}

function normalizeBoothCodeValue(value) {
  const code = String(value ?? '').trim().toUpperCase();
  return BOOTH_CODE_PATTERN.test(code) ? code : null;
}

export function normalizeBoothCode(value) {
  return normalizeBoothCodeValue(value);
}

export function defaultBoothCode(idValue, gameValue, lettersValue = 5) {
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

export function boothCode(booth) {
  if (!booth) {
    return null;
  }

  return (
    normalizeBoothCodeValue(booth.code) ||
    defaultBoothCode(booth.id, booth.game, booth.letters)
  );
}

export function findBoothByCode(store, value) {
  const code = normalizeBoothCodeValue(value);

  if (code) {
    for (const booth of Object.values(store?.booths ?? {})) {
      if (boothCode(booth) === code) {
        return booth;
      }
    }
  }

  const boothId = normalizeBooth(value);
  return (boothId && store?.booths?.[boothId]) || null;
}

function normalizeWord(value) {
  const word = String(value ?? '').trim().toUpperCase();
  return WORD_PATTERN.test(word) ? word : null;
}

function normalizePassWord(value) {
  const word = String(value ?? '').trim().toLowerCase();
  return /^[a-z]{1,24}$/.test(word) ? word : null;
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

function normalizeLetters(value) {
  const letters = Number(value);
  return [5, 6, 7].includes(letters) ? letters : 5;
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

function cleanTitle(value, fallback) {
  const title = String(value ?? '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);

  return title || fallback;
}

function upsertPlayer(store, playerId, playerName) {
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

function normalizePhone(value) {
  const phone = String(value ?? '')
    .replace(/[^\d+()\-\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return phone.replace(/\D/g, '').length >= 5 ? phone : '';
}

function normalizeFullName(value) {
  return String(value ?? '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function normalizeGmail(value) {
  const email = String(value ?? '').trim().toLowerCase().slice(0, 120);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

function normalizeLocation(value) {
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

export function recordPlayerPresence(store, user, presence) {
  if (!user?.playerId) {
    return null;
  }

  const player = upsertPlayer(store, user.playerId, user.name);

  if (!player) {
    return null;
  }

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
  player.presence = {
    ...presence,
    at: now(),
  };
  player.lastLoginAt = player.presence.at;
  player.loginCount = (Number.isInteger(player.loginCount) ? player.loginCount : 0) + 1;
  return player;
}

export function setPlayerCheckin(
  store,
  user,
  { phone, fullName, gmail, gmailName, location, photo } = {},
) {
  const player = upsertPlayer(store, user.playerId, user.name);

  if (!player) {
    return { error: 400, message: 'That player could not be identified.' };
  }

  const cleanPhone = normalizePhone(phone);
  const cleanFullName = normalizeFullName(fullName);
  const cleanGmail = normalizeGmail(gmail);
  const cleanGmailName = normalizeFullName(gmailName);

  if (String(phone || '').trim() && !cleanPhone) {
    return { error: 400, message: 'Enter a valid phone number.' };
  }

  if (String(gmail || '').trim() && !cleanGmail) {
    return { error: 400, message: 'Enter a valid Gmail address.' };
  }

  const cleanLocation = normalizeLocation(location);
  const cleanPhoto = String(photo || '');

  if (cleanPhone) {
    player.phone = cleanPhone;
  }

  if (cleanFullName) {
    player.fullName = cleanFullName;
  }

  if (cleanGmail) {
    player.gmail = cleanGmail;
  }

  if (cleanGmailName) {
    player.gmailName = cleanGmailName;
  }

  if (cleanLocation) {
    player.checkin = cleanLocation;
  }

  if (cleanPhoto) {
    player.checkinPhoto = cleanPhoto;
    player.checkinPhotoAt = now();
  }

  player.checkinAt = now();
  return { player };
}

export function registerBooth(
  store,
  boothValue,
  titleValue,
  gameValue = 'wordle',
  lettersValue = 5,
  codeValue = '',
) {
  const id = normalizeBooth(boothValue);

  if (!id) {
    return null;
  }

  const timestamp = now();
  const existing = store.booths[id];
  const game = normalizeGame(gameValue);
  const letters = game === 'zip' ? normalizeLetters(lettersValue) : 5;
  const existingGame = existing ? normalizeGame(existing.game) : null;
  const existingLetters = existing ? normalizeLetters(existing.letters) : 5;
  const changesGame =
    Boolean(existing) &&
    (existingGame !== game || (game === 'zip' && existingLetters !== letters));

  if (existing && changesGame) {
    const hasAttempts = store.attempts.some((attempt) => attempt.booth === id);

    if (hasAttempts) {
      return { conflict: true, booth: existing };
    }
  }

  const explicitCode = normalizeBoothCodeValue(codeValue);
  const existingCode = normalizeBoothCodeValue(existing?.code);
  const previousDefault = existing
    ? defaultBoothCode(id, existingGame, existingLetters)
    : null;
  let code = explicitCode || defaultBoothCode(id, game, letters);

  if (!explicitCode && existingCode && (!changesGame || existingCode !== previousDefault)) {
    code = existingCode;
  }
  const codeOwner = Object.values(store.booths).find(
    (candidate) => candidate && candidate.id !== id && boothCode(candidate) === code,
  );

  if (codeOwner) {
    return { codeConflict: true, booth: codeOwner, code };
  }

  const booth = {
    id,
    game,
    letters,
    code,
    title:
      cleanTitle(titleValue, '') || existing?.title || `Pass Hunt ${id}`,
    random: true,
    createdAt: existing?.createdAt || timestamp,
    updatedAt: timestamp,
  };
  store.booths[id] = booth;

  return {
    ...booth,
    warning: code === id ? 'booth-code-matches-id' : null,
    updated: Boolean(existing),
  };
}

function findLatestAttempt(store, playerId, booth) {
  for (let index = store.attempts.length - 1; index >= 0; index -= 1) {
    const attempt = store.attempts[index];

    if (attempt.playerId === playerId && attempt.booth === booth) {
      return attempt;
    }
  }

  return null;
}

function findPlayerAttempt(store, playerId, booth, attemptId) {
  const id = String(attemptId ?? '').trim();

  if (!id) {
    return findLatestAttempt(store, playerId, booth);
  }

  const attempt = store.attempts.find(
    (candidate) => candidate.id === id && candidate.playerId === playerId,
  );

  return attempt && attempt.booth === booth ? attempt : null;
}

export function startAttempt(store, { playerId, playerName, booth, word, game }) {
  const player = upsertPlayer(store, playerId, playerName);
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

  const answer =
    mode === 'sudoku' ||
    mode === 'clownfish' ||
    mode === 'lingo' ||
    mode === 'crossword'
      ? null
      : normalizeChallengeWord(word, mode);
  const size = mode === 'zip' ? normalizeLetters(boothRecord.letters) : 5;

  if (
    mode !== 'sudoku' &&
    mode !== 'clownfish' &&
    mode !== 'lingo' &&
    mode !== 'crossword' &&
    !answer
  ) {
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

export function recordGuess(store, { playerId, booth, word, attemptId }) {
  const player = upsertPlayer(store, playerId, '');
  const boothId = normalizeBooth(booth);
  const guess = normalizeWord(word);

  if (!player || !boothId || !guess) {
    return { error: 400 };
  }

  const attempt = findPlayerAttempt(store, player.id, boothId, attemptId);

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

export function finishAttempt(
  store,
  { playerId, booth, won, code, tries, foundWord, attemptId, passPhrase },
) {
  const player = upsertPlayer(store, playerId, '');
  const boothId = normalizeBooth(booth);

  if (!player || !boothId) {
    return null;
  }

  const attempt = findPlayerAttempt(store, player.id, boothId, attemptId);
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
          ? expectedPassWord(store.attempts, player.id, passPhrase)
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

export function abandonAttempt(store, { playerId, booth, attemptId }) {
  const player = upsertPlayer(store, playerId, '');
  const boothId = normalizeBooth(booth);

  if (!player || !boothId) {
    return null;
  }

  const attempt = findPlayerAttempt(store, player.id, boothId, attemptId);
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

export function findLobbyByCode(store, value) {
  const code = normalizeLobbyCode(value);
  return code ? store.lobbies[code] || null : null;
}

function findLobbyForPlayer(store, playerId) {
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

function pruneLobbies(store) {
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

function newLobbyCode(store) {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    let code = '';

    for (const byte of bytes) {
      code += LOBBY_CODE_ALPHABET[byte % LOBBY_CODE_ALPHABET.length];
    }

    if (!store.lobbies[code]) {
      return code;
    }
  }

  return null;
}

function memberLastSeen(member) {
  return Date.parse(member?.lastSeen || member?.joinedAt || '') || 0;
}

export function shouldTouchPresence(lobby, playerId, now = Date.now()) {
  const member = lobby?.members?.find((entry) => entry.playerId === playerId);
  return Boolean(member) && now - memberLastSeen(member) >= MEMBER_HEARTBEAT_MS;
}

export function touchMemberPresence(lobby, playerId, now = Date.now()) {
  if (!shouldTouchPresence(lobby, playerId, now)) {
    return false;
  }

  const member = lobby.members.find((entry) => entry.playerId === playerId);
  member.lastSeen = new Date(now).toISOString();
  return true;
}

function idleLeaderCandidate(lobby, now) {
  if (!lobby || lobby.status !== 'active' || lobby.members.length < 2) {
    return null;
  }

  const leader = lobby.members.find((member) => member.playerId === lobby.leaderId);

  if (!leader) {
    return lobby.members[0];
  }

  if (now - memberLastSeen(leader) < LEADER_IDLE_MS) {
    return null;
  }

  const index = lobby.members.indexOf(leader);

  for (let offset = 1; offset < lobby.members.length; offset += 1) {
    const member = lobby.members[(index + offset) % lobby.members.length];

    if (now - memberLastSeen(member) < LEADER_IDLE_MS) {
      return member;
    }
  }

  return null;
}

export function shouldPromoteIdleLeader(lobby, now = Date.now()) {
  return Boolean(idleLeaderCandidate(lobby, now));
}

export function promoteIdleLeader(lobby, now = Date.now()) {
  const candidate = idleLeaderCandidate(lobby, now);

  if (!candidate) {
    return false;
  }

  lobby.leaderId = candidate.playerId;
  touchLobby(lobby);
  return true;
}

function touchLobby(lobby) {
  lobby.updatedAt = now();
  lobby.version = (Number.isInteger(lobby.version) ? lobby.version : 0) + 1;
  return lobby;
}

export function playerPictureUrl(playerId) {
  return profileIdFromPlayerId(playerId) ? `/api/players/${playerId}/picture` : '';
}

export function profileIdFromPlayerId(playerId) {
  const match = /^P-([A-Za-z0-9_-]{1,36})$/.exec(String(playerId ?? ''));
  return match ? match[1] : null;
}

export function publicLobby(lobby, viewerId) {
  const turnPlayer = lobbyTurnPlayer(lobby);
  const leader = lobby.members.find((member) => member.playerId === lobby.leaderId) || null;
  const projectGame = (game) => {
    if (!game) {
      return null;
    }

    const kind = normalizeGame(game.kind || lobby.stage?.game);

    return {
      kind,
      state: partyPublicState(kind, game.state),
      status: game.status || 'playing',
      version: Number.isInteger(game.version) ? game.version : 0,
      startedAt: game.startedAt || null,
      startedBy: game.startedBy || null,
      lastMove: game.lastMove || null,
      remainingMs: Number.isFinite(game.deadline)
        ? Math.max(
            0,
            game.deadline -
              Date.now() -
              (Number.isFinite(game.revealUntil)
                ? Math.max(0, game.revealUntil - Date.now())
                : 0),
          )
        : null,
    };
  };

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
    game: projectGame(lobby.game),
    lastGame: projectGame(lobby.lastGame),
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

export function createLobby(
  store,
  { playerId, playerName, name, passPhrase, fallbackPassPhrase },
) {
  const player = upsertPlayer(store, playerId, playerName);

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

  pruneLobbies(store);
  const existing = findLobbyForPlayer(store, player.id);

  if (existing) {
    return { lobby: existing, existing: true };
  }

  const code = newLobbyCode(store);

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
        lastSeen: timestamp,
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

export function lobbyHasStarted(lobby) {
  return Boolean(
    lobby?.stage ||
      lobby?.game ||
      (Array.isArray(lobby?.collected) && lobby.collected.length > 0),
  );
}

export function joinLobby(store, { code, playerId, playerName }) {
  const lobby = findLobbyByCode(store, code);

  if (!lobby) {
    return { error: 404, message: 'No party matches that code.' };
  }

  if (lobby.status === 'closed') {
    return { error: 410, message: 'That party has ended.' };
  }

  const player = upsertPlayer(store, playerId, playerName);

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

  const other = findLobbyForPlayer(store, player.id);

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
    lastSeen: now(),
  });
  touchLobby(lobby);
  return { lobby };
}

export function selectLobbyStage(store, { code, playerId, booth }) {
  const lobby = findLobbyByCode(store, code);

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

  const boothRecord = findBoothByCode(store, booth);

  if (!boothRecord) {
    return { error: 404, message: 'That booth is not registered on this server.' };
  }

  if (lobby.collected.some((entry) => entry.booth === boothRecord.id)) {
    return { error: 409, message: 'This party already cleared that booth.' };
  }

  const game = normalizeGame(boothRecord.game);
  lobby.game = null;
  lobby.lastGame = null;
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

export function startLobbyStage(store, { code, playerId, word, category, gameState }) {
  const lobby = findLobbyByCode(store, code);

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
  // Remember the last few picks per booth so consecutive rounds do not repeat.
  const boothId = normalizeBooth(lobby.stage.booth);
  const boothRecord = boothId ? store.booths[boothId] : null;
  const recent = Array.isArray(boothRecord?.recentParty?.[game])
    ? boothRecord.recentParty[game]
    : [];
  const state = createPartyState(game, {
    booth: lobby.stage.booth,
    letters: normalizeLetters(lobby.stage.letters),
    avoid: recent,
  });

  if (!state) {
    return { error: 400, message: 'That party game is not supported.' };
  }

  const pick =
    game === 'wordle'
      ? state.answer
      : game === 'zip'
        ? state.word
        : game === 'crossword'
          ? state.puzzle?.signature
          : null;

  if (boothRecord && pick) {
    boothRecord.recentParty = boothRecord.recentParty || {};
    boothRecord.recentParty[game] = [
      pick,
      ...recent.filter((entry) => entry !== pick),
    ].slice(0, 6);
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
  lobby.lastGame = null;
  lobby.game = {
    kind: game,
    state,
    status: 'playing',
    version: 1,
    startedAt: timestamp,
    startedBy: playerId,
    lastMove: null,
    moves: 0,
    deadline: Date.now() + partyFirstTurnMs(game),
    revealUntil: null,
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
  // Keep the final state so every client can show the winning board before
  // the result dialog. Public projection strips answers the client must not see.
  lobby.lastGame = lobby.game
    ? { ...lobby.game, status: 'won', finishedAt: now() }
    : null;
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

export function finishLobbyStage(store, { code, playerId, won, tries, foundWord }) {
  const lobby = findLobbyByCode(store, code);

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

export { isPartyTurnExpired };

// Applies a missed 15-second turn in place. Returns true when the lobby changed.
export function expirePartyTurn(lobby) {
  if (!isPartyTurnExpired(lobby)) {
    return false;
  }

  const kind = normalizeGame(lobby.game.kind || lobby.stage?.game);
  const result = applyPartyTimeout(kind, lobby.game.state);
  const turnPlayer = lobbyTurnPlayer(lobby);

  lobby.game.state = result.state;
  lobby.game.status = result.status === 'won' ? 'won' : 'playing';
  lobby.game.version =
    (Number.isInteger(lobby.game.version) ? lobby.game.version : 0) + 1;
  lobby.game.moves = (Number.isInteger(lobby.game.moves) ? lobby.game.moves : 0) + 1;
  lobby.game.lastMove = { playerId: null, name: 'Time', at: now() };
  const nextPlaying = lobby.game.status === 'playing';
  const revealMs = nextPlaying ? partyRevealMs(kind, result.state) : 0;
  const deadlineClock = Date.now();
  lobby.game.deadline = nextPlaying
    ? deadlineClock + revealMs + partyTurnMs(kind)
    : null;
  lobby.game.revealUntil = revealMs ? deadlineClock + revealMs : null;

  if (lobby.members.length) {
    const index = lobby.members.findIndex(
      (member) => member.playerId === turnPlayer?.playerId,
    );
    lobby.turnIndex = ((index >= 0 ? index : lobby.turnIndex) + 1) % lobby.members.length;
  }

  touchLobby(lobby);
  return true;
}

export function moveLobbyGame(
  store,
  { code, playerId, version, state, move, status, tries, foundWord },
) {
  const lobby = findLobbyByCode(store, code);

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
    ? applyPartyMove(kind, lobby.game.state, move, { deadline: lobby.game.deadline })
    : isRecord(state)
      ? validatePartyState(kind, lobby.game.state, state)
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
    // A held correction keeps the original deadline so a player cannot keep
    // extending a turn by submitting still-wrong words.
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
  const revealMs = nextStatus === 'playing' ? partyRevealMs(kind, nextState) : 0;
  const deadlineClock = Date.now();
  lobby.game.deadline =
    nextStatus === 'playing'
      ? deadlineClock + revealMs + partyTurnMs(kind)
      : null;
  lobby.game.revealUntil = revealMs ? deadlineClock + revealMs : null;

  if (nextStatus === 'won') {
    return awardLobbyGame(lobby, playerId, turnPlayer, {
      tries: partyTries(lobby.game),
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

export function passLobbyTurn(store, { code, playerId }) {
  const lobby = findLobbyByCode(store, code);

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
  lobby.lastGame = null;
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

export function leaveLobby(store, { code, playerId }) {
  const lobby = findLobbyByCode(store, code);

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

  if (!lobby.members.length) {
    lobby.game = null;
    lobby.stage = null;
    lobby.status = 'closed';
    lobby.closedAt = now();
    touchLobby(lobby);
    return { lobby, closed: true };
  }

  if (lobby.leaderId === playerId) {
    lobby.leaderId = lobby.members[0].playerId;
  }

  if (wasTurnPlayer) {
    // The turn player left, so the shared game cannot continue.
    lobby.game = null;
    lobby.stage = null;
    lobby.turnIndex = memberIndex % lobby.members.length;
  } else if (currentTurn) {
    // Everyone else keeps playing; only the turn index is repaired.
    const nextIndex = lobby.members.findIndex(
      (member) => member.playerId === currentTurn.playerId,
    );
    lobby.turnIndex = nextIndex >= 0 ? nextIndex : lobby.turnIndex % lobby.members.length;
  }

  touchLobby(lobby);
  return { lobby };
}

export function closeLobby(store, { code, playerId }) {
  const lobby = findLobbyByCode(store, code);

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

export function currentLobbyForPlayer(store, playerId) {
  pruneLobbies(store);
  return findLobbyForPlayer(store, playerId);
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

  if (normalizeGame(attempt.game) === 'clownfish') {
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

  if (normalizeGame(attempt.game) === 'lingo') {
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

  if (normalizeGame(attempt.game) === 'crossword') {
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

function storageTarget(env) {
  let host = '';

  try {
    host = new URL(env.SUPABASE_URL).host;
  } catch {
    host = env.SUPABASE_URL;
  }

  return { kind: 'supabase', host, database: 'profiles + app_state' };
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

function partyCollectedEntries(lobby) {
  return (lobby.collected ?? []).map((entry) => ({
    booth: entry.booth,
    title: entry.title,
    code: entry.code,
    completedBy: entry.completedBy || null,
    completedByName: entry.completedByName || 'Hunter',
    completedAt: entry.completedAt || null,
    tries: entry.tries ?? 1,
    foundWord: entry.foundWord || null,
  }));
}

export function buildDashboard(store, env) {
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
      code: boothCode(booth),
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
      collected: partyCollectedEntries(lobby),
      collectedEntries: partyCollectedEntries(lobby),
      members: lobby.members.map((member) => ({
        id: member.playerId,
        name: member.name,
      })),
      memberNames: lobby.members.map((member) => member.name),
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
      memberNames: lobby.members.map((member) => member.name),
      collected: lobby.collected.length,
      collectedEntries: partyCollectedEntries(lobby),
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
    storage: 'supabase',
    storageTarget: storageTarget(env),
    storageHealthy: true,
    lastSaveError: null,
    lastSavedAt: now(),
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

export function playerProgress(store, playerId) {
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

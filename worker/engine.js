import { sanitizeName } from './http.js';

export const PASS_WORD_COUNT = 5;

const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{6,40}$/;
const BOOTH_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,15}$/;
const BOOTH_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
const WORD_PATTERN = /^[A-Z]{5}$/;
const CHALLENGE_WORD_PATTERN = /^[A-Z]{5,7}$/;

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
  };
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
      cleanTitle(titleValue, '') || existing?.title || `World Stage ${id}`,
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

export function finishAttempt(store, { playerId, booth, won, code, tries, foundWord, attemptId }) {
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

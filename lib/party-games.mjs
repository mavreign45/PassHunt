// Server-authoritative party game engine.
//
// Both the local Node server and the Cloudflare Worker use this module so a
// party result is decided in exactly one place. Clients may send a full state
// (Wordle, ZIP, Crossword) or a single move (Clownfish, Lingo); either way the
// server rebuilds the authoritative state and decides the status itself.

import { evaluateGuess, isWordShape } from '../js/game.js';
import { COMMON_ANSWERS, VALID_GUESSES } from '../js/words.js';
import { ZIP_WORDS } from '../js/zip-words.js';
import { createZipPuzzle } from '../js/zip.js';
import { createCrosswordPuzzle } from '../js/crossword-core.js';
import { CROSSWORD_BANK } from './crossword-bank.mjs';
import { CLOWNFISH_QUESTIONS } from '../js/clownfish-questions.js';
import { LINGO_QUESTIONS } from '../js/lingo-questions.js';

export const PARTY_TURN_MS = 30000;
export const PARTY_FIRST_TURN_MS = 33000;
export const PARTY_FISH_TURN_MS = 15000;
export const PARTY_FISH_FIRST_TURN_MS = 18000;
// Time held on the answer reveal before the next turn clock starts.
export const PARTY_REVEAL_MS = 1400;

export function partyTurnMs(kind) {
  return kind === 'clownfish' ? PARTY_FISH_TURN_MS : PARTY_TURN_MS;
}

export function partyRevealMs(kind, state = null) {
  if (kind === 'clownfish' || kind === 'lingo') {
    return PARTY_REVEAL_MS;
  }

  return kind === 'crossword' && state?.reveal ? PARTY_REVEAL_MS : 0;
}

export function partyFirstTurnMs(kind) {
  return kind === 'clownfish' ? PARTY_FISH_FIRST_TURN_MS : PARTY_FIRST_TURN_MS;
}
export const PARTY_GAMES = Object.freeze([
  'wordle',
  'zip',
  'crossword',
  'clownfish',
  'lingo',
]);

const ZIP_CELLS = 25;
const FISH_POINTS = 5;
const LINGO_POINTS = 10;
const LINGO_DECK = 10;

export function isPartyGame(kind) {
  return PARTY_GAMES.includes(kind);
}

export function createPartyState(
  kind,
  { booth = '', letters = 5, random = Math.random, avoid = [] } = {},
) {
  const avoidSet = new Set(Array.isArray(avoid) ? avoid : []);

  if (kind === 'wordle') {
    const pool = COMMON_ANSWERS.filter((word) => !avoidSet.has(word));

    return {
      answer: pick(pool.length ? pool : COMMON_ANSWERS, random).toLowerCase(),
      guesses: [],
      status: 'playing',
    };
  }

  if (kind === 'zip') {
    const bank = ZIP_WORDS[normalizeZipLetters(letters)] ?? ZIP_WORDS[5];
    const pool = bank.filter(
      (entry) => !avoidSet.has(String(entry.word).toUpperCase()),
    );
    const choice = pick(pool.length ? pool : bank, random);
    const word = String(choice.word).toUpperCase();
    const puzzle = createZipPuzzle(word, booth);
    return {
      word,
      booth: String(booth || 'W1').toUpperCase(),
      path: [puzzle.startCell],
      status: 'playing',
    };
  }

  if (kind === 'crossword') {
    const pool = CROSSWORD_BANK.filter(
      (entry) => !avoidSet.has(entry.signature),
    );
    const bank = pool.length ? pool : CROSSWORD_BANK;
    const puzzle = bank.length
      ? structuredClone(bank[Math.floor(random() * bank.length)])
      : createCrosswordPuzzle({ random });
    return {
      puzzle,
      entries: puzzle.grid.map((row) => row.map(() => '')),
      mistakes: 0,
      checked: false,
      wrong: [],
      locked: [],
      solvedSlots: [],
      status: 'playing',
    };
  }

  if (kind === 'clownfish') {
    return {
      deck: shuffle(CLOWNFISH_QUESTIONS.map((question) => ({ ...question })), random),
      questionIndex: 0,
      points: 0,
      turn: 0,
      status: 'playing',
    };
  }

  if (kind === 'lingo') {
    return {
      deck: buildLingoDeck(random),
      questionIndex: 0,
      points: 0,
      status: 'playing',
    };
  }

  return null;
}

// The public projection strips answers the client does not need. Wordle, ZIP,
// and Crossword still ship their answers for now because the client renders
// with them; Clownfish and Lingo are judged move-by-move, so their answers stay
// on the server.
export function partyPublicState(kind, state) {
  if (!state || typeof state !== 'object') {
    return null;
  }

  if (kind === 'wordle') {
    return { guesses: Array.isArray(state.guesses) ? state.guesses : [], status: state.status };
  }

  if (kind === 'zip' && state.word) {
    const puzzle = createZipPuzzle(state.word, state.booth);

    return {
      puzzle: {
        public: true,
        startCell: puzzle.startCell,
        checkpoints: [...puzzle.checkpoints.entries()],
      },
      booth: state.booth,
      path: state.path,
      status: state.status,
    };
  }

  if (kind === 'crossword' && state.puzzle) {
    const puzzle = state.puzzle;

    return {
      ...state,
      puzzle: {
        public: true,
        rows: puzzle.rows,
        cols: puzzle.cols,
        grid: puzzle.grid.map((row) => row.map(Boolean)),
        numbers: puzzle.numbers,
        slots: puzzle.slots.map(({ answer, ...slot }) => slot),
      },
    };
  }

  if (kind === 'clownfish' && Array.isArray(state.deck)) {
    return {
      ...state,
      deck: state.deck.map(({ answer, aliases, ...rest }) => rest),
    };
  }

  if (kind === 'lingo' && Array.isArray(state.deck)) {
    return {
      ...state,
      deck: state.deck.map(({ answer, ...rest }) => rest),
    };
  }

  return state;
}

// Validates a client-submitted full state for the three games that render and
// check locally. Returns the rebuilt state, never the submitted one.
export function validatePartyState(kind, previous, submitted) {
  if (!previous || !submitted || typeof submitted !== 'object') {
    return { error: 'The shared game state is not valid.' };
  }

  if (kind === 'wordle') {
    return validateWordle(previous, submitted);
  }

  if (kind === 'zip') {
    return validateZip(previous, submitted);
  }

  if (kind === 'crossword') {
    return validateCrossword(previous, submitted);
  }

  return { error: 'That game needs a move, not a state.' };
}

export function applyPartyMove(kind, state, move, { deadline = null, now = Date.now() } = {}) {
  if (!state || typeof state !== 'object' || !move || typeof move !== 'object') {
    return { error: 'That move is not valid.' };
  }

  if (move.type === 'timeout') {
    if (!Number.isFinite(deadline) || now < deadline) {
      return { error: 'The turn is still running.' };
    }

    return applyTimeout(kind, state);
  }

  if (kind === 'wordle') {
    return resolveWordle(state, move.word);
  }

  if (kind === 'zip') {
    return validateZip(state, { path: move.path });
  }

  if (kind === 'crossword') {
    return validateCrossword(state, {
      entries: move.entries,
      checked: true,
      force: Boolean(move.force),
    });
  }

  if (kind === 'clownfish') {
    return resolveFish(state, String(move.value ?? '').trim(), false);
  }

  if (kind === 'lingo') {
    return resolveLingo(state, move.index, false);
  }

  return { error: 'That game needs a state, not a move.' };
}

export function applyPartyTimeout(kind, state) {
  if (kind === 'clownfish' || kind === 'lingo') {
    return applyTimeout(kind, state);
  }

  if (kind === 'crossword') {
    return timeoutCrossword(state);
  }

  return { state, status: state?.status === 'won' ? 'won' : 'playing', timedOut: true };
}

export function isPartyTurnExpired(lobby, now = Date.now()) {
  return Boolean(
    lobby?.game &&
      lobby.status === 'active' &&
      Number.isFinite(lobby.game.deadline) &&
      now >= lobby.game.deadline,
  );
}

export function partyTries(lobbyGame) {
  const moves = Number.isInteger(lobbyGame?.moves) ? lobbyGame.moves : 0;
  return Math.max(1, moves);
}

function resolveWordle(state, value) {
  const answer = String(state.answer || '').toLowerCase();
  const word = String(value ?? '').trim().toLowerCase();

  if (!answer) {
    return { error: 'This Wordle has no answer.' };
  }

  if (!isWordShape(word)) {
    return { error: 'That guess is not a five-letter word.' };
  }

  if (word !== answer && !VALID_GUESSES.has(word)) {
    return { error: 'That guess is not in the word list.' };
  }

  const guesses = [
    ...(Array.isArray(state.guesses) ? state.guesses : []),
    { word, result: evaluateGuess(word, answer) },
  ];
  const won = word === answer;

  return {
    state: { ...state, guesses, status: won ? 'won' : 'playing' },
    status: won ? 'won' : 'playing',
    foundWord: won ? answer.toUpperCase() : null,
  };
}

function validateWordle(previous, submitted) {
  const answer = String(previous.answer || '').toLowerCase();

  if (!answer) {
    return { error: 'This Wordle has no answer.' };
  }

  const guesses = Array.isArray(submitted.guesses) ? submitted.guesses : null;

  if (!guesses) {
    return { error: 'The guesses are missing.' };
  }

  if (guesses.length !== previous.guesses.length + 1) {
    return { error: 'A turn is exactly one guess.' };
  }

  const rebuilt = [];

  for (const guess of guesses) {
    const word = String(guess?.word || '').toLowerCase();

    if (!isWordShape(word)) {
      return { error: 'That guess is not a five-letter word.' };
    }

    if (word !== answer && !VALID_GUESSES.has(word)) {
      return { error: 'That guess is not in the word list.' };
    }

    rebuilt.push({ word, result: evaluateGuess(word, answer) });
  }

  const won = rebuilt[rebuilt.length - 1].word === answer;

  return {
    state: { answer, guesses: rebuilt, status: won ? 'won' : 'playing' },
    status: won ? 'won' : 'playing',
    foundWord: won ? answer.toUpperCase() : null,
  };
}

function validateZip(previous, submitted) {
  const word = String(previous.word || '').toUpperCase();
  const booth = String(previous.booth || '').toUpperCase();
  let puzzle;

  try {
    puzzle = createZipPuzzle(word, booth);
  } catch {
    return { error: 'This ZIP puzzle is not valid.' };
  }

  const path = Array.isArray(submitted.path)
    ? submitted.path.filter((index) => Number.isInteger(index))
    : null;

  if (!path || !path.length || path[0] !== puzzle.startCell) {
    return { error: 'Start the path at the green checkpoint.' };
  }

  if (path.length > ZIP_CELLS) {
    return { error: 'That path is too long.' };
  }

  const seen = new Set();

  for (let index = 0; index < path.length; index += 1) {
    const cell = path[index];

    if (cell < 0 || cell >= ZIP_CELLS || seen.has(cell)) {
      return { error: 'That path crosses itself.' };
    }

    if (index > 0) {
      const previousCell = path[index - 1];
      const distance =
        Math.abs(Math.floor(cell / 5) - Math.floor(previousCell / 5)) +
        Math.abs((cell % 5) - (previousCell % 5));

      if (distance !== 1) {
        return { error: 'That path is not continuous.' };
      }
    }

    seen.add(cell);
  }

  const full = path.length === ZIP_CELLS;
  const last = path[path.length - 1];

  if (!full) {
    const previousPath = Array.isArray(previous.path) ? previous.path : [];
    const checkpointsAtStart = new Set(
      previousPath.filter((cell) => puzzle.checkpoints.has(cell)),
    );
    // The checkpoint that ended the previous turn is re-earnable: the next
    // player can rewind and reroute to it, so correcting that route passes the
    // turn instead of forcing them on to the next checkpoint.
    checkpointsAtStart.delete(previousPath[previousPath.length - 1]);

    if (!puzzle.checkpoints.has(last) || checkpointsAtStart.has(last)) {
      return { error: 'Reach the next checkpoint letter to end the turn.' };
    }
  }

  const letters = path
    .map((cell) => puzzle.checkpoints.get(cell)?.letter)
    .filter(Boolean)
    .join('');
  const won = full && letters === word;

  return {
    state: { word, booth, path, status: won ? 'won' : 'playing' },
    status: won ? 'won' : 'playing',
    foundWord: won ? word : null,
  };
}

function validateCrossword(previous, submitted) {
  const puzzle = previous.puzzle;

  if (!isCrosswordPuzzle(puzzle)) {
    return { error: 'This crossword puzzle is not valid.' };
  }

  if (!Array.isArray(submitted.entries) || submitted.entries.length !== puzzle.rows) {
    return { error: 'The grid is not valid.' };
  }

  const entries = [];

  for (let row = 0; row < puzzle.rows; row += 1) {
    const source = submitted.entries[row];

    if (!Array.isArray(source) || source.length !== puzzle.cols) {
      return { error: 'The grid is not valid.' };
    }

    entries.push(
      source.map((cell) => {
        const value = String(cell ?? '').toUpperCase().slice(0, 1);
        return /^[A-Z]$/.test(value) ? value : '';
      }),
    );
  }

  const lockedBefore = new Set(Array.isArray(previous.locked) ? previous.locked : []);

  for (const key of lockedBefore) {
    const [row, column] = key.split(':').map(Number);

    if (entries[row][column] !== previous.entries[row][column]) {
      return { error: 'A locked square cannot be changed.' };
    }
  }

  let newlyWrong = false;

  for (const slot of puzzle.slots) {
    const completeNow = slot.cells.every((cell) => entries[cell.row][cell.column]);
    const wrongNow =
      completeNow &&
      !slot.cells.every(
        (cell, index) => entries[cell.row][cell.column] === slot.answer[index],
      );
    const completeBefore = slot.cells.every(
      (cell) => previous.entries[cell.row]?.[cell.column],
    );
    const wrongBefore =
      completeBefore &&
      !slot.cells.every(
        (cell, index) =>
          previous.entries[cell.row]?.[cell.column] === slot.answer[index],
      );

    if (wrongNow && !wrongBefore) {
      newlyWrong = true;
    }
  }

  const force = Boolean(submitted.force);
  let { solvedSlots, locked } = computeCrosswordSlots(puzzle, entries);
  let wrong = computeCrosswordWrong(puzzle, entries);
  const wrongNow = wrong.length > 0;
  // A correction that is still wrong keeps the turn open until the player
  // presses enter. A newly completed wrong word, or an explicit check, costs a
  // mistake and clears the wrong letters for the next player.
  const holdTurn = wrongNow && !newlyWrong && !force;
  let mistakes = Number.isInteger(previous.mistakes) ? previous.mistakes : 0;
  let reveal = null;

  if (wrongNow && !holdTurn) {
    reveal = {
      id: mistakes + 1,
      entries: entries.map((row) => [...row]),
      wrong: [...wrong],
      message:
        'Not quite — the wrong letters were cleared. Turn passes to the next player.',
    };
    mistakes += 1;

    for (const key of wrong) {
      const [row, column] = key.split(':').map(Number);
      entries[row][column] = '';
    }

    const recomputed = computeCrosswordSlots(puzzle, entries);
    solvedSlots = recomputed.solvedSlots;
    locked = recomputed.locked;
    wrong = [];
  }

  let won = true;

  for (let row = 0; row < puzzle.rows && won; row += 1) {
    for (let column = 0; column < puzzle.cols; column += 1) {
      const answer = puzzle.grid[row][column];

      if (answer && entries[row][column] !== answer) {
        won = false;
        break;
      }
    }
  }

  return {
    state: {
      puzzle,
      entries,
      mistakes,
      checked: holdTurn,
      wrong: holdTurn ? wrong : [],
      locked: [...locked],
      solvedSlots: [...solvedSlots],
      status: won ? 'won' : 'playing',
      ...(reveal ? { reveal } : {}),
    },
    status: won ? 'won' : 'playing',
    foundWord: won ? 'CROSSWORD' : null,
    holdTurn,
  };
}

function computeCrosswordSlots(puzzle, entries) {
  const solvedSlots = new Set();
  const locked = new Set();

  for (const slot of puzzle.slots) {
    const complete = slot.cells.every((cell) => entries[cell.row][cell.column]);
    const correct =
      complete &&
      slot.cells.every(
        (cell, index) => entries[cell.row][cell.column] === slot.answer[index],
      );

    if (correct) {
      solvedSlots.add(`${slot.direction}:${slot.number}`);
      slot.cells.forEach((cell) => locked.add(`${cell.row}:${cell.column}`));
    }
  }

  return { solvedSlots, locked };
}

function computeCrosswordWrong(puzzle, entries) {
  const wrong = [];

  for (let row = 0; row < puzzle.rows; row += 1) {
    for (let column = 0; column < puzzle.cols; column += 1) {
      const answer = puzzle.grid[row][column];

      if (answer && entries[row][column] && entries[row][column] !== answer) {
        wrong.push(`${row}:${column}`);
      }
    }
  }

  return wrong;
}

function timeoutCrossword(state) {
  const entries = Array.isArray(state?.entries)
    ? state.entries.map((row) => [...row])
    : [];
  const wrong = Array.isArray(state?.wrong) ? state.wrong : [];
  let mistakes = Number.isInteger(state?.mistakes) ? state.mistakes : 0;

  if (wrong.length && isCrosswordPuzzle(state.puzzle)) {
    for (const key of wrong) {
      const [row, column] = key.split(':').map(Number);

      if (entries[row]?.[column] !== undefined) {
        entries[row][column] = '';
      }
    }

    mistakes += 1;
  }

  const { solvedSlots, locked } = isCrosswordPuzzle(state?.puzzle)
    ? computeCrosswordSlots(state.puzzle, entries)
    : { solvedSlots: new Set(), locked: new Set() };
  let won = Boolean(state?.puzzle);

  if (isCrosswordPuzzle(state?.puzzle)) {
    for (let row = 0; row < state.puzzle.rows && won; row += 1) {
      for (let column = 0; column < state.puzzle.cols; column += 1) {
        const answer = state.puzzle.grid[row][column];

        if (answer && entries[row][column] !== answer) {
          won = false;
          break;
        }
      }
    }
  }

  return {
    state: {
      ...state,
      entries,
      mistakes,
      checked: false,
      wrong: [],
      locked: [...locked],
      solvedSlots: [...solvedSlots],
      status: won ? 'won' : 'playing',
    },
    status: won ? 'won' : 'playing',
    timedOut: true,
  };
}

function applyTimeout(kind, state) {
  if (kind === 'clownfish') {
    return resolveFish(state, '', true);
  }

  if (kind === 'lingo') {
    return resolveLingo(state, -1, true);
  }

  return { state, status: 'playing', timedOut: true };
}

function resolveFish(state, value, timeout) {
  const current = state.deck?.[state.questionIndex];

  if (!current) {
    return { error: 'No question is running.' };
  }

  const correct = !timeout && matchesFish(value, current);
  const firstQuestion = !Number.isInteger(state.turn) || state.turn === 0;
  const previous = Number.isInteger(state.points) ? state.points : 0;
  let points = previous;
  let message;

  if (correct) {
    points = Math.min(FISH_POINTS, previous + 1);
    message = `Correct — ${current.answer}. Down you go.`;
  } else if (firstQuestion) {
    points = 0;
    message = `${timeout ? "Time's up" : 'Not quite'} — ${current.answer}. No penalty on the first question.`;
  } else {
    points = Math.max(0, previous - 1);
    message =
      previous > 0 && points === 0
        ? `${timeout ? "Time's up" : 'Not quite'} — ${current.answer}. Back to the reef.`
        : previous === 0
          ? `${timeout ? "Time's up" : 'Not quite'} — ${current.answer}. The current keeps you at the reef.`
          : `${timeout ? "Time's up" : 'Not quite'} — ${current.answer}. Drifting up.`;
  }

  const won = points >= FISH_POINTS;
  let deck = state.deck;
  let questionIndex = state.questionIndex + 1;

  if (!won && questionIndex >= deck.length) {
    deck = shuffle(deck.map((question) => ({ ...question })));
    questionIndex = 0;
  }

  return {
    state: {
      ...state,
      deck,
      questionIndex: won ? state.questionIndex : questionIndex,
      points,
      turn: (Number.isInteger(state.turn) ? state.turn : 0) + 1,
      status: won ? 'won' : 'playing',
      reveal: {
        prompt: current.prompt,
        typed: timeout ? '' : value,
        answer: current.answer,
        correct,
        message,
        state: correct ? 'correct' : 'wrong',
      },
    },
    status: won ? 'won' : 'playing',
    foundWord: won ? 'CLOWNFISH' : null,
  };
}

function resolveLingo(state, index, timeout) {
  const current = state.deck?.[state.questionIndex];

  if (!current) {
    return { error: 'No question is running.' };
  }

  const correctIndex = current.choices.indexOf(current.answer);
  const validIndex = Number.isInteger(index) && index >= 0 && index < current.choices.length;
  const correct = !timeout && validIndex && index === correctIndex;
  const previous = Number.isInteger(state.points) ? state.points : 0;
  const points = Math.max(0, Math.min(LINGO_POINTS, previous + (correct ? 1 : -1)));
  const message = correct
    ? `Correct — ${points} of ${LINGO_POINTS}.`
    : timeout
      ? `Time's up — the answer was “${current.answer}”.`
      : `Not quite — the answer was “${current.answer}”. One point lost.`;
  const won = points >= LINGO_POINTS;
  let deck = state.deck;
  let questionIndex = state.questionIndex + 1;

  if (!won && questionIndex >= deck.length) {
    deck = [...deck, ...buildLingoDeck()];
  }

  return {
    state: {
      ...state,
      deck,
      questionIndex: won ? state.questionIndex : questionIndex,
      points,
      status: won ? 'won' : 'playing',
      reveal: {
        questionIndex: state.questionIndex,
        prompt: current.prompt,
        category: current.category,
        choices: current.choices,
        index: timeout ? -1 : index,
        correctIndex,
        answer: current.answer,
        correct,
        message,
        state: correct ? 'correct' : 'wrong',
      },
    },
    status: won ? 'won' : 'playing',
    foundWord: won ? 'LINGO' : null,
  };
}

function matchesFish(value, question) {
  const answer = normalizeFishAnswer(value);

  if (!answer) {
    return false;
  }

  return [question.answer, ...(question.aliases ?? [])]
    .map(normalizeFishAnswer)
    .includes(answer);
}

function normalizeFishAnswer(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]/g, '');
}

function buildLingoDeck(random = Math.random) {
  return shuffle(LINGO_QUESTIONS, random)
    .slice(0, LINGO_DECK)
    .map((question) => ({
      ...question,
      choices: shuffle(question.choices, random),
    }));
}

function isCrosswordPuzzle(puzzle) {
  return Boolean(
    puzzle &&
      Array.isArray(puzzle.grid) &&
      Array.isArray(puzzle.slots) &&
      Number.isInteger(puzzle.rows) &&
      Number.isInteger(puzzle.cols),
  );
}

function normalizeZipLetters(value) {
  const letters = Number(value);
  return [5, 6, 7].includes(letters) ? letters : 5;
}

function pick(values, random) {
  return values[Math.floor(random() * values.length)] ?? values[0];
}

function shuffle(values, random = Math.random) {
  const copy = [...values];

  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }

  return copy;
}

// The next Pass Word a player should earn, mirroring the client's
// recordCompletion rule: the first phrase word not fully used by won booths.
export function expectedPassWord(attempts, playerId, passPhrase) {
  const words = Array.isArray(passPhrase)
    ? passPhrase.map((word) => String(word ?? '').toLowerCase()).filter(Boolean)
    : [];

  if (words.length !== 5) {
    return null;
  }

  const used = new Map();
  const seenBooths = new Set();

  for (const attempt of Array.isArray(attempts) ? attempts : []) {
    if (attempt.playerId !== playerId || attempt.status !== 'won' || !attempt.code) {
      continue;
    }

    if (seenBooths.has(attempt.booth)) {
      continue;
    }

    seenBooths.add(attempt.booth);
    const code = String(attempt.code).toLowerCase();
    used.set(code, (used.get(code) ?? 0) + 1);
  }

  const counts = new Map();

  for (const word of words) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }

  return words.find((word) => (used.get(word) ?? 0) < (counts.get(word) ?? 0)) ?? null;
}

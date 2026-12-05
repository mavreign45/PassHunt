import { COMMON_ANSWERS } from './words.js';
import { ZIP_WORDS } from './zip-words.js';
import { createCrosswordPuzzle, crosswordSignature } from './crossword-core.js';

const HISTORY_KEY = 'passhunt.challengeHistory.v1';

export function pickRandomWordle(booth, random = Math.random) {
  const key = `wordle:${booth}`;
  const history = readHistory();
  const previous = history[key];
  let answer = previous;

  for (let attempt = 0; attempt < 8 && answer === previous; attempt += 1) {
    answer = COMMON_ANSWERS[Math.floor(random() * COMMON_ANSWERS.length)].toUpperCase();
  }

  history[key] = answer;
  writeHistory(history);
  return answer;
}

export function pickCrosswordPuzzle(booth, random = Math.random) {
  const key = `crossword:${booth}`;
  const history = readHistory();
  const previous = history[key];
  let puzzle = createCrosswordPuzzle({ random });

  for (let attempt = 0; attempt < 8 && crosswordSignature(puzzle) === previous; attempt += 1) {
    puzzle = createCrosswordPuzzle({ random });
  }

  history[key] = crosswordSignature(puzzle);
  writeHistory(history);
  return puzzle;
}

export function pickZipChallenge(letters, booth, random = Math.random) {
  const length = [5, 6, 7].includes(Number(letters)) ? Number(letters) : 5;
  const choices = ZIP_WORDS[length];
  const key = `zip:${length}:${booth}`;
  const history = readHistory();
  const previous = history[key];
  let choice = choices[Math.floor(random() * choices.length)];

  for (let attempt = 0; attempt < 8 && choice.word === previous; attempt += 1) {
    choice = choices[Math.floor(random() * choices.length)];
  }

  history[key] = choice.word;
  writeHistory(history);
  return {
    word: choice.word.toUpperCase(),
    category: choice.category,
  };
}

function readHistory() {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    return parsed;
  } catch {
    return {};
  }
}

function writeHistory(history) {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {
    // A private-mode player still gets random challenges; repeats are just possible.
  }
}

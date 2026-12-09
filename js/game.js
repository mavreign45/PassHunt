import { violatesGoodGirlProtocol } from './good-girl-protocol.js';

export const WORD_LENGTH = 5;
export const INITIAL_ROWS = 6;

export const GAME_STATUS = Object.freeze({
  PLAYING: 'playing',
  WON: 'won',
  LOST: 'lost',
});

export const LETTER_STATE = Object.freeze({
  CORRECT: 'correct',
  PRESENT: 'present',
  ABSENT: 'absent',
});

const LETTER_STATE_RANK = {
  [LETTER_STATE.ABSENT]: 0,
  [LETTER_STATE.PRESENT]: 1,
  [LETTER_STATE.CORRECT]: 2,
};

export function normalizeWord(value) {
  return String(value).trim().toLowerCase();
}

export function isWordShape(value) {
  return (
    typeof value === 'string' &&
    value.length === WORD_LENGTH &&
    /^[a-z]+$/.test(value)
  );
}

/**
 * Scores a guess with Wordle's duplicate-letter rules.
 *
 * @param {string} guess
 * @param {string} answer
 * @returns {Array<'correct' | 'present' | 'absent'>}
 */
export function evaluateGuess(guess, answer) {
  const result = Array.from({ length: guess.length }, () => LETTER_STATE.ABSENT);
  const unmatched = new Map();

  for (let index = 0; index < guess.length; index += 1) {
    if (guess[index] === answer[index]) {
      result[index] = LETTER_STATE.CORRECT;
      continue;
    }

    const count = unmatched.get(answer[index]) ?? 0;
    unmatched.set(answer[index], count + 1);
  }

  for (let index = 0; index < guess.length; index += 1) {
    if (result[index] === LETTER_STATE.CORRECT) {
      continue;
    }

    const count = unmatched.get(guess[index]) ?? 0;
    if (count > 0) {
      result[index] = LETTER_STATE.PRESENT;
      unmatched.set(guess[index], count - 1);
    }
  }

  return result;
}

export class Game {
  #answer;
  #currentGuess;
  #guesses;
  #status;
  #validWords;

  constructor(answer, { validWords = null } = {}) {
    this.#answer = validateAnswer(answer);
    this.#validWords = validWords;
    this.#currentGuess = '';
    this.#guesses = [];
    this.#status = GAME_STATUS.PLAYING;
  }

  get answer() {
    return this.#answer;
  }

  get currentGuess() {
    return this.#currentGuess;
  }

  get guessCount() {
    return this.#guesses.length;
  }

  get rowIndex() {
    return this.#guesses.length;
  }

  get status() {
    return this.#status;
  }

  get keyboardStates() {
    const states = {};

    for (const { word, result } of this.#guesses) {
      for (let index = 0; index < word.length; index += 1) {
        const letter = word[index];
        const nextState = result[index];
        const currentState = states[letter];

        if (!currentState || LETTER_STATE_RANK[nextState] > LETTER_STATE_RANK[currentState]) {
          states[letter] = nextState;
        }
      }
    }

    return states;
  }

  addLetter(letter) {
    if (this.#status !== GAME_STATUS.PLAYING) {
      return false;
    }

    const normalized = normalizeWord(letter);
    if (!/^[a-z]$/.test(normalized) || this.#currentGuess.length >= WORD_LENGTH) {
      return false;
    }

    this.#currentGuess += normalized;
    return true;
  }

  removeLetter() {
    if (this.#status !== GAME_STATUS.PLAYING || this.#currentGuess.length === 0) {
      return false;
    }

    this.#currentGuess = this.#currentGuess.slice(0, -1);
    return true;
  }

  isAcceptableWord(word) {
    return !this.#validWords || this.#validWords.has(word) || word === this.#answer;
  }

  submitGuess() {
    if (this.#status !== GAME_STATUS.PLAYING) {
      return { type: 'ignored' };
    }

    if (this.#currentGuess.length < WORD_LENGTH) {
      return { type: 'incomplete' };
    }

    const word = this.#currentGuess;
    if (violatesGoodGirlProtocol(word)) {
      return { type: 'blocked-word' };
    }

    if (!this.isAcceptableWord(word)) {
      return { type: 'unknown-word' };
    }

    const rowIndex = this.#guesses.length;
    const result = evaluateGuess(word, this.#answer);

    this.#guesses.push({ word, result });
    this.#currentGuess = '';

    if (word === this.#answer) {
      this.#status = GAME_STATUS.WON;
    }

    return {
      type: 'accepted',
      rowIndex,
      word,
      result,
      status: this.#status,
    };
  }
}

function validateAnswer(answer) {
  const normalized = normalizeWord(answer);

  if (!isWordShape(normalized)) {
    throw new Error('The secret word must contain exactly five letters.');
  }

  return normalized;
}

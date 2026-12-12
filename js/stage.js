import { Game, GAME_STATUS, evaluateGuess } from './game.js';
import {
  GOOD_GIRL_PROTOCOL_MESSAGE,
  violatesGoodGirlProtocol,
} from './good-girl-protocol.js';
import { pickRandomAnswer, VALID_GUESSES } from './words.js';
import { WordleView } from './ui.js';

const GOOD_GIRL_PROTOCOL_TOAST_MS = 2400;

export class StageGame {
  constructor({ onFinish, onGuess }) {
    this.onFinish = onFinish;
    this.onGuess = onGuess;
    this.active = false;
    this.isRevealing = false;
    this.game = null;
    this.gameToken = 0;
    this.partyMode = false;
    this.partyState = null;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyTyped = '';
    this.partyAnswer = '';
    this.view = new WordleView({ onKey: (key) => this.handleKey(key) });

    document.addEventListener('keydown', (event) => this.handlePhysicalKey(event));
  }

  start(answer) {
    this.gameToken += 1;
    this.game = new Game(answer, { validWords: VALID_GUESSES });
    this.active = true;
    this.isRevealing = false;
    this.partyMode = false;
    this.partyState = null;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyTyped = '';
    this.partyAnswer = '';
    this.view.resetBoard();
    this.view.resetKeyboard();
  }

  startParty(state, { canPlay = false, onMove = null } = {}) {
    this.gameToken += 1;
    this.game = null;
    this.active = true;
    this.isRevealing = false;
    this.partyMode = true;
    this.partyState = null;
    this.partyCanPlay = false;
    this.partyOnMove = onMove;
    this.partyTyped = '';
    this.partyAnswer = '';
    this.view.resetBoard();
    this.view.resetKeyboard();

    if (state) {
      this.applyPartyState(state, { canPlay, force: true });
    }
  }

  capturePartyState() {
    return this.partyState ? structuredClone(this.partyState) : null;
  }

  applyPartyState(state, { canPlay = false, force = false } = {}) {
    if (!this.partyMode || !this.active || !state) {
      return;
    }

    state = { ...state, answer: String(state.answer || '').toLowerCase() };
    const answerChanged = state.answer !== this.partyAnswer;

    if (answerChanged || force || !this.partyState) {
      this.partyAnswer = state.answer;
      this.partyTyped = '';
      this.view.resetBoard();
      this.view.resetKeyboard();
    }

    this.partyState = state;
    this.partyCanPlay = Boolean(canPlay) && state.status === 'playing';
    this.partyTyped = '';
    this.renderPartyState();
  }

  renderPartyState() {
    const state = this.partyState;

    if (!state) {
      return;
    }

    const guesses = Array.isArray(state.guesses) ? state.guesses : [];
    const keyboard = {};

    for (const [index, guess] of guesses.entries()) {
      this.view.showGuess(index, guess.word, guess.result);

      for (const [column, letter] of [...guess.word].entries()) {
        const result = guess.result[column];
        const rank = result === 'correct' ? 2 : result === 'present' ? 1 : 0;
        const current = keyboard[letter];
        const currentRank =
          current === 'correct' ? 2 : current === 'present' ? 1 : current ? 0 : -1;

        if (rank > currentRank) {
          keyboard[letter] = result;
        }
      }
    }

    this.view.updateKeyboard(keyboard);

    if (state.status === 'won' && guesses.length) {
      this.view.finishBoard(guesses.length);
      this.view.playWinAnimation(guesses.length - 1);
      return;
    }

    this.view.renderGuess(guesses.length, this.partyTyped);
  }

  setPartyTurn(canPlay) {
    if (!this.partyMode) {
      return;
    }

    this.partyCanPlay = Boolean(canPlay) && this.partyState?.status === 'playing';
    this.partyTyped = '';
    this.renderPartyState();
  }

  startRandom() {
    const answer = pickRandomAnswer();
    this.start(answer);
    return answer;
  }

  restart() {
    if (!this.game) {
      return this.startRandom();
    }

    this.start(this.game.answer);
    return this.game.answer;
  }

  deactivate() {
    this.active = false;
    this.isRevealing = false;
    this.gameToken += 1;
    this.partyMode = false;
    this.partyState = null;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyTyped = '';
  }

  focus() {
    document.querySelector('#stage-game')?.focus({ preventScroll: true });
  }

  toast(message) {
    this.view.showToast(message);
  }

  handlePhysicalKey(event) {
    if (
      !this.active ||
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.isComposing ||
      document.querySelector('dialog[open]')
    ) {
      return;
    }

    const target = event.target instanceof Element ? event.target : null;

    if (event.key === 'Enter') {
      if (target?.closest('button, a')) {
        return;
      }

      event.preventDefault();
      this.submitGuess();
      return;
    }

    if (event.key === 'Backspace') {
      if (target?.closest('input, textarea')) {
        return;
      }

      event.preventDefault();
      this.removeLetter();
      return;
    }

    if (/^[a-zA-Z]$/.test(event.key) && !target?.closest('input, textarea, select')) {
      this.addLetter(event.key.toLowerCase());
    }
  }

  handleKey(key) {
    if (key === 'enter') {
      this.submitGuess();
      return;
    }

    if (key === 'backspace') {
      this.removeLetter();
      return;
    }

    if (/^[a-z]$/.test(key)) {
      this.addLetter(key);
    }
  }

  addLetter(letter) {
    if (!this.canPlay()) {
      return;
    }

    if (this.partyMode) {
      const normalized = String(letter ?? '').toLowerCase();

      if (!/^[a-z]$/.test(normalized) || this.partyTyped.length >= 5) {
        return;
      }

      this.partyTyped += normalized;
      this.view.renderGuess(
        this.partyState.guesses.length,
        this.partyTyped,
        this.partyTyped.length - 1,
      );
      return;
    }

    if (!this.game.addLetter(letter)) {
      return;
    }

    this.view.renderGuess(
      this.game.rowIndex,
      this.game.currentGuess,
      this.game.currentGuess.length - 1,
    );
  }

  removeLetter() {
    if (!this.canPlay()) {
      return;
    }

    if (this.partyMode) {
      if (!this.partyTyped) {
        return;
      }

      this.partyTyped = this.partyTyped.slice(0, -1);
      this.view.renderGuess(this.partyState.guesses.length, this.partyTyped);
      return;
    }

    if (!this.game.removeLetter()) {
      return;
    }

    this.view.renderGuess(this.game.rowIndex, this.game.currentGuess);
  }

  async submitPartyGuess() {
    const state = this.partyState;
    const word = this.partyTyped;

    if (!state || word.length < 5) {
      this.view.shakeRow(state?.guesses.length ?? 0);
      this.view.showToast('Not enough letters');
      return;
    }

    if (violatesGoodGirlProtocol(word)) {
      this.view.shakeRow(state.guesses.length);
      this.view.showToast(GOOD_GIRL_PROTOCOL_MESSAGE, GOOD_GIRL_PROTOCOL_TOAST_MS);
      return;
    }

    if (!VALID_GUESSES.has(word) && word !== state.answer) {
      this.view.shakeRow(state.guesses.length);
      this.view.showToast('Not in word list');
      return;
    }

    const token = this.gameToken;
    const answer = String(state.answer || '').toLowerCase();
    const result = evaluateGuess(word, answer);
    const nextState = {
      ...state,
      answer,
      guesses: [...state.guesses, { word, result }],
      status: word === answer ? 'won' : 'playing',
    };

    this.isRevealing = true;
    this.partyCanPlay = false;
    this.partyTyped = '';
    const rowIndex = state.guesses.length;

    try {
      await this.view.revealGuess(rowIndex, word, result);

      if (!this.isCurrent(token)) {
        return;
      }

      this.partyState = nextState;
      this.renderPartyState();

      if (nextState.status === 'won') {
        this.view.playWinAnimation(rowIndex);
      }

      this.partyOnMove?.({
        state: nextState,
        status: nextState.status,
        tries: nextState.guesses.length,
      });
    } finally {
      if (token === this.gameToken) {
        this.isRevealing = false;
      }
    }
  }

  async submitGuess() {
    if (!this.canPlay()) {
      return;
    }

    if (this.partyMode) {
      await this.submitPartyGuess();
      return;
    }

    const rowIndex = this.game.rowIndex;
    const outcome = this.game.submitGuess();

    if (outcome.type === 'incomplete') {
      this.view.shakeRow(rowIndex);
      this.view.showToast('Not enough letters');
      return;
    }

    if (outcome.type === 'blocked-word') {
      this.view.shakeRow(rowIndex);
      this.view.showToast(GOOD_GIRL_PROTOCOL_MESSAGE, GOOD_GIRL_PROTOCOL_TOAST_MS);
      return;
    }

    if (outcome.type === 'unknown-word') {
      this.view.shakeRow(rowIndex);
      this.view.showToast('Not in word list');
      return;
    }

    if (outcome.type !== 'accepted') {
      return;
    }

    const token = this.gameToken;
    this.isRevealing = true;

    try {
      this.onGuess?.({
        word: outcome.word,
        result: outcome.result,
        rowIndex: outcome.rowIndex,
        tries: this.game.guessCount,
        status: outcome.status,
      });
    } catch {
      // Recording a guess must never interrupt the game.
    }

    try {
      await this.view.revealGuess(outcome.rowIndex, outcome.word, outcome.result);
      if (!this.isCurrent(token)) {
        return;
      }

      this.view.updateKeyboard(this.game.keyboardStates);

      if (outcome.status === GAME_STATUS.WON) {
        this.view.finishBoard(outcome.rowIndex + 1);
        this.view.playWinAnimation(outcome.rowIndex);
        if (!this.isCurrent(token)) {
          return;
        }
        this.onFinish?.({
          won: true,
          tries: this.game.guessCount,
          answer: this.game.answer,
          rowIndex: outcome.rowIndex,
        });
      }
    } finally {
      if (token === this.gameToken) {
        this.isRevealing = false;
      }
    }
  }

  canPlay() {
    if (this.partyMode) {
      return (
        this.active &&
        this.partyCanPlay &&
        this.partyState?.status === GAME_STATUS.PLAYING &&
        !this.isRevealing &&
        !document.querySelector('dialog[open]')
      );
    }

    return (
      this.active &&
      !this.isRevealing &&
      this.game?.status === GAME_STATUS.PLAYING &&
      !document.querySelector('dialog[open]')
    );
  }

  isCurrent(token) {
    return this.active && token === this.gameToken;
  }
}

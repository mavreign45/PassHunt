import { Game, GAME_STATUS } from './game.js';
import { pickRandomAnswer, VALID_GUESSES } from './words.js';
import { WordleView } from './ui.js';

const wait = (milliseconds) =>
  new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });

export class StageGame {
  constructor({ onFinish, onGuess }) {
    this.onFinish = onFinish;
    this.onGuess = onGuess;
    this.active = false;
    this.isRevealing = false;
    this.game = null;
    this.gameToken = 0;
    this.view = new WordleView({ onKey: (key) => this.handleKey(key) });

    document.addEventListener('keydown', (event) => this.handlePhysicalKey(event));
  }

  start(answer) {
    this.gameToken += 1;
    this.game = new Game(answer, { validWords: VALID_GUESSES });
    this.active = true;
    this.isRevealing = false;
    this.view.resetBoard();
    this.view.resetKeyboard();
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
    if (!this.canPlay() || !this.game.addLetter(letter)) {
      return;
    }

    this.view.renderGuess(
      this.game.rowIndex,
      this.game.currentGuess,
      this.game.currentGuess.length - 1,
    );
  }

  removeLetter() {
    if (!this.canPlay() || !this.game.removeLetter()) {
      return;
    }

    this.view.renderGuess(this.game.rowIndex, this.game.currentGuess);
  }

  async submitGuess() {
    if (!this.canPlay()) {
      return;
    }

    const rowIndex = this.game.rowIndex;
    const outcome = this.game.submitGuess();

    if (outcome.type === 'incomplete') {
      this.view.shakeRow(rowIndex);
      this.view.showToast('Not enough letters');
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
        this.view.playWinAnimation(outcome.rowIndex);
        await wait(1050);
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

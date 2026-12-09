import { LINGO_QUESTIONS } from './lingo-questions.js';

const ROUNDS = 10;
const ADVANCE_DELAY_MS = 650;
const FAIL_DELAY_MS = 450;
const WIN_DELAY_MS = 0;

export class LingoGame {
  constructor({ onFinish }) {
    this.onFinish = onFinish;
    this.active = false;
    this.begun = false;
    this.won = false;
    this.failed = false;
    this.finishing = false;
    this.answerLocked = false;
    this.answered = 0;
    this.deck = [];
    this.current = null;
    this.runId = 0;
    this.advanceTimer = null;
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;

    this.root = document.querySelector('#lingo-stage');
    this.progress = document.querySelector('#lingo-progress');
    this.progressBar = document.querySelector('#lingo-progress-bar');
    this.roundLabel = document.querySelector('#lingo-round');
    this.category = document.querySelector('#lingo-category');
    this.score = document.querySelector('#lingo-score');
    this.pips = [...document.querySelectorAll('[data-lingo-pip]')];
    this.prompt = document.querySelector('#lingo-prompt');
    this.choices = document.querySelector('#lingo-choices');
    this.feedback = document.querySelector('#lingo-feedback');

    if (!this.root || !this.choices) {
      return;
    }

    this.choices.addEventListener('click', (event) => this.handleChoice(event));
  }

  get isPlaying() {
    return this.active && !this.won && !this.failed;
  }

  get isFinishing() {
    return this.active && this.finishing;
  }

  start() {
    this.runId += 1;
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;
    this.active = true;
    this.begun = false;
    this.won = false;
    this.failed = false;
    this.finishing = false;
    this.answerLocked = false;
    this.answered = 0;
    this.deck = this.buildDeck();
    this.current = null;
    this.clearAdvanceTimer();
    this.root.classList.remove('is-won', 'is-failed');
    this.setMessage('Choose one answer. There is no timer.');
    this.updateProgress();
    this.renderQuestion();
  }

  begin() {
    if (!this.active || this.won || this.failed) {
      return;
    }

    this.begun = true;
    this.focus();
  }

  startParty(state, { canPlay = false, onMove = null } = {}) {
    this.runId += 1;
    this.active = true;
    this.begun = true;
    this.partyMode = true;
    this.partyOnMove = onMove;
    this.partyCanPlay = Boolean(canPlay);
    this.answerLocked = false;
    this.clearAdvanceTimer();
    this.deck = Array.isArray(state?.deck) && state.deck.length
      ? state.deck
      : this.buildDeck();
    this.answered = Number.isInteger(state?.answered) ? state.answered : 0;
    this.won = state?.status === 'won';
    this.failed = state?.status === 'lost';
    this.current = this.deck[this.answered] ?? null;
    this.root.classList.toggle('is-won', this.won);
    this.root.classList.toggle('is-failed', this.failed);
    this.updateProgress();

    if (this.won || this.failed) {
      this.partyCanPlay = false;
      this.answerLocked = true;
      this.choices.replaceChildren();
      this.setMessage(
        this.won
          ? 'The party completed the Lingo run.'
          : 'The party run ended on a wrong answer.',
        this.won ? 'correct' : 'wrong',
      );
    } else {
      this.renderQuestion();
    }

    if (this.partyCanPlay) {
      this.focus();
    }
  }

  capturePartyState() {
    if (!this.partyMode) {
      return null;
    }

    return {
      deck: this.deck,
      answered: this.answered,
      status: this.won ? 'won' : this.failed ? 'lost' : 'playing',
    };
  }

  applyPartyState(state, { canPlay = false } = {}) {
    if (!this.partyMode || !state) {
      return;
    }

    this.deck = Array.isArray(state.deck) && state.deck.length ? state.deck : this.deck;
    this.answered = Number.isInteger(state.answered) ? state.answered : 0;
    this.won = state.status === 'won';
    this.failed = state.status === 'lost';
    this.current = this.deck[this.answered] ?? null;
    this.partyCanPlay = Boolean(canPlay) && !this.won && !this.failed;
    this.answerLocked = this.won || this.failed;
    this.root.classList.toggle('is-won', this.won);
    this.root.classList.toggle('is-failed', this.failed);
    this.clearAdvanceTimer();
    this.updateProgress();

    if (this.won || this.failed) {
      this.choices.replaceChildren();
      this.setMessage(
        this.won
          ? 'The party completed the Lingo run.'
          : 'The party run ended on a wrong answer.',
        this.won ? 'correct' : 'wrong',
      );
      return;
    }

    this.renderQuestion();

    if (this.partyCanPlay) {
      this.focus();
    }
  }

  setPartyTurn(canPlay) {
    if (!this.partyMode) {
      return;
    }

    this.partyCanPlay = Boolean(canPlay) && !this.won && !this.failed;
    this.answerLocked = false;

    if (!this.won && !this.failed) {
      this.renderQuestion();
    }
  }

  deactivate() {
    this.runId += 1;
    this.active = false;
    this.begun = false;
    this.won = false;
    this.failed = false;
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;
    this.finishing = false;
    this.answerLocked = false;
    this.current = null;
    this.clearAdvanceTimer();
    this.root.classList.remove('is-won', 'is-failed');
    this.choices.replaceChildren();
  }

  focus() {
    const first = this.choices.querySelector('button:not(:disabled)');
    first?.focus({ preventScroll: true });
  }

  renderQuestion() {
    if (!this.active || this.won || this.failed) {
      return;
    }

    this.current = this.deck[this.answered] ?? null;

    if (!this.current) {
      this.finish();
      return;
    }

    this.answerLocked = false;
    this.root.classList.remove('is-failed');
    this.choices.replaceChildren();

    for (const [index, choice] of this.current.choices.entries()) {
      const button = document.createElement('button');
      button.className = 'lingo-choice';
      button.type = 'button';
      button.dataset.lingoChoice = String(index);

      const key = document.createElement('span');
      key.className = 'lingo-choice__key';
      key.textContent = String.fromCharCode(65 + index);

      const label = document.createElement('span');
      label.className = 'lingo-choice__label';
      label.textContent = choice;

      button.append(key, label);

      if (this.partyMode && !this.partyCanPlay) {
        button.disabled = true;
        button.setAttribute('aria-disabled', 'true');
      }

      this.choices.append(button);
    }

    if (this.prompt) {
      this.prompt.textContent = this.current.prompt;
    }

    if (this.category) {
      this.category.textContent = this.current.category;
    }

    if (this.roundLabel) {
      this.roundLabel.textContent = `ROUND ${this.answered + 1} OF ${ROUNDS}`;
    }

    this.setMessage('Choose one answer. There is no timer.');
    this.updateProgress();

    if (this.begun && (!this.partyMode || this.partyCanPlay)) {
      this.focus();
    }
  }

  handleChoice(event) {
    const button = event.target.closest('[data-lingo-choice]');

    if (!button || !this.choices.contains(button)) {
      return;
    }

    if (this.partyMode && !this.partyCanPlay) {
      return;
    }

    this.answer(Number(button.dataset.lingoChoice));
  }

  answer(index) {
    if (
      !this.active ||
      this.won ||
      this.failed ||
      this.answerLocked ||
      !this.current ||
      (this.partyMode && !this.partyCanPlay)
    ) {
      return;
    }

    const buttons = [...this.choices.querySelectorAll('[data-lingo-choice]')];
    const chosen = buttons[index];

    if (!chosen) {
      return;
    }

    this.answerLocked = true;

    for (const [buttonIndex, button] of buttons.entries()) {
      const isCorrect = this.current.choices[buttonIndex] === this.current.answer;
      button.disabled = true;
      button.classList.toggle('is-correct', isCorrect);
      button.classList.toggle('is-wrong', buttonIndex === index && !isCorrect);
      button.setAttribute('aria-disabled', 'true');
    }

    if (this.partyMode) {
      const correct = this.current.choices[index] === this.current.answer;
      this.partyCanPlay = false;
      this.clearAdvanceTimer();

      if (!correct) {
        this.failed = true;
        this.root.classList.add('is-failed');
        this.setMessage(`Not quite. The answer was “${this.current.answer}”.`, 'wrong');
      } else {
        this.answered += 1;
        this.updateProgress();
        this.setMessage(`Correct — ${this.answered} of ${ROUNDS}.`, 'correct');

        if (this.answered >= ROUNDS) {
          this.won = true;
          this.root.classList.add('is-won');
        }
      }

      const status = this.won ? 'won' : this.failed ? 'lost' : 'playing';
      const delay = this.won ? WIN_DELAY_MS : this.failed ? FAIL_DELAY_MS : ADVANCE_DELAY_MS;
      const runId = this.runId;

      this.advanceTimer = window.setTimeout(() => {
        if (this.runId !== runId || !this.active || !this.partyMode) {
          return;
        }

        const state = this.capturePartyState();
        this.partyState = state;
        this.partyOnMove?.({ state, status });
      }, delay);
      return;
    }

    if (this.current.choices[index] !== this.current.answer) {
      this.fail(index);
      return;
    }

    this.answered += 1;
    this.updateProgress();
    this.setMessage(`Correct — ${this.answered} of ${ROUNDS}.`, 'correct');

    if (this.answered >= ROUNDS) {
      this.finish();
      return;
    }

    const runId = this.runId;
    this.clearAdvanceTimer();
    this.advanceTimer = window.setTimeout(() => {
      if (this.runId === runId && this.active && !this.won && !this.failed) {
        this.renderQuestion();
      }
    }, ADVANCE_DELAY_MS);
  }

  fail(index) {
    this.failed = true;
    this.finishing = false;
    this.answerLocked = true;
    this.root.classList.add('is-failed');
    this.clearAdvanceTimer();

    const correct = this.current.answer;
    this.setMessage(`Not quite. The answer was “${correct}”.`, 'wrong');

    const record = this.deck[this.answered];
    const round = this.answered + 1;
    const chosen = record?.choices?.[index] ?? '';
    const runId = this.runId;

    this.advanceTimer = window.setTimeout(() => {
      if (this.runId !== runId || !this.active) {
        return;
      }

      this.onFinish?.({
        won: false,
        tries: round,
        round,
        answer: correct,
        choice: chosen,
      });
    }, FAIL_DELAY_MS);
  }

  finish() {
    this.won = true;
    this.finishing = true;
    this.answerLocked = true;
    this.clearAdvanceTimer();
    this.root.classList.add('is-won');
    this.setMessage(`Perfect run — ${ROUNDS} out of ${ROUNDS}.`, 'correct');

    const runId = this.runId;
    this.advanceTimer = window.setTimeout(() => {
      if (this.runId !== runId) {
        return;
      }

      this.finishing = false;
      this.onFinish?.({
        won: true,
        tries: ROUNDS,
        answer: 'LINGO',
        foundWord: 'LINGO',
        streak: ROUNDS,
      });
    }, WIN_DELAY_MS);
  }

  updateProgress() {
    const value = Math.max(0, Math.min(ROUNDS, this.answered));

    if (this.progressBar) {
      this.progressBar.style.width = `${(value / ROUNDS) * 100}%`;
    }

    if (this.progress) {
      this.progress.setAttribute('aria-valuenow', String(value));
    }

    if (this.score) {
      this.score.textContent = `${value} / ${ROUNDS}`;
    }

    for (const [index, pip] of this.pips.entries()) {
      pip.classList.toggle('is-filled', index < value);
    }
  }

  setMessage(text, state = '') {
    if (!this.feedback) {
      return;
    }

    this.feedback.textContent = text;

    if (state) {
      this.feedback.dataset.state = state;
    } else {
      delete this.feedback.dataset.state;
    }
  }

  clearAdvanceTimer() {
    if (this.advanceTimer) {
      window.clearTimeout(this.advanceTimer);
      this.advanceTimer = null;
    }
  }

  buildDeck() {
    const bank = shuffle(LINGO_QUESTIONS).slice(0, ROUNDS);

    return bank.map((question) => ({
      ...question,
      choices: shuffle(question.choices),
    }));
  }
}

function shuffle(values) {
  const copy = [...values];

  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }

  return copy;
}

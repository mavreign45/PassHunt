import { LINGO_QUESTIONS } from './lingo-questions.js';

const TARGET_POINTS = 10;
const ADVANCE_DELAY_MS = 1400;
const ANSWER_REVEAL_MS = 1400;
const WIN_DELAY_MS = 0;

export class LingoGame {
  constructor({ onFinish }) {
    this.onFinish = onFinish;
    this.active = false;
    this.begun = false;
    this.won = false;
    this.finishing = false;
    this.answerLocked = false;
    this.points = 0;
    this.questionIndex = 0;
    this.deck = [];
    this.current = null;
    this.runId = 0;
    this.advanceTimer = null;
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;
    this.shownRevealKey = null;
    this.presentTimer = null;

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
    return this.active && !this.won;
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
    this.finishing = false;
    this.answerLocked = false;
    this.points = 0;
    this.questionIndex = 0;
    this.deck = this.buildDeck();
    this.current = null;
    this.shownRevealKey = null;
    this.clearAdvanceTimer();
    this.clearPresentTimer();
    this.root.classList.remove('is-won');
    this.updateProgress();
    this.renderQuestion();
  }

  begin() {
    if (!this.active || this.won) {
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
    this.applyProgress(state);
    this.won = state?.status === 'won';
    this.shownRevealKey = state?.reveal ? revealKey(state.reveal) : null;
    this.root.classList.toggle('is-won', this.won);
    this.updateProgress();

    if (this.won) {
      this.partyCanPlay = false;
      this.answerLocked = true;
      this.choices.replaceChildren();
      this.setMessage('The party cleared the Lingo run.', 'correct');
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
      questionIndex: this.questionIndex,
      points: this.points,
      status: this.won ? 'won' : 'playing',
    };
  }

  applyPartyState(state, { canPlay = false } = {}) {
    if (!this.partyMode || !state) {
      return;
    }

    this.deck = Array.isArray(state.deck) && state.deck.length ? state.deck : this.deck;
    this.applyProgress(state);
    this.won = state.status === 'won';
    this.root.classList.toggle('is-won', this.won);
    this.clearAdvanceTimer();
    this.clearPresentTimer();
    this.updateProgress();

    const reveal = state.reveal && typeof state.reveal === 'object' ? state.reveal : null;
    const key = reveal ? revealKey(reveal) : null;

    if (reveal && key !== this.shownRevealKey) {
      this.shownRevealKey = key;
      this.partyCanPlay = false;
      this.answerLocked = true;
      this.showReveal(reveal);
      this.presentTimer = window.setTimeout(() => {
        this.presentTimer = null;
        this.presentPartyState(canPlay);
      }, ANSWER_REVEAL_MS);
      return;
    }

    this.presentPartyState(canPlay);
  }

  presentPartyState(canPlay) {
    this.answerLocked = this.won;

    if (this.won) {
      this.partyCanPlay = false;
      this.choices.replaceChildren();
      this.setMessage('The party cleared the Lingo run.', 'correct');
      return;
    }

    this.partyCanPlay = Boolean(canPlay);
    this.renderQuestion();

    if (this.partyCanPlay) {
      this.focus();
    }
  }

  showReveal(reveal) {
    this.clearAdvanceTimer();

    if (this.prompt) {
      this.prompt.textContent = reveal.prompt;
    }

    if (this.category) {
      this.category.textContent = reveal.category;
    }

    const buttons = [...this.choices.querySelectorAll('[data-lingo-choice]')];

    buttons.forEach((button, index) => {
      button.disabled = true;
      button.setAttribute('aria-disabled', 'true');
      button.classList.toggle('is-correct', index === reveal.correctIndex);
      button.classList.toggle('is-wrong', index === reveal.index && !reveal.correct);
    });

    this.setMessage(reveal.message, reveal.state);
  }

  submitPartyChoice(index) {
    if (!this.partyMode || !this.partyCanPlay || this.answerLocked) {
      return;
    }

    this.answerLocked = true;
    this.partyCanPlay = false;

    for (const button of this.choices.querySelectorAll('[data-lingo-choice]')) {
      button.disabled = true;
      button.setAttribute('aria-disabled', 'true');
    }

    this.partyOnMove?.({ move: { type: 'choice', index }, status: 'playing' });
  }

  abandonPendingMove() {
    this.answerLocked = false;
  }

  clearPresentTimer() {
    if (this.presentTimer) {
      window.clearTimeout(this.presentTimer);
      this.presentTimer = null;
    }
  }

  applyProgress(state) {
    this.points = Number.isInteger(state?.points)
      ? state.points
      : Number.isInteger(state?.answered)
        ? state.answered
        : 0;
    this.questionIndex = Number.isInteger(state?.questionIndex)
      ? state.questionIndex
      : this.points;
    this.ensureDeck();
    this.current = this.deck[this.questionIndex] ?? null;
  }

  setPartyTurn(canPlay) {
    if (!this.partyMode) {
      return;
    }

    this.partyCanPlay = Boolean(canPlay) && !this.won;
    this.answerLocked = false;

    if (!this.won) {
      this.renderQuestion();
    }
  }

  deactivate() {
    this.runId += 1;
    this.active = false;
    this.begun = false;
    this.won = false;
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;
    this.finishing = false;
    this.answerLocked = false;
    this.current = null;
    this.shownRevealKey = null;
    this.clearAdvanceTimer();
    this.clearPresentTimer();
    this.root.classList.remove('is-won');
    this.choices.replaceChildren();
  }

  focus() {
    const first = this.choices.querySelector('button:not(:disabled)');
    first?.focus({ preventScroll: true });
  }

  renderQuestion() {
    if (!this.active || this.won) {
      return;
    }

    this.ensureDeck();
    this.current = this.deck[this.questionIndex] ?? null;
    this.answerLocked = false;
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
      this.roundLabel.textContent = `QUESTION ${this.questionIndex + 1}`;
    }

    this.setMessage('Choose one answer. A wrong answer costs one point.');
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
    if (!this.active || this.won || this.answerLocked || !this.current) {
      return;
    }

    if (this.partyMode) {
      this.submitPartyChoice(index);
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

    const correct = this.current.choices[index] === this.current.answer;
    this.scoreAnswer(correct);
    this.clearAdvanceTimer();
    const runId = this.runId;

    if (this.partyMode) {
      this.partyCanPlay = false;
      this.questionIndex += 1;
      this.ensureDeck();
      const status = this.won ? 'won' : 'playing';

      this.advanceTimer = window.setTimeout(() => {
        if (this.runId !== runId || !this.active || !this.partyMode) {
          return;
        }

        const state = this.capturePartyState();
        this.partyState = state;
        this.partyOnMove?.({ state, status });
      }, this.won ? WIN_DELAY_MS : ADVANCE_DELAY_MS);
      return;
    }

    if (this.won) {
      this.finish();
      return;
    }

    this.questionIndex += 1;
    this.advanceTimer = window.setTimeout(() => {
      if (this.runId === runId && this.active && !this.won) {
        this.renderQuestion();
      }
    }, ADVANCE_DELAY_MS);
  }

  scoreAnswer(correct) {
    const answer = this.current.answer;

    if (correct) {
      this.points = Math.min(TARGET_POINTS, this.points + 1);
      this.setMessage(`Correct — ${this.points} of ${TARGET_POINTS}.`, 'correct');
    } else {
      const previous = this.points;
      this.points = Math.max(0, this.points - 1);
      this.setMessage(
        previous > 0
          ? `Not quite — the answer was “${answer}”. One point lost.`
          : `Not quite — the answer was “${answer}”. Already at zero.`,
        'wrong',
      );
    }

    this.won = this.points >= TARGET_POINTS;
    this.updateProgress();
  }

  finish() {
    this.won = true;
    this.finishing = true;
    this.answerLocked = true;
    this.clearAdvanceTimer();
    this.root.classList.add('is-won');
    this.setMessage(`Run cleared — ${TARGET_POINTS} points.`, 'correct');

    const runId = this.runId;
    this.advanceTimer = window.setTimeout(() => {
      if (this.runId !== runId) {
        return;
      }

      this.finishing = false;
      this.onFinish?.({
        won: true,
        tries: this.questionIndex + 1,
        answer: 'LINGO',
        foundWord: 'LINGO',
      });
    }, WIN_DELAY_MS);
  }

  updateProgress() {
    const value = Math.max(0, Math.min(TARGET_POINTS, this.points));

    if (this.progressBar) {
      this.progressBar.style.width = `${(value / TARGET_POINTS) * 100}%`;
    }

    if (this.progress) {
      this.progress.setAttribute('aria-valuenow', String(value));
    }

    if (this.score) {
      this.score.textContent = `${value} / ${TARGET_POINTS}`;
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

  ensureDeck() {
    if (this.questionIndex >= this.deck.length) {
      this.deck = [...this.deck, ...this.buildDeck()];
    }
  }

  buildDeck() {
    const bank = shuffle(LINGO_QUESTIONS).slice(0, TARGET_POINTS);

    return bank.map((question) => ({
      ...question,
      choices: shuffle(question.choices),
    }));
  }
}

function revealKey(reveal) {
  return JSON.stringify(reveal);
}

function shuffle(values) {
  const copy = [...values];

  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }

  return copy;
}

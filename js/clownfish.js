import { CLOWNFISH_QUESTIONS } from './clownfish-questions.js';
import { ClownfishScene } from './clownfish-scene.js';

const POINTS_TO_WIN = 5;
const QUESTION_SECONDS = 15;
const ANSWER_REVEAL_MS = 1400;
const WIN_DELAY_MS = 0;

const ZONES = Object.freeze([
  { name: 'THE REEF', depth: 0 },
  { name: 'LAGOON', depth: 10 },
  { name: 'THE DROP-OFF', depth: 20 },
  { name: 'BLUE WATER', depth: 30 },
  { name: 'DEEP REEF', depth: 40 },
  { name: 'THE TRENCH', depth: 50 },
]);

export class ClownfishGame {
  constructor({ onFinish }) {
    this.onFinish = onFinish;
    this.active = false;
    this.begun = false;
    this.won = false;
    this.finishing = false;
    this.answerLocked = false;
    this.points = 0;
    this.questionCount = 0;
    this.questionIndex = 0;
    this.current = null;
    this.deck = [];
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;
    this.runId = 0;
    this.timerId = null;
    this.nextTimer = null;
    this.presentTimer = null;
    this.timerStartedAt = 0;
    this.partyEndsAt = null;
    this.shownRevealKey = null;
    this.awaitingEcho = false;

    this.root = document.querySelector('#clownfish-stage');
    this.water = document.querySelector('#clownfish-water');
    this.zone = document.querySelector('#clownfish-zone');
    this.depth = document.querySelector('#clownfish-depth');
    this.pointsLabel = document.querySelector('#clownfish-points');
    this.pips = [...document.querySelectorAll('[data-clownfish-pip]')];
    this.questionLabel = document.querySelector('#clownfish-question-number');
    this.question = document.querySelector('#clownfish-question');
    this.form = document.querySelector('#clownfish-form');
    this.input = document.querySelector('#clownfish-answer');
    this.submit = document.querySelector('#clownfish-submit');
    this.timerTrack = document.querySelector('#clownfish-timer');
    this.timerBar = document.querySelector('#clownfish-timer-bar');
    this.timerLabel = document.querySelector('#clownfish-timer-label');
    this.message = document.querySelector('#clownfish-message');
    this.rule = document.querySelector('#clownfish-rule');

    if (!this.root || !this.form) {
      return;
    }

    this.scene = this.water ? new ClownfishScene(this.water) : null;
    this.form.addEventListener('submit', (event) => this.handleSubmit(event));
    this.input.addEventListener('input', () => {
      this.input.removeAttribute('aria-invalid');
      this.submit.disabled = !this.input.value.trim() || this.answerLocked;
    });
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
    this.partyEndsAt = null;
    this.shownRevealKey = null;
    this.awaitingEcho = false;
    this.pendingMove = false;
    this.timerTrack?.removeAttribute('hidden');
    this.active = true;
    this.begun = false;
    this.won = false;
    this.finishing = false;
    this.answerLocked = false;
    this.points = 0;
    this.questionCount = 0;
    this.deck = this.buildDeck();
    this.current = null;
    this.stopTimer();
    this.clearPendingTimers();
    this.root.classList.remove('is-won', 'is-surface');
    this.updateScore();
    this.setMessage('One word answers. Five points to clear the run.');
    this.nextQuestion();
    this.scene?.reset();
    this.scene?.start();
  }

  begin() {
    if (!this.active || this.won) {
      return;
    }

    this.begun = true;

    if (!this.partyMode && !this.timerId) {
      this.startTimer();
    }

    this.focus();
  }

  startParty(state, { canPlay = false, onMove = null, remainingMs = null } = {}) {
    this.runId += 1;
    this.active = true;
    this.begun = true;
    this.partyMode = true;
    this.partyOnMove = onMove;
    this.partyCanPlay = Boolean(canPlay);
    this.answerLocked = false;
    this.awaitingEcho = false;
    this.stopTimer();
    this.clearPendingTimers();
    this.deck = Array.isArray(state?.deck) && state.deck.length
      ? state.deck
      : this.buildDeck();
    this.questionIndex = Number.isInteger(state?.questionIndex)
      ? state.questionIndex
      : 0;
    this.questionCount = this.questionIndex + 1;
    this.points = Number.isInteger(state?.points) ? state.points : 0;
    this.turn = Number.isInteger(state?.turn) ? state.turn : 0;
    this.won = state?.status === 'won';
    this.current = this.deck[this.questionIndex] ?? this.deck[0] ?? null;
    this.shownRevealKey = state?.reveal ? revealKey(state.reveal) : null;
    this.partyEndsAt = endsAtFrom(remainingMs);
    this.root.classList.toggle('is-won', this.won);
    this.updateScore();
    this.scene?.reset();
    this.scene?.start();
    this.presentPartyState();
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

  applyPartyState(state, { canPlay = false, remainingMs = null } = {}) {
    if (!this.partyMode || !state) {
      return;
    }

    this.deck = Array.isArray(state.deck) && state.deck.length ? state.deck : this.deck;
    this.questionIndex = Number.isInteger(state.questionIndex) ? state.questionIndex : 0;
    this.questionCount = this.questionIndex + 1;
    this.points = Number.isInteger(state.points) ? state.points : 0;
    this.turn = Number.isInteger(state.turn) ? state.turn : this.turn;
    const wasWon = this.won;
    this.won = state.status === 'won';
    this.current = this.deck[this.questionIndex] ?? null;

    if (this.won && !wasWon && this.pendingMove) {
      this.pendingMove = false;
      this.celebrateTreasure();
    }

    const reveal = state.reveal && typeof state.reveal === 'object' ? state.reveal : null;
    const key = reveal ? revealKey(reveal) : null;

    if (this.awaitingEcho && key !== null && key === this.shownRevealKey) {
      this.awaitingEcho = false;
    }

    this.partyCanPlay = Boolean(canPlay) && !this.won && !this.awaitingEcho;
    this.answerLocked = this.won;
    const holdingReveal = Boolean(reveal && key !== this.shownRevealKey);
    this.partyEndsAt = endsAtFrom(
      Number.isFinite(remainingMs)
        ? remainingMs + (holdingReveal ? ANSWER_REVEAL_MS : 0)
        : remainingMs,
    );
    this.stopTimer();
    this.clearPresentTimer();
    this.root.classList.toggle('is-won', this.won);
    this.updateScore();

    if (reveal && key !== this.shownRevealKey) {
      this.shownRevealKey = key;
      this.awaitingEcho = false;
      this.partyCanPlay = Boolean(canPlay) && !this.won;
      this.showReveal(reveal);
      this.presentTimer = window.setTimeout(() => {
        this.presentTimer = null;
        this.presentPartyState();
      }, ANSWER_REVEAL_MS);
      return;
    }

    this.presentPartyState();
  }

  presentPartyState() {
    this.renderPartyQuestion();

    if (this.won) {
      this.stopTimer();
      this.timerTrack?.setAttribute('hidden', '');
      this.setMessage('The party reached the trench.', 'correct');
      this.scene?.react('win');
      return;
    }

    this.syncPartyTimer();
  }

  showReveal(reveal) {
    this.stopTimer();

    if (this.question) {
      this.question.textContent = reveal.prompt;
    }

    if (this.input) {
      this.input.disabled = true;
      this.input.value = reveal.typed || '';
      this.input.classList.toggle('is-correct', Boolean(reveal.correct));
      this.input.classList.toggle('is-wrong', !reveal.correct);
    }

    if (this.submit) {
      this.submit.disabled = true;
    }

    this.setMessage(reveal.message, reveal.state);
    this.scene?.react(reveal.correct ? 'correct' : 'wrong');
  }

  syncPartyTimer() {
    this.stopTimer();

    if (!this.timerTrack) {
      return;
    }

    if (!this.active || this.won || this.partyEndsAt === null) {
      this.timerTrack.setAttribute('hidden', '');
      return;
    }

    this.timerTrack.removeAttribute('hidden');
    const duration = QUESTION_SECONDS * 1000;
    const endsAt = this.partyEndsAt;
    const tick = () => {
      const remaining = Math.max(0, endsAt - Date.now());
      this.setTimer(remaining / duration, Math.ceil(remaining / 1000));

      if (remaining <= 0) {
        this.stopTimer();

        if (this.partyMode && this.partyCanPlay) {
          this.partyTimeout();
        }
      }
    };

    this.timerId = window.setInterval(tick, 100);
    tick();
  }

  submitPartyAnswer(value) {
    if (!this.partyMode || !this.partyCanPlay || this.answerLocked) {
      return;
    }

    this.answerLocked = true;
    this.partyCanPlay = false;
    this.awaitingEcho = true;
    this.pendingMove = true;
    this.stopTimer();

    if (this.input) {
      this.input.disabled = true;
    }

    if (this.submit) {
      this.submit.disabled = true;
    }

    this.partyOnMove?.({ move: { type: 'answer', value }, status: 'playing' });
  }

  partyTimeout() {
    if (!this.partyMode || !this.partyCanPlay || this.answerLocked) {
      return;
    }

    this.answerLocked = true;
    this.partyCanPlay = false;
    this.awaitingEcho = true;
    this.pendingMove = true;
    this.stopTimer();
    this.partyOnMove?.({ move: { type: 'timeout' }, status: 'playing' });
  }

  abandonPendingMove() {
    this.awaitingEcho = false;
    this.pendingMove = false;
    this.answerLocked = false;
  }

  setPartyTurn(canPlay) {
    if (!this.partyMode) {
      return;
    }

    this.partyCanPlay = Boolean(canPlay) && !this.won;
    this.answerLocked = this.won;
    this.renderPartyQuestion();
  }

  renderPartyQuestion() {
    if (!this.active || this.won || !this.current) {
      if (this.input) {
        this.input.disabled = true;
      }
      if (this.submit) {
        this.submit.disabled = true;
      }
      return;
    }

    this.answerLocked = false;

    if (this.question) {
      this.question.textContent = this.current.prompt;
    }

    if (this.questionLabel) {
      const number = Number.isInteger(this.turn) ? this.turn + 1 : this.questionIndex + 1;
      this.questionLabel.textContent = `QUESTION ${number}`;
    }

    if (this.input) {
      this.input.disabled = !this.partyCanPlay;
      this.input.value = '';
      this.input.classList.remove('is-correct', 'is-wrong');
      this.input.removeAttribute('aria-invalid');
    }

    if (this.submit) {
      this.submit.disabled = true;
    }

    this.setMessage(
      this.partyCanPlay
        ? 'Your turn. Type one word.'
        : 'Waiting for the next player.',
    );
    this.updateScore();

    if (this.partyCanPlay) {
      this.focus();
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
    this.partyEndsAt = null;
    this.shownRevealKey = null;
    this.awaitingEcho = false;
    this.pendingMove = false;
    this.finishing = false;
    this.answerLocked = false;
    this.current = null;
    this.stopTimer();
    this.clearPendingTimers();
    this.scene?.stop();
    this.root.classList.remove('is-won', 'is-surface');

    if (this.input) {
      this.input.disabled = true;
      this.input.value = '';
      this.input.classList.remove('is-correct', 'is-wrong');
    }

    if (this.submit) {
      this.submit.disabled = true;
    }
  }

  focus() {
    if (
      !this.active ||
      this.won ||
      this.answerLocked ||
      (this.partyMode && !this.partyCanPlay)
    ) {
      return;
    }

    this.input?.focus({ preventScroll: true });
  }

  nextQuestion() {
    if (!this.active || this.won) {
      return;
    }

    if (!this.deck.length) {
      this.deck = this.buildDeck();

      if (this.deck.length > 1 && this.deck[this.deck.length - 1].prompt === this.current?.prompt) {
        [this.deck[0], this.deck[this.deck.length - 1]] = [
          this.deck[this.deck.length - 1],
          this.deck[0],
        ];
      }
    }

    this.current = this.deck.pop();
    this.questionCount += 1;
    this.answerLocked = false;
    this.root.classList.remove('is-surface');

    if (this.input) {
      this.input.disabled = false;
      this.input.value = '';
      this.input.classList.remove('is-correct', 'is-wrong');
      this.input.removeAttribute('aria-invalid');
    }

    if (this.submit) {
      this.submit.disabled = true;
    }

    if (this.question) {
      this.question.textContent = this.current.prompt;
    }

    if (this.questionLabel) {
      this.questionLabel.textContent = `QUESTION ${this.questionCount}`;
    }

    this.setMessage('Type one word.');
    this.updateScore();

    if (this.begun) {
      this.startTimer();
    }

    this.focus();
  }

  handleSubmit(event) {
    event.preventDefault();

    if (
      !this.active ||
      this.won ||
      this.answerLocked ||
      !this.current ||
      (this.partyMode && !this.partyCanPlay)
    ) {
      return;
    }

    const value = this.input.value.trim();

    if (!value) {
      this.input.focus({ preventScroll: true });
      return;
    }

    if (this.partyMode) {
      this.submitPartyAnswer(value);
      return;
    }

    this.resolve(this.matches(value), 'typed');
  }

  resolve(correct, reason) {
    if (
      this.partyMode ||
      !this.active ||
      this.won ||
      this.answerLocked ||
      !this.current
    ) {
      return;
    }

    this.answerLocked = true;
    this.stopTimer();
    const typed = this.input ? this.input.value.trim() : '';

    if (this.input) {
      this.input.disabled = true;
      this.input.classList.toggle('is-correct', correct);
      this.input.classList.toggle('is-wrong', !correct);
    }

    if (this.submit) {
      this.submit.disabled = true;
    }

    const answer = this.current.answer;
    const firstQuestion = this.questionCount === 1;
    const previousPoints = this.points;
    let message;

    if (correct) {
      this.points = Math.min(POINTS_TO_WIN, this.points + 1);
      message = `Correct — ${answer}. Down you go.`;
    } else if (firstQuestion) {
      this.points = 0;
      const verb = reason === 'timeout' ? "Time's up" : 'Not quite';
      message = `${verb} — ${answer}. No penalty on the first question.`;
    } else {
      this.points = Math.max(0, this.points - 1);
      const verb = reason === 'timeout' ? "Time's up" : 'Not quite';
      message =
        previousPoints > 0 && this.points === 0
          ? `${verb} — ${answer}. Back to the reef.`
          : previousPoints === 0
            ? `${verb} — ${answer}. The current keeps you at the reef.`
            : `${verb} — ${answer}. Drifting up.`;
    }

    const messageState = correct ? 'correct' : 'wrong';
    this.setMessage(message, messageState);
    this.updateScore();
    this.scene?.react(correct ? 'correct' : 'wrong');

    if (this.partyMode) {
      this.partyCanPlay = false;
      this.partyEndsAt = null;
      this.awaitingEcho = true;
      const reveal = {
        prompt: this.current.prompt,
        typed,
        answer,
        correct,
        message,
        state: messageState,
      };
      this.shownRevealKey = revealKey(reveal);
      this.clearPresentTimer();
      const status = this.points >= POINTS_TO_WIN ? 'won' : 'playing';
      let nextDeck = this.deck;
      let nextIndex = this.questionIndex + 1;

      const partyWon = this.points >= POINTS_TO_WIN;

      if (partyWon) {
        this.won = true;
        this.root.classList.add('is-won');
        this.setMessage('Five points — the party reached the trench.', 'correct');
        this.scene?.react('win');
      } else if (nextIndex >= nextDeck.length) {
        nextDeck = this.buildDeck();
        nextIndex = 0;
      }

      const nextState = {
        deck: nextDeck,
        questionIndex: partyWon ? this.questionIndex : nextIndex,
        points: this.points,
        status,
        reveal,
      };
      const runId = this.runId;

      this.clearNextTimer();
      this.nextTimer = window.setTimeout(() => {
        this.nextTimer = null;

        if (this.runId !== runId || !this.active || !this.partyMode) {
          return;
        }

        const send = () => {
          if (this.runId !== runId || !this.active || !this.partyMode) {
            return;
          }

          this.partyState = nextState;
          this.partyOnMove?.({ state: nextState, status });
        };

        if (partyWon) {
          this.celebrateTreasure().then(send);
          return;
        }

        send();
      }, ANSWER_REVEAL_MS);
      return;
    }

    if (this.points >= POINTS_TO_WIN) {
      this.finish();
      return;
    }

    const runId = this.runId;
    this.clearNextTimer();
    this.nextTimer = window.setTimeout(() => {
      if (this.runId === runId && this.active && !this.won) {
        this.nextQuestion();
      }
    }, ANSWER_REVEAL_MS);
  }

  finish() {
    this.won = true;
    this.finishing = true;
    this.answerLocked = true;
    this.stopTimer();
    this.clearNextTimer();
    this.root.classList.add('is-won');

    if (this.input) {
      this.input.disabled = true;
    }

    if (this.submit) {
      this.submit.disabled = true;
    }

    this.setMessage('Five points — the trench is yours.', 'correct');
    this.scene?.react('win');

    const runId = this.runId;
    const complete = () => {
      if (this.runId !== runId) {
        return;
      }

      this.finishing = false;
      this.onFinish?.({
        won: true,
        tries: this.questionCount,
        answer: 'CLOWNFISH',
        points: this.points,
      });
    };

    this.celebrateTreasure().then(() => window.setTimeout(complete, WIN_DELAY_MS));
  }

  celebrateTreasure() {
    if (!this.scene) {
      return Promise.resolve();
    }

    const treasure = this.scene.swimToTreasure();
    const fallback = new Promise((resolve) => {
      window.setTimeout(resolve, 6000);
    });

    return Promise.race([treasure, fallback]);
  }

  startTimer() {
    if (!this.active || this.won || this.answerLocked || !this.current) {
      return;
    }

    this.stopTimer();
    const duration = QUESTION_SECONDS * 1000;
    this.timerStartedAt = Date.now();
    this.setTimer(1, QUESTION_SECONDS);

    this.timerId = window.setInterval(() => {
      const remaining = Math.max(0, duration - (Date.now() - this.timerStartedAt));
      const ratio = remaining / duration;
      this.setTimer(ratio, Math.ceil(remaining / 1000));

      if (remaining <= 0) {
        this.stopTimer();
        this.resolve(false, 'timeout');
      }
    }, 100);
  }

  stopTimer() {
    if (this.timerId) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  clearPresentTimer() {
    if (this.presentTimer) {
      window.clearTimeout(this.presentTimer);
      this.presentTimer = null;
    }
  }

  clearPendingTimers() {
    this.clearPresentTimer();
    this.clearNextTimer();
  }

  clearNextTimer() {
    if (this.nextTimer) {
      window.clearTimeout(this.nextTimer);
      this.nextTimer = null;
    }
  }

  setTimer(ratio, seconds) {
    const value = Math.max(0, Math.min(1, ratio));

    if (this.timerBar) {
      this.timerBar.style.width = `${value * 100}%`;
    }

    if (this.timerLabel) {
      this.timerLabel.textContent = `${Math.max(0, seconds)}s`;
    }

    if (this.timerTrack) {
      this.timerTrack.classList.toggle('is-urgent', value <= 0.25);
      this.timerTrack.setAttribute('aria-valuenow', String(Math.max(0, seconds)));
    }
  }

  updateScore() {
    const point = Math.max(0, Math.min(POINTS_TO_WIN, this.points));
    const zone = ZONES[point];

    this.root.style.setProperty('--points', String(point));
    this.root.dataset.points = String(point);
    this.water?.setAttribute('data-zone', String(point));
    this.scene?.setDepth(point / POINTS_TO_WIN);

    if (this.pointsLabel) {
      this.pointsLabel.textContent = `${point} / ${POINTS_TO_WIN}`;
    }

    for (const [index, pip] of this.pips.entries()) {
      pip.classList.toggle('is-filled', index < point);
    }

    if (this.zone) {
      this.zone.textContent = zone.name;
    }

    if (this.depth) {
      this.depth.textContent = `${zone.depth} m`;
    }

    if (this.rule) {
      this.rule.textContent =
        point === 0
          ? this.questionCount <= 1
            ? 'A miss keeps you at the reef. A miss on the first question is free.'
            : 'A miss keeps you at the reef.'
          : 'A miss or timeout costs 1 point.';
    }
  }

  setMessage(text, state = '') {
    if (!this.message) {
      return;
    }

    this.message.textContent = text;

    if (state) {
      this.message.dataset.state = state;
    } else {
      delete this.message.dataset.state;
    }
  }

  matches(value) {
    if (!this.current) {
      return false;
    }

    const answer = normalizeAnswer(value);
    const expected = [this.current.answer, ...(this.current.aliases ?? [])].map(
      normalizeAnswer,
    );

    return expected.includes(answer);
  }

  buildDeck() {
    const deck = CLOWNFISH_QUESTIONS.map((question) => ({ ...question }));

    for (let index = deck.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [deck[index], deck[swap]] = [deck[swap], deck[index]];
    }

    return deck;
  }
}

function revealKey(reveal) {
  return JSON.stringify(reveal);
}

function endsAtFrom(remainingMs) {
  return Number.isFinite(remainingMs) ? Date.now() + Math.max(0, remainingMs) : null;
}

function normalizeAnswer(value) {
  const cleaned = String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^the\s+/, '');

  return cleaned.replace(/[^a-z0-9]/g, '');
}

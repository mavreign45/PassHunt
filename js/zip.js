import { VALID_GUESSES } from './words.js';
import { ZIP_WORD_SETS } from './zip-words.js';

const SIZE = 5;
const CELL_COUNT = SIZE * SIZE;
const SVG_NS = 'http://www.w3.org/2000/svg';

// A 5x5 spiral used as the seed for the path shuffler. Backbite moves turn it
// into a different full-grid path for every booth and word.
const BASE_PATH = [
  [0, 0],
  [0, 1],
  [0, 2],
  [0, 3],
  [0, 4],
  [1, 4],
  [2, 4],
  [3, 4],
  [4, 4],
  [4, 3],
  [4, 2],
  [4, 1],
  [4, 0],
  [3, 0],
  [2, 0],
  [1, 0],
  [1, 1],
  [1, 2],
  [1, 3],
  [2, 3],
  [3, 3],
  [3, 2],
  [3, 1],
  [2, 1],
  [2, 2],
];

const PATH_SHUFFLE_MOVES = 600;

const DIRECTIONS = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

export class ZipGame {
  constructor({ onFinish }) {
    this.onFinish = onFinish;
    this.active = false;
    this.solved = false;
    this.drawing = false;
    this.pointerId = null;
    this.stage = null;
    this.puzzle = null;
    this.path = [];
    this.cells = [];
    this.metrics = [];
    this.cellSize = 0;
    this.wrapSize = { width: 0, height: 0 };
    this.pointer = null;
    this.lastPoint = null;
    this.drawFrame = 0;
    this.partyMode = false;
    this.partyState = null;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyCheckpointsAtStart = new Set();
    this.partyEmitted = false;
    this.partyMoved = false;
    this.partyStatus = 'playing';

    this.root = document.querySelector('#zip-stage');
    this.board = document.querySelector('#zip-board');
    this.svg = document.querySelector('#zip-path');
    this.wrap = this.svg?.parentElement || null;
    this.progress = document.querySelector('#zip-progress');
    this.readout = document.querySelector('#zip-word');
    this.message = document.querySelector('#zip-message');
    this.instructions = document.querySelector('#zip-instructions');
    this.hintButton = document.querySelector('#zip-hint');
    this.hintText = document.querySelector('#zip-hint-text');
    this.resetButton = document.querySelector('#zip-reset');

    this.line = document.createElementNS(SVG_NS, 'path');
    this.line.setAttribute('class', 'zip-line');
    this.svg?.append(this.line);

    this.board.addEventListener('pointerdown', (event) => this.handlePointerDown(event));
    this.board.addEventListener('pointermove', (event) => this.handlePointerMove(event));
    this.board.addEventListener('pointerup', (event) => this.handlePointerEnd(event));
    this.board.addEventListener('pointercancel', (event) => this.handlePointerEnd(event));
    this.board.addEventListener('lostpointercapture', (event) => this.handlePointerEnd(event));
    this.resetButton.addEventListener('click', () => this.reset());
    this.hintButton.addEventListener('click', () => this.showHint());
    this.board.addEventListener('keydown', (event) => this.handleKeyDown(event));

    this.resizeObserver = new ResizeObserver(() => {
      this.measure();
      this.scheduleDraw();
    });

    if (this.wrap) {
      this.resizeObserver.observe(this.wrap);
    }
  }

  get isPlaying() {
    return this.active && !this.solved;
  }

  start(stage, { puzzle = null } = {}) {
    this.stage = stage;
    this.answerWord = stage.word ? String(stage.word).toUpperCase() : '';
    this.puzzle = puzzle ?? createZipPuzzle(stage.word, stage.booth);
    this.active = true;
    this.solved = false;
    this.drawing = false;
    this.pointerId = null;
    this.path = [];
    this.cells = [];
    this.metrics = [];
    this.pointer = null;
    this.lastPoint = null;
    this.hintLevel = 0;
    this.partyMode = false;
    this.partyState = null;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyCheckpointsAtStart = new Set();
    this.partyEmitted = false;
    this.partyMoved = false;
    this.partyStatus = 'playing';
    this.hintButton.hidden = false;
    this.resetButton.hidden = false;
    this.cancelDrawFrame();
    this.svg?.replaceChildren(this.line);
    this.line?.removeAttribute('d');
    this.message.textContent = 'Start at the green checkpoint.';
    this.message.classList.remove('is-error', 'is-success');
    this.hintText.textContent = '';
    this.hintText.hidden = true;
    this.hintButton.disabled = false;
    this.hintButton.textContent = 'Hint';
    this.instructions.textContent = `Start at the green letter. Fill every cell with one path. The ${this.puzzle.checkpoints.size} checkpoint letters must spell an English word.`;
    this.board.replaceChildren();

    for (let row = 0; row < SIZE; row += 1) {
      for (let column = 0; column < SIZE; column += 1) {
        const index = row * SIZE + column;
        const checkpoint = this.puzzle.checkpoints.get(index);
        const cell = document.createElement('div');
        cell.className = 'zip-cell';
        cell.dataset.index = String(index);
        cell.setAttribute('role', 'gridcell');

        if (index === this.puzzle.startCell) {
          cell.classList.add('is-checkpoint', 'is-start');
        } else if (checkpoint) {
          cell.classList.add('is-checkpoint');
        }

        if (checkpoint) {
          const node = document.createElement('span');
          node.className = 'zip-node';
          node.textContent = checkpoint.letter;
          cell.append(node);
          cell.setAttribute(
            'aria-label',
            `${checkpoint.letter} checkpoint${index === this.puzzle.startCell ? ', start' : ''}`,
          );
        } else {
          cell.setAttribute('aria-label', 'Empty cell');
        }

        this.board.append(cell);
        this.cells.push(cell);
      }
    }

    this.update();
    window.requestAnimationFrame(() => {
      this.measure();
      this.update();
    });
    return this.puzzle;
  }

  startParty(state, { canPlay = false, onMove = null } = {}) {
    const shared = state || {};
    const stage = {
      word: shared.word,
      booth: shared.booth,
      category: shared.category || '',
    };
    const publicPuzzle =
      shared.puzzle && shared.puzzle.public
        ? {
            public: true,
            startCell: shared.puzzle.startCell,
            checkpoints: new Map(shared.puzzle.checkpoints),
          }
        : null;

    this.start(stage, { puzzle: publicPuzzle });
    this.partyMode = true;
    this.partyOnMove = onMove;
    this.partyState = null;
    this.path =
      Array.isArray(shared.path) && shared.path.length
        ? shared.path.filter((index) => Number.isInteger(index))
        : [this.puzzle.startCell];
    this.partyStatus = shared.status === 'won' ? 'won' : 'playing';
    this.solved = this.partyStatus === 'won';
    this.partyCanPlay = Boolean(canPlay) && !this.solved;
    this.hintButton.hidden = true;
    this.resetButton.hidden = true;
    this.instructions.textContent =
      'Take turns. Start at the path end and trace to the next checkpoint letter. Reaching it passes the turn.';
    this.beginPartyTurn();

    if (this.partyStatus === 'won') {
      this.setMessage('The party completed the ZIP.', false, true);
    } else if (this.partyCanPlay) {
      this.setMessage('Your turn: reach the next checkpoint letter.');
    } else {
      this.setMessage('Waiting for the next player.');
    }

    this.update();
    window.requestAnimationFrame(() => {
      this.measure();
      this.update();
    });
  }

  capturePartyState() {
    if (!this.partyMode || !this.puzzle) {
      return null;
    }

    return {
      word: this.answerWord,
      booth: this.stage?.booth || '',
      path: [...this.path],
      status: this.partyStatus,
    };
  }

  applyPartyState(state, { canPlay = false } = {}) {
    if (!this.partyMode || !state) {
      return;
    }

    const samePuzzle =
      state.puzzle && state.puzzle.public
        ? Boolean(this.puzzle) &&
          this.puzzle.startCell === state.puzzle.startCell &&
          JSON.stringify([...this.puzzle.checkpoints.entries()]) ===
            JSON.stringify(state.puzzle.checkpoints)
        : String(state.word || '').toUpperCase() === this.answerWord &&
          String(state.booth || '').toUpperCase() ===
            String(this.stage?.booth || '').toUpperCase();

    if (!samePuzzle) {
      this.startParty(state, { canPlay, onMove: this.partyOnMove });
      return;
    }

    this.path = Array.isArray(state.path) && state.path.length
      ? state.path.filter((index) => Number.isInteger(index))
      : [this.puzzle.startCell];
    this.partyStatus = state.status === 'won' ? 'won' : 'playing';
    this.solved = this.partyStatus === 'won';
    this.partyCanPlay = Boolean(canPlay) && !this.solved;
    this.beginPartyTurn();

    if (this.partyStatus === 'won') {
      this.setMessage('The party completed the ZIP.', false, true);
    } else if (this.partyCanPlay) {
      this.setMessage('Your turn: reach the next checkpoint letter.');
    } else {
      this.setMessage('Waiting for the next player.');
    }

    this.update();
  }

  setPartyTurn(canPlay) {
    if (!this.partyMode) {
      return;
    }

    this.partyCanPlay = Boolean(canPlay) && !this.solved;
    this.beginPartyTurn();

    if (this.partyCanPlay) {
      this.setMessage('Your turn: reach the next checkpoint letter.');
      this.focus();
    } else if (!this.solved) {
      this.setMessage('Waiting for the next player.');
    }

    this.update();
  }

  beginPartyTurn() {
    this.partyEmitted = false;
    this.partyMoved = false;
    this.partyCheckpointsAtStart = new Set();

    // The checkpoint that ended the previous turn is not locked: the next
    // player may rewind and reroute to it, so reaching it again passes the
    // turn and a bad route can be corrected without also tracing the next
    // checkpoint.
    for (let position = 0; position < this.path.length - 1; position += 1) {
      const index = this.path[position];

      if (this.puzzle?.checkpoints.has(index)) {
        this.partyCheckpointsAtStart.add(index);
      }
    }
  }

  deactivate() {
    this.active = false;
    this.drawing = false;
    this.pointer = null;
    this.lastPoint = null;
    this.partyMode = false;
    this.partyState = null;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyCheckpointsAtStart = new Set();

    if (this.pointerId !== null) {
      try {
        this.board.releasePointerCapture(this.pointerId);
      } catch {
        // The pointer may already be released.
      }
    }

    this.pointerId = null;
    this.scheduleDraw();
  }

  focus() {
    this.board.focus({ preventScroll: true });
  }

  reset() {
    if (this.solved) {
      return;
    }

    this.path = [];
    this.drawing = false;
    this.pointerId = null;
    this.pointer = null;
    this.lastPoint = null;
    this.message.textContent = 'Start at the green checkpoint.';
    this.message.classList.remove('is-error', 'is-success');
    this.update();
    this.board.focus({ preventScroll: true });
  }

  showHint() {
    if (!this.active || this.solved || this.partyMode || !this.answerWord) {
      return;
    }

    this.hintLevel = Math.min(3, this.hintLevel + 1);
    this.hintText.hidden = false;

    if (this.hintLevel === 1) {
      this.hintText.textContent = `Category: ${this.stage.category || 'an English word'}. ${this.answerWord.length} letters.`;
    } else if (this.hintLevel === 2) {
      this.hintText.textContent = `The word begins ${this.answerWord.slice(0, 2)}…`;
    } else {
      this.hintText.textContent = `The word is ${this.answerWord}.`;
      this.hintButton.disabled = true;
      this.hintButton.textContent = 'Hint used';
      return;
    }

    this.hintButton.textContent = `Hint ${this.hintLevel}/3`;
  }

  handlePointerDown(event) {
    if (!this.active || this.solved) {
      return;
    }

    if (this.partyMode && (!this.partyCanPlay || this.partyEmitted)) {
      return;
    }

    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    const cell = event.target.closest?.('.zip-cell');
    if (!cell || !this.board.contains(cell)) {
      return;
    }

    const index = Number(cell.dataset.index);

    if (!Number.isInteger(index)) {
      return;
    }

    if (!this.metrics.length) {
      this.measure();
    }

    if (this.path.length === 0) {
      if (index !== this.puzzle.startCell) {
        this.setMessage('Start at the green checkpoint.', true);
        return;
      }

      this.path = [index];
    } else {
      const existing = this.path.indexOf(index);

      if (existing >= 0) {
        this.path = this.path.slice(0, existing + 1);
        this.partyMoved = true;
      } else if (!this.visitCell(index)) {
        this.setMessage('Continue from the end of the path, or reset it.', true);
        return;
      }
    }

    event.preventDefault();
    this.drawing = true;
    this.pointerId = event.pointerId;
    this.pointer = this.localPoint(event);
    this.lastPoint = this.pointer;

    try {
      this.board.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a convenience; drawing still works without it.
    }

    this.setMessage('Trace every cell. Drag back to undo.');
    this.update();
  }

  handlePointerMove(event) {
    if (!this.drawing || this.solved || event.pointerId !== this.pointerId) {
      return;
    }

    event.preventDefault();
    const point = this.localPoint(event);
    this.pointer = point;
    this.samplePath(point);
    this.update();
  }

  handlePointerEnd(event) {
    if (this.pointerId === null || event.pointerId !== this.pointerId) {
      return;
    }

    const shouldEmit =
      this.partyMode &&
      this.partyCanPlay &&
      this.partyMoved &&
      !this.partyEmitted &&
      !this.solved &&
      this.reachedNewCheckpoint();

    const keepsTurn =
      this.partyMode &&
      this.partyCanPlay &&
      this.partyMoved &&
      !this.partyEmitted &&
      !this.solved;

    this.drawing = false;
    this.pointerId = null;
    this.pointer = null;
    this.lastPoint = null;

    try {
      this.board.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already be released.
    }

    if (shouldEmit) {
      this.emitPartyTurn();
      return;
    }

    if (keepsTurn) {
      this.setMessage('Keep tracing to the next checkpoint letter to pass the turn.');
    }

    this.update();
  }

  handleKeyDown(event) {
    if (!this.active || this.solved || this.partyMode) {
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();

      if (this.path.length === 0) {
        this.path = [this.puzzle.startCell];
        this.update();
      }

      return;
    }

    if (event.key === 'Backspace') {
      event.preventDefault();

      if (this.path.length > 1) {
        this.path.pop();
        this.update();
      }

      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      this.reset();
      return;
    }

    const direction = DIRECTIONS[event.key];
    if (!direction) {
      return;
    }

    event.preventDefault();

    if (this.path.length === 0) {
      return;
    }

    const lastIndex = this.path[this.path.length - 1];
    const row = Math.floor(lastIndex / SIZE);
    const column = lastIndex % SIZE;
    const nextRow = row + direction[0];
    const nextColumn = column + direction[1];

    if (nextRow < 0 || nextRow >= SIZE || nextColumn < 0 || nextColumn >= SIZE) {
      return;
    }

    if (this.visitCell(nextRow * SIZE + nextColumn)) {
      this.update();
    }
  }

  // Pointer events are sampled along the movement segment. This means a fast
  // swipe still visits every crossed cell instead of jumping over the board.
  samplePath(point) {
    const from = this.lastPoint || point;
    const deltaX = point.x - from.x;
    const deltaY = point.y - from.y;
    const distance = Math.hypot(deltaX, deltaY);
    const step = Math.max(3, (this.cellSize || 40) / 4);
    const steps = Math.min(160, Math.max(1, Math.ceil(distance / step)));

    for (let stepIndex = 1; stepIndex <= steps; stepIndex += 1) {
      const progress = stepIndex / steps;
      const index = this.cellAtPoint({
        x: from.x + deltaX * progress,
        y: from.y + deltaY * progress,
      });

      if (index >= 0) {
        this.visitCell(index);
      }

      if (this.solved || this.partyEmitted) {
        break;
      }
    }

    this.lastPoint = point;
  }

  visitCell(index) {
    if (!Number.isInteger(index) || this.solved || !this.puzzle) {
      return false;
    }

    if (this.partyMode && (!this.partyCanPlay || this.partyEmitted)) {
      return false;
    }

    const lastIndex = this.path[this.path.length - 1];

    if (index === lastIndex) {
      return false;
    }

    if (lastIndex === undefined) {
      return false;
    }

    const existing = this.path.indexOf(index);

    if (existing >= 0) {
      this.path = this.path.slice(0, existing + 1);
      this.partyMoved = true;
      this.setMessage('Path rewound. Continue from here.');
      return true;
    }

    const lastRow = Math.floor(lastIndex / SIZE);
    const lastColumn = lastIndex % SIZE;
    const row = Math.floor(index / SIZE);
    const column = index % SIZE;

    if (Math.abs(lastRow - row) + Math.abs(lastColumn - column) !== 1) {
      return false;
    }

    this.path.push(index);
    this.partyMoved = true;

    if (this.message.classList.contains('is-error')) {
      this.setMessage('Keep tracing.');
    }

    if (this.partyMode) {
      if (this.path.length === CELL_COUNT) {
        this.emitPartyTurn();
      } else if (this.reachedNewCheckpoint()) {
        this.emitPartyTurn();
      }

      return true;
    }

    if (this.path.length === CELL_COUNT) {
      this.evaluatePath();
    }

    return true;
  }

  reachedNewCheckpoint() {
    const last = this.path[this.path.length - 1];
    return (
      this.puzzle.checkpoints.has(last) &&
      !this.partyCheckpointsAtStart.has(last)
    );
  }

  evaluatePartyPath() {
    const letters = this.path
      .map((index) => this.puzzle.checkpoints.get(index)?.letter)
      .filter(Boolean)
      .join('');
    const word = letters.toLowerCase();
    const expected = this.answerWord.toUpperCase();
    const accepted =
      letters === expected ||
      VALID_GUESSES.has(word) ||
      ZIP_WORD_SETS[this.answerWord.length]?.has(letters);

    if (accepted) {
      this.partyStatus = 'won';
      this.solved = true;
      this.partyCanPlay = false;
      this.drawing = false;
      this.pointer = null;
      this.lastPoint = null;
      this.setMessage(`“${letters}” — the party completed the ZIP.`, false, true);
    } else {
      this.partyStatus = 'playing';
      this.setMessage(
        `“${letters || '—'}” is not in the word list. The next player can undo and reroute.`,
        true,
      );
    }

    this.update();
  }

  emitPartyTurn() {
    if (!this.partyMode || this.partyEmitted) {
      return;
    }

    this.partyEmitted = true;
    this.partyCanPlay = false;
    this.drawing = false;
    this.pointer = null;
    this.lastPoint = null;

    if (this.pointerId !== null) {
      try {
        this.board.releasePointerCapture(this.pointerId);
      } catch {
        // The browser may already have released the pointer.
      }
    }

    const state = this.capturePartyState();
    this.partyState = state;
    this.update();
    this.partyOnMove?.({
      move: { type: 'path', path: [...this.path] },
      status: 'playing',
    });
  }

  evaluatePath() {
    const letters = this.path
      .map((index) => this.puzzle.checkpoints.get(index)?.letter)
      .filter(Boolean)
      .join('');
    const word = letters.toLowerCase();
    const expected = this.answerWord.toUpperCase();
    const accepted =
      letters === expected ||
      VALID_GUESSES.has(word) ||
      ZIP_WORD_SETS[this.answerWord.length]?.has(letters);

    if (accepted) {
      this.solved = true;
      this.drawing = false;
      this.pointer = null;
      this.lastPoint = null;
      this.setMessage(`“${letters}” — word complete.`, false, true);
      this.update();
      this.onFinish?.({
        won: true,
        tries: 1,
        answer: this.answerWord,
        foundWord: letters,
        game: 'zip',
      });
      return;
    }

    this.setMessage(
      `“${letters || '—'}” is not in the word list. Backtrack or reset and try another route.`,
      true,
    );
  }

  update() {
    if (!this.puzzle) {
      return;
    }

    const visited = new Set(this.path);
    const lastIndex = this.path.length ? this.path[this.path.length - 1] : -1;
    const letters = this.path
      .map((index) => this.puzzle.checkpoints.get(index)?.letter)
      .filter(Boolean)
      .join('');

    this.cells.forEach((cell, index) => {
      const isVisited = visited.has(index);
      const isCurrent = index === lastIndex;
      this.toggleClass(cell, 'is-visited', isVisited);
      this.toggleClass(cell, 'is-current', isCurrent);
      const selected = isVisited ? 'true' : 'false';

      if (cell.getAttribute('aria-selected') !== selected) {
        cell.setAttribute('aria-selected', selected);
      }
    });

    const progressText = `${this.path.length} / ${CELL_COUNT} cells`;
    if (this.progress.textContent !== progressText) {
      this.progress.textContent = progressText;
    }

    const readoutText = letters || '—';
    if (this.readout.textContent !== readoutText) {
      this.readout.textContent = readoutText;
    }

    this.scheduleDraw();
  }

  toggleClass(element, className, enabled) {
    if (element.classList.contains(className) !== enabled) {
      element.classList.toggle(className, enabled);
    }
  }

  setMessage(message, isError = false, isSuccess = false) {
    this.message.textContent = message;
    this.message.classList.toggle('is-error', isError);
    this.message.classList.toggle('is-success', isSuccess);
  }

  measure() {
    if (!this.wrap || !this.cells.length) {
      return;
    }

    const wrapRect = this.wrap.getBoundingClientRect();

    if (!wrapRect.width || !wrapRect.height) {
      return;
    }

    this.wrapSize = { width: wrapRect.width, height: wrapRect.height };
    this.metrics = this.cells.map((cell) => {
      const rect = cell.getBoundingClientRect();
      return {
        left: rect.left - wrapRect.left,
        top: rect.top - wrapRect.top,
        width: rect.width,
        height: rect.height,
        cx: rect.left - wrapRect.left + rect.width / 2,
        cy: rect.top - wrapRect.top + rect.height / 2,
      };
    });

    const sample = this.metrics[0];
    this.cellSize = Math.min(sample.width, sample.height);
    this.svg.setAttribute('viewBox', `0 0 ${wrapRect.width} ${wrapRect.height}`);
    this.line.style.strokeWidth = `${Math.max(6, this.cellSize * 0.46)}px`;
  }

  cellAtPoint(point) {
    for (let index = 0; index < this.metrics.length; index += 1) {
      const metric = this.metrics[index];

      if (
        point.x >= metric.left &&
        point.x <= metric.left + metric.width &&
        point.y >= metric.top &&
        point.y <= metric.top + metric.height
      ) {
        return index;
      }
    }

    return -1;
  }

  localPoint(event) {
    const rect = this.wrap.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  cancelDrawFrame() {
    if (this.drawFrame) {
      window.cancelAnimationFrame(this.drawFrame);
      this.drawFrame = 0;
    }
  }

  scheduleDraw() {
    if (this.drawFrame) {
      return;
    }

    this.drawFrame = window.requestAnimationFrame(() => {
      this.drawFrame = 0;
      this.draw();
    });
  }

  draw() {
    if (!this.line) {
      return;
    }

    if (!this.puzzle || !this.path.length || !this.metrics.length) {
      this.line.removeAttribute('d');
      return;
    }

    const points = this.path
      .map((index) => this.metrics[index])
      .filter(Boolean)
      .map((metric) => ({ x: metric.cx, y: metric.cy }));

    if (this.drawing && this.pointer && !this.solved && points.length) {
      const tail = this.tailPoint(points[points.length - 1], this.pointer);

      if (tail) {
        points.push(tail);
      }
    }

    const d = roundedPath(points, Math.max(8, this.cellSize * 0.34));

    if (d) {
      this.line.setAttribute('d', d);
    } else {
      this.line.removeAttribute('d');
    }
  }

  // The line head stretches toward the finger while staying inside the current
  // cell, which keeps the gesture responsive without revealing the next step.
  tailPoint(center, pointer) {
    const deltaX = pointer.x - center.x;
    const deltaY = pointer.y - center.y;
    const distance = Math.hypot(deltaX, deltaY);

    if (distance < 1) {
      return null;
    }

    const limit = Math.max(8, this.cellSize * 0.62);

    if (distance <= limit) {
      return { x: pointer.x, y: pointer.y };
    }

    return {
      x: center.x + (deltaX / distance) * limit,
      y: center.y + (deltaY / distance) * limit,
    };
  }
}

export function createZipPuzzle(wordValue, boothValue = 'W1') {
  const word = String(wordValue ?? '').toUpperCase();
  const booth = String(boothValue ?? 'W1').toUpperCase();
  const validWord =
    /^[A-Z]{5,7}$/.test(word) &&
    (VALID_GUESSES.has(word.toLowerCase()) || ZIP_WORD_SETS[word.length]?.has(word));

  if (!validWord) {
    throw new Error('A Word Zip puzzle needs a real five-to-seven-letter English word.');
  }

  // Every client in a party derives the same board from the booth and word.
  const seed = hashString(`zip-v2:${booth}:${word}`);
  const random = createSeededRandom(seed);
  const solutionPath = createHamiltonianPath(random);
  const pathCells = solutionPath.map((index) => [
    Math.floor(index / SIZE),
    index % SIZE,
  ]);
  const checkpointIndexes = buildCheckpointIndexes(word.length);
  const checkpoints = new Map();

  checkpointIndexes.forEach((pathIndex, order) => {
    const [row, column] = pathCells[pathIndex];
    const cellIndex = row * SIZE + column;
    checkpoints.set(cellIndex, {
      letter: word[order],
      order,
    });
  });

  const [startRow, startColumn] = pathCells[0];
  const startCell = startRow * SIZE + startColumn;

  return {
    word,
    startCell,
    checkpoints,
    pathCells,
    checkpointIndexes,
    solutionPath,
  };
}

function createHamiltonianPath(random) {
  const path = BASE_PATH.map(([row, column]) => row * SIZE + column);

  for (let move = 0; move < PATH_SHUFFLE_MOVES; move += 1) {
    if (!applyBackbiteMove(path, random)) {
      break;
    }
  }

  return path;
}

// Pick an endpoint, connect it to a non-adjacent neighbour, then remove the
// edge that used to lead to that neighbour. The result is another Hamiltonian
// path, so every puzzle still covers all 25 cells exactly once.
function applyBackbiteMove(path, random) {
  const starts = random() < 0.5 ? [true, false] : [false, true];

  for (const fromStart of starts) {
    const endpoint = fromStart ? path[0] : path[path.length - 1];
    const neighbors = shuffled(gridNeighbors(endpoint), random);

    for (const neighbor of neighbors) {
      const index = path.indexOf(neighbor);

      if (fromStart) {
        if (index <= 1) {
          continue;
        }

        const next = path.slice(0, index).reverse().concat(path.slice(index));
        path.splice(0, path.length, ...next);
        return true;
      }

      if (index < 0 || index >= path.length - 2) {
        continue;
      }

      const next = path.slice(0, index + 1).concat(path.slice(index + 1).reverse());
      path.splice(0, path.length, ...next);
      return true;
    }
  }

  return false;
}

function gridNeighbors(index) {
  const row = Math.floor(index / SIZE);
  const column = index % SIZE;
  const neighbors = [];

  if (row > 0) {
    neighbors.push(index - SIZE);
  }

  if (row < SIZE - 1) {
    neighbors.push(index + SIZE);
  }

  if (column > 0) {
    neighbors.push(index - 1);
  }

  if (column < SIZE - 1) {
    neighbors.push(index + 1);
  }

  return neighbors;
}

function shuffled(values, random) {
  const copy = [...values];

  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }

  return copy;
}

function createSeededRandom(seed) {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function buildCheckpointIndexes(length) {
  if (length <= 1) {
    return [0];
  }

  const last = CELL_COUNT - 1;
  return Array.from({ length }, (_, index) => Math.round((index * last) / (length - 1)));
}

function roundedPath(points, radius) {
  if (!points.length) {
    return '';
  }

  const format = (point) => `${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
  let path = `M ${format(points[0])}`;

  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const next = points[index + 1];
    const incoming = Math.hypot(current.x - previous.x, current.y - previous.y);
    const outgoing = Math.hypot(next.x - current.x, next.y - current.y);
    const cut = Math.min(radius, incoming / 2, outgoing / 2);

    if (!incoming || !outgoing) {
      continue;
    }

    const before = {
      x: current.x + ((previous.x - current.x) / incoming) * cut,
      y: current.y + ((previous.y - current.y) / incoming) * cut,
    };
    const after = {
      x: current.x + ((next.x - current.x) / outgoing) * cut,
      y: current.y + ((next.y - current.y) / outgoing) * cut,
    };

    path += ` L ${format(before)} Q ${format(current)} ${format(after)}`;
  }

  path += ` L ${format(points[points.length - 1])}`;
  return path;
}

function hashString(value) {
  let hash = 0;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }

  return hash;
}

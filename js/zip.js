import { VALID_GUESSES } from './words.js';
import { ZIP_WORD_SETS } from './zip-words.js';

const SIZE = 5;
const CELL_COUNT = SIZE * SIZE;

// A 5x5 spiral that visits every cell exactly once. Rotations and reflections
// give the booth puzzles different looks while keeping the same guarantees.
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

const TRANSFORMS = [
  ([row, column]) => [row, column],
  ([row, column]) => [row, SIZE - 1 - column],
  ([row, column]) => [SIZE - 1 - row, column],
  ([row, column]) => [SIZE - 1 - row, SIZE - 1 - column],
  ([row, column]) => [column, row],
  ([row, column]) => [column, SIZE - 1 - row],
  ([row, column]) => [SIZE - 1 - column, row],
  ([row, column]) => [SIZE - 1 - column, SIZE - 1 - row],
];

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

    this.root = document.querySelector('#zip-stage');
    this.board = document.querySelector('#zip-board');
    this.svg = document.querySelector('#zip-path');
    this.progress = document.querySelector('#zip-progress');
    this.readout = document.querySelector('#zip-word');
    this.message = document.querySelector('#zip-message');
    this.instructions = document.querySelector('#zip-instructions');
    this.hintButton = document.querySelector('#zip-hint');
    this.hintText = document.querySelector('#zip-hint-text');
    this.resetButton = document.querySelector('#zip-reset');

    this.board.addEventListener('pointerdown', (event) => this.handlePointerDown(event));
    this.board.addEventListener('pointermove', (event) => this.handlePointerMove(event));
    this.board.addEventListener('pointerup', (event) => this.handlePointerEnd(event));
    this.board.addEventListener('pointercancel', (event) => this.handlePointerEnd(event));
    this.resetButton.addEventListener('click', () => this.reset());
    this.hintButton.addEventListener('click', () => this.showHint());
    this.board.addEventListener('keydown', (event) => this.handleKeyDown(event));

    this.resizeObserver = new ResizeObserver(() => this.drawLine());
    this.resizeObserver.observe(this.board);
  }

  get isPlaying() {
    return this.active && !this.solved;
  }

  start(stage) {
    this.stage = stage;
    this.answerWord = stage.word.toUpperCase();
    this.puzzle = createZipPuzzle(stage.word, stage.booth);
    this.active = true;
    this.solved = false;
    this.drawing = false;
    this.pointerId = null;
    this.path = [];
    this.cells = [];
    this.hintLevel = 0;
    this.message.textContent = 'Start at the green checkpoint.';
    this.message.classList.remove('is-error', 'is-success');
    this.hintText.textContent = '';
    this.hintText.hidden = true;
    this.hintButton.disabled = false;
    this.hintButton.textContent = 'Hint';
    this.instructions.textContent = `Start at the green letter. Fill every cell with one path. The ${this.answerWord.length} checkpoint letters must spell an English word.`;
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
    window.requestAnimationFrame(() => this.drawLine());
    return this.puzzle;
  }

  deactivate() {
    this.active = false;
    this.drawing = false;
    this.pointerId = null;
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
    this.message.textContent = 'Start at the green checkpoint.';
    this.message.classList.remove('is-error', 'is-success');
    this.update();
    this.board.focus({ preventScroll: true });
  }

  showHint() {
    if (!this.active || this.solved || !this.answerWord) {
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

    const cell = event.target.closest?.('.zip-cell');
    if (!cell || !this.board.contains(cell)) {
      return;
    }

    const index = Number(cell.dataset.index);

    if (this.path.length === 0) {
      if (index !== this.puzzle.startCell) {
        this.setMessage('Start at the green checkpoint.', true);
        return;
      }

      this.path = [index];
    } else if (this.path[this.path.length - 1] !== index) {
      this.setMessage('Continue from the end of the path, or reset it.', true);
      return;
    }

    event.preventDefault();
    this.drawing = true;
    this.pointerId = event.pointerId;

    try {
      this.board.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a convenience; drawing still works without it.
    }

    this.update();
  }

  handlePointerMove(event) {
    if (!this.drawing || this.solved || event.pointerId !== this.pointerId) {
      return;
    }

    event.preventDefault();
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const cell = target?.closest?.('.zip-cell');

    if (!cell || !this.board.contains(cell)) {
      return;
    }

    this.visitCell(Number(cell.dataset.index));
  }

  handlePointerEnd(event) {
    if (event.pointerId !== this.pointerId) {
      return;
    }

    this.drawing = false;
    this.pointerId = null;

    try {
      this.board.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already be released.
    }
  }

  handleKeyDown(event) {
    if (!this.active || this.solved) {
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

    this.visitCell(nextRow * SIZE + nextColumn);
  }

  visitCell(index) {
    if (!Number.isInteger(index) || this.solved) {
      return;
    }

    const lastIndex = this.path[this.path.length - 1];

    if (index === lastIndex) {
      return;
    }

    if (this.path.length > 1 && index === this.path[this.path.length - 2]) {
      this.path.pop();
      this.message.textContent = 'Keep tracing.';
      this.message.classList.remove('is-error', 'is-success');
      this.update();
      return;
    }

    if (this.path.includes(index)) {
      return;
    }

    const lastRow = Math.floor(lastIndex / SIZE);
    const lastColumn = lastIndex % SIZE;
    const row = Math.floor(index / SIZE);
    const column = index % SIZE;

    if (Math.abs(lastRow - row) + Math.abs(lastColumn - column) !== 1) {
      return;
    }

    this.path.push(index);
    this.update();

    if (this.path.length === CELL_COUNT) {
      this.evaluatePath();
    }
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
    const visited = new Set(this.path);
    const lastIndex = this.path[this.path.length - 1];
    const letters = this.path
      .map((index) => this.puzzle.checkpoints.get(index)?.letter)
      .filter(Boolean)
      .join('');

    this.cells.forEach((cell, index) => {
      cell.classList.toggle('is-visited', visited.has(index));
      cell.classList.toggle('is-current', index === lastIndex);
      cell.setAttribute('aria-selected', visited.has(index) ? 'true' : 'false');
    });

    this.progress.textContent = `${this.path.length} / ${CELL_COUNT} cells`;
    this.readout.textContent = letters || '—';
    this.drawLine();
  }

  setMessage(message, isError = false, isSuccess = false) {
    this.message.textContent = message;
    this.message.classList.toggle('is-error', isError);
    this.message.classList.toggle('is-success', isSuccess);
  }

  drawLine() {
    if (!this.puzzle || !this.path.length) {
      this.svg.replaceChildren();
      return;
    }

    const wrap = this.svg.parentElement;
    if (!wrap) {
      return;
    }

    const wrapRect = wrap.getBoundingClientRect();

    if (!wrapRect.width || !wrapRect.height) {
      return;
    }

    const points = this.path.map((index) => {
      const cell = this.cells[index];
      const rect = cell.getBoundingClientRect();
      return [
        rect.left - wrapRect.left + rect.width / 2,
        rect.top - wrapRect.top + rect.height / 2,
      ];
    });
    const width = wrapRect.width;
    const height = wrapRect.height;
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const first = points[0];
    const segments = [];

    for (let index = 1; index < points.length; index += 1) {
      segments.push(`L ${points[index][0].toFixed(2)} ${points[index][1].toFixed(2)}`);
    }

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'zip-line');
    path.setAttribute(
      'd',
      `M ${first[0].toFixed(2)} ${first[1].toFixed(2)} ${segments.join(' ')}`,
    );
    path.setAttribute(
      'stroke-width',
      String(
        Math.max(
          8,
          points.length > 1 ? this.cells[0].getBoundingClientRect().width * 0.48 : 8,
        ),
      ),
    );
    this.svg.replaceChildren(path);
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

  const hash = hashString(`${booth}:${word}`);
  const transform = TRANSFORMS[hash % TRANSFORMS.length];
  const pathCells = BASE_PATH.map(transform);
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
    solutionPath: pathCells.map(([row, column]) => row * SIZE + column),
  };
}

function buildCheckpointIndexes(length) {
  if (length <= 1) {
    return [0];
  }

  const last = CELL_COUNT - 1;
  return Array.from({ length }, (_, index) => Math.round((index * last) / (length - 1)));
}

function hashString(value) {
  let hash = 0;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }

  return hash;
}

import {
  SUDOKU_BOX_COLS,
  SUDOKU_BOX_ROWS,
  SUDOKU_SIZE,
  countSolutions,
  createSudokuPuzzle,
  isValidBoard,
  isValidSolution,
} from './sudoku-core.js';

const ARROW_KEYS = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

export class SudokuGame {
  constructor({ onFinish }) {
    this.onFinish = onFinish;
    this.active = false;
    this.solved = false;
    this.puzzle = null;
    this.values = [];
    this.solution = [];
    this.givens = [];
    this.cells = [];
    this.selection = null;
    this.wrong = new Set();
    this.mistakes = 0;
    this.finishing = false;
    this.runId = 0;

    this.root = document.querySelector('#sudoku-stage');
    this.board = document.querySelector('#sudoku-board');
    this.pad = document.querySelector('#sudoku-pad');
    this.message = document.querySelector('#sudoku-message');
    this.progress = document.querySelector('#sudoku-progress');
    this.mistakesLabel = document.querySelector('#sudoku-mistakes');

    if (!this.board) {
      return;
    }

    this.board.addEventListener('click', (event) => this.handleBoardClick(event));
    this.board.addEventListener('keydown', (event) => this.handleKeyDown(event));
    this.pad?.addEventListener('click', (event) => this.handlePadClick(event));
  }

  get isPlaying() {
    return this.active && !this.solved;
  }

  get isFinishing() {
    return this.active && this.solved && this.finishing;
  }

  start() {
    this.runId += 1;
    this.puzzle = createSudokuPuzzle();

    // Defensive guard: never let a non-unique or malformed grid reach the UI.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (
        countSolutions(this.puzzle.puzzle, 2) === 1 &&
        isValidSolution(this.puzzle.puzzle, this.puzzle.solution)
      ) {
        break;
      }

      this.puzzle = createSudokuPuzzle();
    }

    this.values = this.puzzle.puzzle.map((row) => row.slice());
    this.solution = this.puzzle.solution;
    this.givens = this.puzzle.puzzle;
    this.mistakes = 0;
    this.wrong = new Set();
    this.finishing = false;
    this.active = true;
    this.solved = false;
    this.selection = this.firstEmptyCell();
    this.message?.classList.remove('is-error', 'is-success');
    this.setMessage('Select a cell, then choose 1–9.');
    this.buildBoard();
    this.render();
  }

  deactivate() {
    this.active = false;
    this.solved = false;
    this.finishing = false;
    this.runId += 1;
  }

  focus() {
    this.board?.focus({ preventScroll: true });
  }

  buildBoard() {
    this.board.replaceChildren();
    this.cells = [];

    for (let row = 0; row < SUDOKU_SIZE; row += 1) {
      for (let column = 0; column < SUDOKU_SIZE; column += 1) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'sudoku-cell';
        cell.dataset.row = String(row);
        cell.dataset.column = String(column);
        cell.tabIndex = -1;
        cell.setAttribute('role', 'gridcell');
        this.board.append(cell);
        this.cells.push(cell);
      }
    }
  }

  handleBoardClick(event) {
    const cell = event.target.closest('.sudoku-cell');

    if (!cell || !this.active || this.solved) {
      return;
    }

    this.selection = {
      row: Number(cell.dataset.row),
      column: Number(cell.dataset.column),
    };
    this.render();
    this.board.focus({ preventScroll: true });
  }

  handlePadClick(event) {
    const button = event.target.closest('[data-sudoku-value]');

    if (!button) {
      return;
    }

    this.setValue(Number(button.dataset.sudokuValue));
    this.board.focus({ preventScroll: true });
  }

  handleKeyDown(event) {
    if (!this.active || this.solved || !this.selection) {
      return;
    }

    if (ARROW_KEYS[event.key]) {
      event.preventDefault();
      const [rowDelta, columnDelta] = ARROW_KEYS[event.key];
      this.selection = {
        row: Math.min(SUDOKU_SIZE - 1, Math.max(0, this.selection.row + rowDelta)),
        column: Math.min(
          SUDOKU_SIZE - 1,
          Math.max(0, this.selection.column + columnDelta),
        ),
      };
      this.render();
      return;
    }

    const numeric = Number(event.key);

    if (Number.isInteger(numeric) && numeric >= 1 && numeric <= SUDOKU_SIZE) {
      event.preventDefault();
      this.setValue(numeric);
      return;
    }

    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      this.setValue(0);
    }
  }

  setValue(value) {
    if (!this.active || this.solved || !this.selection) {
      return;
    }

    const { row, column } = this.selection;

    if (this.givens[row][column]) {
      this.setMessage('That number is given and cannot be changed.', 'error');
      this.render();
      return;
    }

    if (this.values[row][column] === value) {
      return;
    }

    if (value === 0) {
      if (this.values[row][column] === 0) {
        return;
      }

      this.values[row][column] = 0;
      this.updateWrongCells();
      this.setMessage('Cell cleared.');
      this.render();
      return;
    }

    this.values[row][column] = value;
    const conflicts = this.findConflicts(row, column, value);
    this.updateWrongCells();

    if (conflicts.row || conflicts.column || conflicts.box) {
      this.mistakes += 1;

      if (conflicts.row) {
        this.setMessage('That number is already in this row.', 'error');
      } else if (conflicts.column) {
        this.setMessage('That number is already in this column.', 'error');
      } else {
        this.setMessage('That number is already in this 3×3 box.', 'error');
      }
    } else {
      this.setMessage('Number placed.');
    }

    this.render();

    if (this.isComplete()) {
      this.complete();
    }
  }

  findConflicts(row, column, value) {
    let rowConflict = false;
    let columnConflict = false;
    let boxConflict = false;

    for (let index = 0; index < SUDOKU_SIZE; index += 1) {
      if (index !== column && this.values[row][index] === value) {
        rowConflict = true;
      }

      if (index !== row && this.values[index][column] === value) {
        columnConflict = true;
      }
    }

    const boxRow = Math.floor(row / SUDOKU_BOX_ROWS) * SUDOKU_BOX_ROWS;
    const boxColumn = Math.floor(column / SUDOKU_BOX_COLS) * SUDOKU_BOX_COLS;

    for (let rowIndex = boxRow; rowIndex < boxRow + SUDOKU_BOX_ROWS; rowIndex += 1) {
      for (
        let columnIndex = boxColumn;
        columnIndex < boxColumn + SUDOKU_BOX_COLS;
        columnIndex += 1
      ) {
        if (
          (rowIndex !== row || columnIndex !== column) &&
          this.values[rowIndex][columnIndex] === value
        ) {
          boxConflict = true;
        }
      }
    }

    return { row: rowConflict, column: columnConflict, box: boxConflict };
  }

  updateWrongCells() {
    this.wrong = new Set();

    for (let row = 0; row < SUDOKU_SIZE; row += 1) {
      for (let column = 0; column < SUDOKU_SIZE; column += 1) {
        const value = this.values[row][column];

        if (!value || this.givens[row][column]) {
          continue;
        }

        const conflicts = this.findConflicts(row, column, value);

        if (conflicts.row || conflicts.column || conflicts.box) {
          this.wrong.add(row * SUDOKU_SIZE + column);
        }
      }
    }
  }

  isComplete() {
    if (this.values.some((row) => row.some((value) => !value))) {
      return false;
    }

    return isValidBoard(this.values);
  }

  complete() {
    this.solved = true;
    this.finishing = true;
    this.runId += 1;
    const runId = this.runId;
    const mistakes = this.mistakes;
    this.setMessage(
      mistakes === 0 ? 'Grid complete — no mistakes.' : 'Grid complete!',
      'success',
    );
    this.board.focus({ preventScroll: true });

    window.setTimeout(() => {
      if (this.runId !== runId) {
        return;
      }

      this.finishing = false;
      this.onFinish?.({
        won: true,
        tries: Math.max(1, mistakes + 1),
        mistakes,
        answer: 'SUDOKU',
      });
    }, 750);
  }

  firstEmptyCell() {
    for (let row = 0; row < SUDOKU_SIZE; row += 1) {
      for (let column = 0; column < SUDOKU_SIZE; column += 1) {
        if (!this.values[row][column]) {
          return { row, column };
        }
      }
    }

    return { row: 0, column: 0 };
  }

  render() {
    if (!this.board) {
      return;
    }

    let filled = 0;
    const selected = this.selection;

    for (let row = 0; row < SUDOKU_SIZE; row += 1) {
      for (let column = 0; column < SUDOKU_SIZE; column += 1) {
        const index = row * SUDOKU_SIZE + column;
        const cell = this.cells[index];
        const value = this.values[row][column];
        const isGiven = Boolean(this.givens[row][column]);
        const isSelected = selected?.row === row && selected?.column === column;
        const isPeer =
          Boolean(selected) &&
          !isSelected &&
          (selected.row === row ||
            selected.column === column ||
            (Math.floor(selected.row / SUDOKU_BOX_ROWS) ===
              Math.floor(row / SUDOKU_BOX_ROWS) &&
              Math.floor(selected.column / SUDOKU_BOX_COLS) ===
                Math.floor(column / SUDOKU_BOX_COLS)));
        const isWrong = this.wrong.has(index);

        cell.textContent = value ? String(value) : '';
        cell.className = 'sudoku-cell';
        cell.classList.toggle('is-given', isGiven);
        cell.classList.toggle('is-selected', isSelected);
        cell.classList.toggle('is-peer', isPeer);
        cell.classList.toggle('is-wrong', isWrong);
        cell.setAttribute('aria-selected', String(isSelected));
        cell.setAttribute('aria-readonly', String(isGiven));

        const position = `Row ${row + 1}, column ${column + 1}`;
        const label = value
          ? `${position}, ${isGiven ? 'given ' : ''}${value}${isWrong ? ', wrong' : ''}`
          : `${position}, empty`;
        cell.setAttribute('aria-label', label);

        if (value) {
          filled += 1;
        }
      }
    }

    if (this.progress) {
      this.progress.textContent = `${filled} / ${SUDOKU_SIZE * SUDOKU_SIZE} filled`;
    }

    if (this.mistakesLabel) {
      this.mistakesLabel.textContent = `${this.mistakes} ${
        this.mistakes === 1 ? 'mistake' : 'mistakes'
      }`;
    }
  }

  setMessage(text, state = '') {
    if (!this.message) {
      return;
    }

    this.message.textContent = text;
    this.message.classList.toggle('is-error', state === 'error');
    this.message.classList.toggle('is-success', state === 'success');
  }
}

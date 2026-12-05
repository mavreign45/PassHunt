import {
  createCrosswordPuzzle,
  createFallbackCrosswordPuzzle,
  validateCrosswordPuzzle,
} from './crossword-core.js';

const WIN_DELAY_MS = 900;
const KEYBOARD_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

export class CrosswordGame {
  constructor({ onFinish }) {
    this.onFinish = onFinish;
    this.active = false;
    this.solved = false;
    this.finishing = false;
    this.puzzle = null;
    this.entries = [];
    this.cells = [];
    this.cellSlots = new Map();
    this.selection = null;
    this.direction = 'across';
    this.mistakes = 0;
    this.wrong = new Set();
    this.checked = false;
    this.locked = new Set();
    this.solvedSlots = new Set();
    this.runId = 0;
    this.finishTimer = null;
    this.clueButtons = new Map();

    this.root = document.querySelector('#crossword-stage');
    this.board = document.querySelector('#crossword-board');
    this.boardWrap = this.board?.closest('.crossword-board-wrap') ?? null;
    this.progress = document.querySelector('#crossword-progress');
    this.mistakesLabel = document.querySelector('#crossword-mistakes');
    this.activeClue = document.querySelector('#crossword-active-clue');
    this.activeNumber = document.querySelector('#crossword-active-number');
    this.activeMeta = document.querySelector('#crossword-active-meta');
    this.activeText = document.querySelector('#crossword-active-text');
    this.clueList = document.querySelector('#crossword-clues');
    this.keyboard = document.querySelector('#crossword-keyboard');
    this.message = document.querySelector('#crossword-message');

    if (!this.root || !this.board) {
      return;
    }

    this.buildKeyboard();
    this.board.addEventListener('click', (event) => this.handleBoardClick(event));
    this.clueList?.addEventListener('click', (event) => this.handleClueClick(event));
    this.keyboard?.addEventListener('click', (event) => this.handleKeyboardClick(event));
    this.activeClue?.addEventListener('click', () => this.toggleDirection());
    document.addEventListener('keydown', (event) => this.handlePhysicalKey(event));
  }

  get isPlaying() {
    return this.active && !this.solved;
  }

  get isFinishing() {
    return this.active && this.solved && this.finishing;
  }

  start(puzzle = null) {
    this.runId += 1;
    this.clearFinishTimer();
    this.active = true;
    this.solved = false;
    this.finishing = false;
    this.mistakes = 0;
    this.wrong = new Set();
    this.checked = false;
    this.locked = new Set();
    this.solvedSlots = new Set();
    this.selection = null;
    this.direction = 'across';
    this.cellSlots = new Map();
    this.clueButtons = new Map();
    this.puzzle =
      puzzle && validateCrosswordPuzzle(puzzle) ? puzzle : this.createSafePuzzle();
    this.entries = this.puzzle.grid.map((row) => row.map(() => ''));
    this.buildCellSlots();

    const firstSlot =
      this.puzzle.slots.find((slot) => slot.direction === 'across') ?? this.puzzle.slots[0];

    if (firstSlot) {
      this.direction = firstSlot.direction;
      this.selection = {
        row: firstSlot.cells[0].row,
        column: firstSlot.cells[0].column,
      };
    }

    this.root.classList.remove('is-won', 'is-shaking');
    this.buildBoard();
    this.buildClues();
    this.setMessage(
      'Tap a clue or a square, then type your answer. Correct words lock in green.',
    );
    this.render();
  }

  begin() {
    if (!this.active || this.solved) {
      return;
    }

    this.focus();
  }

  deactivate() {
    this.runId += 1;
    this.active = false;
    this.solved = false;
    this.finishing = false;
    this.puzzle = null;
    this.entries = [];
    this.cells = [];
    this.cellSlots = new Map();
    this.selection = null;
    this.wrong = new Set();
    this.mistakes = 0;
    this.checked = false;
    this.locked = new Set();
    this.solvedSlots = new Set();
    this.clearFinishTimer();
    this.root.classList.remove('is-won', 'is-shaking');
    this.board.replaceChildren();
    this.clueList?.replaceChildren();
    this.clueButtons = new Map();
  }

  focus() {
    if (!this.active) {
      return;
    }

    this.board.focus({ preventScroll: true });
  }

  createSafePuzzle() {
    try {
      let puzzle = createCrosswordPuzzle();

      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (validateCrosswordPuzzle(puzzle)) {
          return puzzle;
        }

        puzzle = createCrosswordPuzzle();
      }
    } catch {
      // Fall through to the known-good fallback below.
    }

    return createFallbackCrosswordPuzzle();
  }

  buildCellSlots() {
    for (const slot of this.puzzle.slots) {
      for (const cell of slot.cells) {
        const key = cellKey(cell.row, cell.column);
        const slots = this.cellSlots.get(key) ?? {};
        slots[slot.direction] = slot;
        this.cellSlots.set(key, slots);
      }
    }
  }

  buildBoard() {
    this.board.replaceChildren();
    this.cells = this.puzzle.grid.map(() => []);
    this.board.style.setProperty('--crossword-cols', String(this.puzzle.cols));
    this.board.style.setProperty('--crossword-rows', String(this.puzzle.rows));
    this.board.style.aspectRatio = `${this.puzzle.cols} / ${this.puzzle.rows}`;
    this.boardWrap?.style.setProperty(
      '--crossword-aspect',
      String(this.puzzle.cols / this.puzzle.rows),
    );
    this.board.setAttribute(
      'aria-label',
      `Crossword grid, ${this.puzzle.rows} rows by ${this.puzzle.cols} columns. Use arrow keys to move and letters to fill.`,
    );

    const fragment = document.createDocumentFragment();

    for (let row = 0; row < this.puzzle.rows; row += 1) {
      for (let column = 0; column < this.puzzle.cols; column += 1) {
        const letter = this.puzzle.grid[row][column];

        if (!letter) {
          const blocked = document.createElement('span');
          blocked.className = 'crossword-cell is-blocked';
          blocked.setAttribute('aria-hidden', 'true');
          fragment.append(blocked);
          this.cells[row][column] = null;
          continue;
        }

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'crossword-cell';
        cell.dataset.row = String(row);
        cell.dataset.column = String(column);
        cell.tabIndex = -1;
        cell.setAttribute('role', 'gridcell');

        if (this.puzzle.numbers[row][column]) {
          const number = document.createElement('span');
          number.className = 'crossword-cell__number';
          number.textContent = String(this.puzzle.numbers[row][column]);
          cell.append(number);
        }

        const value = document.createElement('span');
        value.className = 'crossword-cell__letter';
        cell.append(value);

        fragment.append(cell);
        this.cells[row][column] = cell;
      }
    }

    this.board.append(fragment);
  }

  buildClues() {
    if (!this.clueList) {
      return;
    }

    this.clueList.replaceChildren();
    this.clueButtons = new Map();

    for (const direction of ['across', 'down']) {
      const slots = this.puzzle.slots.filter((slot) => slot.direction === direction);

      if (!slots.length) {
        continue;
      }

      const group = document.createElement('section');
      group.className = 'crossword-clue-group';
      group.setAttribute('aria-label', direction === 'across' ? 'Across clues' : 'Down clues');

      const heading = document.createElement('h3');
      heading.className = 'crossword-clue-group__title';
      heading.textContent = direction === 'across' ? 'Across' : 'Down';
      group.append(heading);

      for (const slot of slots) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'crossword-clue';
        button.dataset.crosswordDirection = slot.direction;
        button.dataset.crosswordNumber = String(slot.number);

        const number = document.createElement('span');
        number.className = 'crossword-clue__number';
        number.textContent = String(slot.number);

        const text = document.createElement('span');
        text.className = 'crossword-clue__text';
        text.textContent = slot.clue;

        const length = document.createElement('span');
        length.className = 'crossword-clue__length';
        length.textContent = `(${slot.length})`;

        button.append(number, text, length);
        button.setAttribute(
          'aria-label',
          `${direction === 'across' ? 'Across' : 'Down'} ${slot.number}, ${
            slot.clue
          }, ${slot.length} letters`,
        );
        group.append(button);
        this.clueButtons.set(slotKey(slot.direction, slot.number), button);
      }

      this.clueList.append(group);
    }
  }

  handleBoardClick(event) {
    const cell = event.target.closest('.crossword-cell[data-row]');

    if (!cell || !this.board.contains(cell) || !this.isPlaying) {
      return;
    }

    this.selectCell(Number(cell.dataset.row), Number(cell.dataset.column));
  }

  handleClueClick(event) {
    const button = event.target.closest('[data-crossword-direction]');

    if (!button || !this.clueList?.contains(button) || !this.isPlaying) {
      return;
    }

    const slot = this.findSlot(button.dataset.crosswordDirection, Number(button.dataset.crosswordNumber));

    if (slot) {
      this.selectSlot(slot);
    }
  }

  handleKeyboardClick(event) {
    const button = event.target.closest('[data-crossword-key]');

    if (!button || !this.keyboard?.contains(button) || !this.isPlaying) {
      return;
    }

    const key = button.dataset.crosswordKey;

    if (key === 'BACKSPACE') {
      this.backspace();
    } else if (/^[A-Z]$/.test(key ?? '')) {
      this.enterLetter(key);
    }

    this.focus();
  }

  handlePhysicalKey(event) {
    if (
      !this.isPlaying ||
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

    if (target?.closest('input, textarea, select, [contenteditable="true"]')) {
      return;
    }

    if (event.key === 'Enter') {
      if (target?.closest('button, a')) {
        return;
      }

      event.preventDefault();
      this.toggleDirection();
      return;
    }

    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      this.backspace();
      return;
    }

    const arrows = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };

    if (arrows[event.key]) {
      event.preventDefault();
      const [rowDelta, columnDelta] = arrows[event.key];
      this.direction = rowDelta ? 'down' : 'across';
      this.moveSelection(rowDelta, columnDelta);
      return;
    }

    if (/^[a-zA-Z]$/.test(event.key)) {
      event.preventDefault();
      this.enterLetter(event.key.toUpperCase());
    }
  }

  selectCell(row, column, { toggle = true, direction = null } = {}) {
    if (!this.isPlaying) {
      return;
    }

    const slots = this.cellSlots.get(cellKey(row, column));

    if (!slots) {
      return;
    }

    const sameCell = this.selection?.row === row && this.selection?.column === column;

    if (direction && slots[direction]) {
      this.direction = direction;
    } else if (sameCell && toggle && slots.across && slots.down) {
      this.direction = this.direction === 'across' ? 'down' : 'across';
    } else if (!slots[this.direction]) {
      this.direction = slots.across ? 'across' : 'down';
    }

    this.selection = { row, column };
    this.render();
    this.focus();
  }

  selectSlot(slot) {
    if (!this.isPlaying || !slot) {
      return;
    }

    this.direction = slot.direction;
    const cell =
      slot.cells.find((candidate) => !this.entries[candidate.row][candidate.column]) ??
      slot.cells[0];
    this.selection = { row: cell.row, column: cell.column };
    this.render();
    this.focus();
  }

  activeSlot() {
    if (!this.selection) {
      return null;
    }

    const slots = this.cellSlots.get(cellKey(this.selection.row, this.selection.column));

    if (!slots) {
      return null;
    }

    if (slots[this.direction]) {
      return slots[this.direction];
    }

    this.direction = slots.across ? 'across' : 'down';
    return slots[this.direction] ?? null;
  }

  findSlot(direction, number) {
    return (
      this.puzzle?.slots.find(
        (slot) => slot.direction === direction && slot.number === number,
      ) ?? null
    );
  }

  toggleDirection() {
    if (!this.isPlaying || !this.selection) {
      return;
    }

    const slots = this.cellSlots.get(cellKey(this.selection.row, this.selection.column));

    if (!slots?.across || !slots?.down) {
      this.setMessage('This square only belongs to one answer.');
      return;
    }

    this.direction = this.direction === 'across' ? 'down' : 'across';
    this.render();
    this.focus();
  }

  moveSelection(rowDelta, columnDelta) {
    if (!this.selection) {
      return;
    }

    let row = this.selection.row;
    let column = this.selection.column;

    for (let step = 0; step < Math.max(this.puzzle.rows, this.puzzle.cols); step += 1) {
      row += rowDelta;
      column += columnDelta;

      if (
        row < 0 ||
        row >= this.puzzle.rows ||
        column < 0 ||
        column >= this.puzzle.cols
      ) {
        this.render();
        return;
      }

      if (this.puzzle.grid[row][column]) {
        this.selection = { row, column };
        this.render();
        return;
      }
    }

    this.render();
  }

  enterLetter(letter) {
    if (!this.isPlaying || !this.selection || !/^[A-Z]$/.test(letter)) {
      return;
    }

    const { row, column } = this.selection;
    const slot = this.activeSlot();

    if (!slot) {
      return;
    }

    if (this.locked.has(cellKey(row, column))) {
      if (!this.advanceInSlot(slot)) {
        this.focusNextUnsolvedSlot();
      }

      return;
    }

    if (this.entries[row][column] === letter) {
      this.advanceInSlot(slot);
      return;
    }

    const wasFull = this.isFull();
    this.entries[row][column] = letter;
    this.refreshWrongCells();
    this.setMessage('');
    const solved = this.checkSolvedSlots();
    this.render();

    if (solved.length) {
      const answers = solved.map((candidate) => `“${candidate.answer}”`).join(', ');
      this.setMessage(`${answers} correct — locked in green.`, 'success');
    }

    if (this.isFull()) {
      if (!wasFull) {
        this.checkCompletedGrid();
      } else if (this.checked && !this.wrong.size) {
        this.complete();
      }

      return;
    }

    if (solved.includes(slot)) {
      this.focusNextUnsolvedSlot();
    } else {
      this.advanceInSlot(slot);
    }
  }

  advanceInSlot(slot) {
    const index = slot.cells.findIndex(
      (cell) => cell.row === this.selection?.row && cell.column === this.selection?.column,
    );
    let moved = false;

    if (index >= 0) {
      for (let nextIndex = index + 1; nextIndex < slot.cells.length; nextIndex += 1) {
        const next = slot.cells[nextIndex];

        if (this.locked.has(cellKey(next.row, next.column))) {
          continue;
        }

        this.selection = { row: next.row, column: next.column };
        moved = true;
        break;
      }
    }

    this.render();
    return moved;
  }

  focusNextUnsolvedSlot() {
    const current = this.activeSlot();
    const slots = this.puzzle.slots;
    const startIndex = current ? slots.indexOf(current) : -1;

    for (let offset = 1; offset <= slots.length; offset += 1) {
      const candidate = slots[(startIndex + offset + slots.length) % slots.length];

      if (this.solvedSlots.has(slotKey(candidate.direction, candidate.number))) {
        continue;
      }

      this.direction = candidate.direction;
      const isUnlocked = (candidateCell) =>
        !this.locked.has(cellKey(candidateCell.row, candidateCell.column));
      const cell =
        candidate.cells.find(
          (candidateCell) =>
            isUnlocked(candidateCell) &&
            !this.entries[candidateCell.row][candidateCell.column],
        ) ??
        candidate.cells.find(isUnlocked) ??
        candidate.cells[0];
      this.selection = { row: cell.row, column: cell.column };
      this.render();
      return true;
    }

    return false;
  }

  backspace() {
    if (!this.isPlaying) {
      return;
    }

    const slot = this.activeSlot();

    if (!this.selection) {
      return;
    }

    const { row, column } = this.selection;

    if (this.entries[row][column]) {
      if (this.locked.has(cellKey(row, column))) {
        return;
      }

      this.entries[row][column] = '';
      this.refreshWrongCells();
      this.setMessage('');
      this.render();
      return;
    }

    if (!slot) {
      return;
    }

    const index = slot.cells.findIndex(
      (cell) => cell.row === row && cell.column === column,
    );

    for (let previousIndex = index - 1; previousIndex >= 0; previousIndex -= 1) {
      const previous = slot.cells[previousIndex];

      if (this.locked.has(cellKey(previous.row, previous.column))) {
        continue;
      }

      this.selection = { row: previous.row, column: previous.column };
      this.entries[previous.row][previous.column] = '';
      this.refreshWrongCells();
      this.setMessage('');
      this.render();
      return;
    }
  }

  isFull() {
    for (let row = 0; row < this.puzzle.rows; row += 1) {
      for (let column = 0; column < this.puzzle.cols; column += 1) {
        if (this.puzzle.grid[row][column] && !this.entries[row][column]) {
          return false;
        }
      }
    }

    return true;
  }

  refreshWrongCells() {
    if (!this.checked) {
      this.wrong = new Set();
      return;
    }

    const wrong = new Set();

    for (let row = 0; row < this.puzzle.rows; row += 1) {
      for (let column = 0; column < this.puzzle.cols; column += 1) {
        if (
          this.puzzle.grid[row][column] &&
          this.entries[row][column] &&
          this.entries[row][column] !== this.puzzle.grid[row][column]
        ) {
          wrong.add(cellKey(row, column));
        }
      }
    }

    this.wrong = wrong;
  }

  checkSolvedSlots() {
    const solved = [];

    for (const slot of this.puzzle.slots) {
      const key = slotKey(slot.direction, slot.number);

      if (this.solvedSlots.has(key)) {
        continue;
      }

      const complete = slot.cells.every(
        (cell) => this.entries[cell.row][cell.column],
      );

      if (!complete) {
        continue;
      }

      const correct = slot.cells.every(
        (cell, index) => this.entries[cell.row][cell.column] === slot.answer[index],
      );

      if (!correct) {
        continue;
      }

      this.solvedSlots.add(key);

      for (const cell of slot.cells) {
        this.locked.add(cellKey(cell.row, cell.column));
      }

      solved.push(slot);
    }

    return solved;
  }

  checkCompletedGrid() {
    this.checkSolvedSlots();
    this.checked = true;
    this.refreshWrongCells();
    const wrong = this.wrong;

    if (!wrong.size) {
      this.complete();
      return;
    }

    this.mistakes += 1;
    this.wrong = wrong;
    const count = wrong.size;
    this.setMessage(
      `Not quite — ${count} ${count === 1 ? 'letter is' : 'letters are'} off. Check the red squares.`,
      'error',
    );
    this.render();
    this.root.classList.remove('is-shaking');
    void this.root.offsetWidth;
    this.root.classList.add('is-shaking');
    this.focus();
  }

  complete() {
    if (!this.active || this.solved) {
      return;
    }

    this.solved = true;
    this.finishing = true;
    this.wrong = new Set();
    this.root.classList.add('is-won');
    this.setMessage(
      this.mistakes === 0 ? 'Crossword complete — no mistakes.' : 'Crossword complete!',
      'success',
    );
    this.render();
    this.board.blur();

    const runId = this.runId;
    const mistakes = this.mistakes;
    this.clearFinishTimer();
    this.finishTimer = window.setTimeout(() => {
      if (this.runId !== runId) {
        return;
      }

      this.finishing = false;
      this.onFinish?.({
        won: true,
        tries: Math.max(1, mistakes + 1),
        mistakes,
        answer: 'CROSSWORD',
      });
    }, WIN_DELAY_MS);
  }

  render() {
    if (!this.puzzle || !this.cells.length) {
      return;
    }

    const slot = this.activeSlot();
    const activeCells = new Set(
      slot ? slot.cells.map((cell) => cellKey(cell.row, cell.column)) : [],
    );
    const selectedKey = this.selection
      ? cellKey(this.selection.row, this.selection.column)
      : '';
    let filled = 0;
    let total = 0;

    for (let row = 0; row < this.puzzle.rows; row += 1) {
      for (let column = 0; column < this.puzzle.cols; column += 1) {
        const answer = this.puzzle.grid[row][column];

        if (!answer) {
          continue;
        }

        total += 1;
        const cell = this.cells[row][column];
        const value = this.entries[row][column] ?? '';
        const key = cellKey(row, column);
        const isSelected = key === selectedKey;
        const isActive = activeCells.has(key);
        const isWrong = this.wrong.has(key);
        const isLocked = this.locked.has(key);

        if (value) {
          filled += 1;
        }

        if (cell) {
          const letter = cell.querySelector('.crossword-cell__letter');
          if (letter) {
            letter.textContent = value;
          }

          cell.classList.toggle('is-selected', isSelected);
          cell.classList.toggle('is-active', isActive);
          cell.classList.toggle('is-wrong', isWrong);
          cell.classList.toggle('is-locked', isLocked);
          cell.classList.toggle('is-filled', Boolean(value));
          cell.setAttribute('aria-selected', String(isSelected));
          cell.setAttribute(
            'aria-label',
            `Row ${row + 1}, column ${column + 1}, ${
              value ? `letter ${value}` : 'empty'
            }${isLocked ? ', correct and locked' : ''}${isWrong ? ', wrong' : ''}`,
          );
        }
      }
    }

    if (this.progress) {
      this.progress.textContent = `${filled} / ${total} squares`;
    }

    if (this.mistakesLabel) {
      this.mistakesLabel.textContent = `${this.mistakes} ${
        this.mistakes === 1 ? 'mistake' : 'mistakes'
      }`;
    }

    if (this.activeNumber) {
      this.activeNumber.textContent = slot
        ? `${slot.number}${slot.direction === 'across' ? 'A' : 'D'}`
        : '—';
    }

    if (this.activeMeta) {
      this.activeMeta.textContent = slot
        ? `${slot.category} · ${slot.length} LETTERS`
        : 'CROSSWORD';
    }

    if (this.activeText) {
      this.activeText.textContent = slot?.clue ?? 'Tap a clue or a square to begin.';
    }

    if (this.activeClue) {
      this.activeClue.setAttribute(
        'aria-label',
        slot
          ? `${slot.direction === 'across' ? 'Across' : 'Down'} ${slot.number}: ${
              slot.clue
            }. Activate to switch direction.`
          : 'Current clue. Activate to switch direction.',
      );
    }

    for (const [key, button] of this.clueButtons) {
      const isActive = slot
        ? key === slotKey(slot.direction, slot.number)
        : false;
      const isSolved = this.solvedSlots.has(key);
      button.classList.toggle('is-active', isActive);
      button.classList.toggle('is-solved', isSolved);
      button.setAttribute('aria-current', isActive ? 'true' : 'false');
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

  clearFinishTimer() {
    if (this.finishTimer) {
      window.clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
  }

  buildKeyboard() {
    if (!this.keyboard) {
      return;
    }

    this.keyboard.replaceChildren();

    for (const [rowIndex, row] of KEYBOARD_ROWS.entries()) {
      const rowElement = document.createElement('div');
      rowElement.className = 'crossword-keyboard__row';

      for (const letter of row) {
        const key = document.createElement('button');
        key.type = 'button';
        key.className = 'crossword-key';
        key.dataset.crosswordKey = letter;
        key.textContent = letter;
        key.setAttribute('aria-label', letter);
        rowElement.append(key);
      }

      if (rowIndex === KEYBOARD_ROWS.length - 1) {
        const backspace = document.createElement('button');
        backspace.type = 'button';
        backspace.className = 'crossword-key crossword-key--backspace';
        backspace.dataset.crosswordKey = 'BACKSPACE';
        backspace.textContent = '⌫';
        backspace.setAttribute('aria-label', 'Delete letter');
        rowElement.append(backspace);
      }

      this.keyboard.append(rowElement);
    }
  }
}

function cellKey(row, column) {
  return `${row}:${column}`;
}

function slotKey(direction, number) {
  return `${direction}:${number}`;
}

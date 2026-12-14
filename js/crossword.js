import {
  createCrosswordPuzzle,
  createFallbackCrosswordPuzzle,
  validateCrosswordPuzzle,
} from './crossword-core.js';

const CELEBRATE_STEP_MS = 30;
const PARTY_WRONG_REVEAL_MS = 1400;
const KEYBOARD_ROWS = [
  [...'QWERTYUIOP'],
  [...'ASDFGHJKL'],
  ['ENTER', ...'ZXCVBNM', 'BACKSPACE'],
];
const BACKSPACE_ICON = `
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M21 5H9.5a1 1 0 0 0-.7.3L3 12l5.8 6.7a1 1 0 0 0 .7.3H21a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1Z" />
    <path d="m12 9 6 6m0-6-6 6" />
  </svg>
`;

export class CrosswordGame {
  constructor({ onFinish }) {
    this.onFinish = onFinish;
    this.active = false;
    this.solved = false;
    this.puzzle = null;
    this.entries = [];
    this.cells = [];
    this.cellSlots = new Map();
    this.selection = null;
    this.direction = 'across';
    this.mistakes = 0;
    this.totalMistakes = 0;
    this.wrong = new Set();
    this.checked = false;
    this.locked = new Set();
    this.solvedSlots = new Set();
    this.clueButtons = new Map();
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;
    this.presentTimer = null;
    this.deferredPartyState = null;
    this.deferredPartyCanPlay = false;
    this.shownRevealKey = null;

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

  start(puzzle = null) {
    this.clearPresentTimer();
    this.deferredPartyState = null;
    this.shownRevealKey = null;
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;
    this.active = true;
    this.solved = false;
    this.mistakes = 0;
    this.totalMistakes = 0;
    this.wrong = new Set();
    this.checked = false;
    this.locked = new Set();
    this.solvedSlots = new Set();
    this.selection = null;
    this.direction = 'across';
    this.cellSlots = new Map();
    this.clueButtons = new Map();
    this.puzzle =
      puzzle && (puzzle.public || validateCrosswordPuzzle(puzzle))
        ? puzzle
        : this.createSafePuzzle();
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

  startParty(state, { canPlay = false, onMove = null } = {}) {
    const puzzle =
      state?.puzzle && (state.puzzle.public || validateCrosswordPuzzle(state.puzzle))
        ? state.puzzle
        : null;

    this.start(puzzle);
    this.partyMode = true;
    this.partyOnMove = onMove;
    this.partyCanPlay = Boolean(canPlay);
    this.applyPartyState(
      state || {
        puzzle: this.puzzle,
        entries: this.puzzle.grid.map((row) => row.map(() => '')),
        mistakes: 0,
        checked: false,
        wrong: [],
        locked: [],
        solvedSlots: [],
        status: 'playing',
      },
      { canPlay },
    );
  }

  capturePartyState() {
    if (!this.partyMode || !this.puzzle) {
      return null;
    }

    return {
      puzzle: this.puzzle,
      entries: this.entries.map((row) => [...row]),
      mistakes: this.mistakes,
      totalMistakes: this.totalMistakes,
      checked: this.checked,
      wrong: [...this.wrong],
      locked: [...this.locked],
      solvedSlots: [...this.solvedSlots],
      status: this.solved ? 'won' : 'playing',
    };
  }

  applyPartyState(state, { canPlay = false } = {}) {
    if (
      !this.partyMode ||
      !state ||
      !state.puzzle ||
      (!state.puzzle.public && !validateCrosswordPuzzle(state.puzzle))
    ) {
      return;
    }

    if (
      !this.puzzle ||
      JSON.stringify(this.puzzle.grid) !== JSON.stringify(state.puzzle?.grid) ||
      JSON.stringify(this.puzzle.slots) !== JSON.stringify(state.puzzle?.slots)
    ) {
      const onMove = this.partyOnMove;
      this.startParty(state, { canPlay, onMove });
      return;
    }

    if (
      !Array.isArray(state.entries) ||
      state.entries.length !== this.puzzle.rows ||
      state.entries.some((row) => !Array.isArray(row))
    ) {
      return;
    }

    const reveal = state.reveal && typeof state.reveal === 'object' ? state.reveal : null;
    const revealKey = reveal ? JSON.stringify(reveal) : null;

    if (reveal && revealKey !== this.shownRevealKey) {
      this.clearPresentTimer();
      this.shownRevealKey = revealKey;
      this.deferredPartyState = state;
      this.deferredPartyCanPlay = canPlay;
      this.showPartyReveal(reveal);
      this.presentTimer = window.setTimeout(() => {
        this.presentTimer = null;
        const nextState = this.deferredPartyState;
        const nextCanPlay = this.deferredPartyCanPlay;
        this.deferredPartyState = null;

        if (!this.active || !this.partyMode || !nextState) {
          return;
        }

        this.presentPartyState(nextState, { canPlay: nextCanPlay });
      }, PARTY_WRONG_REVEAL_MS);
      return;
    }

    this.clearPresentTimer();
    this.deferredPartyState = null;
    this.presentPartyState(state, { canPlay });
  }

  presentPartyState(state, { canPlay = false } = {}) {
    this.entries = state.entries.map((row) => [...row]);
    this.mistakes = Number.isInteger(state.mistakes) ? state.mistakes : 0;
    this.totalMistakes = Number.isInteger(state.totalMistakes)
      ? state.totalMistakes
      : this.mistakes;
    this.checked = Boolean(state.checked);
    this.wrong = new Set(Array.isArray(state.wrong) ? state.wrong : []);
    this.locked = new Set(Array.isArray(state.locked) ? state.locked : []);
    this.solvedSlots = new Set(
      Array.isArray(state.solvedSlots) ? state.solvedSlots : [],
    );
    this.solved = state.status === 'won';
    this.partyCanPlay = Boolean(canPlay) && !this.solved;
    this.root.classList.toggle('is-won', this.solved);

    if (!this.solved && this.partyCanPlay && !this.selection) {
      this.selectDefaultPartyCell();
    }

    this.render();

    if (this.solved) {
      this.setMessage('Crossword complete.', 'success');
    } else if (this.partyCanPlay) {
      if (this.checked && this.wrong.size) {
        this.setMessage(
          'Still not right — keep fixing this word, or press enter to check it.',
          'error',
        );
      } else {
        this.setMessage('Your turn: tap a square and enter one letter.');
      }

      this.focus();
    } else {
      this.setMessage('Waiting for the next player.');
    }
  }

  showPartyReveal(reveal) {
    if (
      Array.isArray(reveal.entries) &&
      reveal.entries.length === this.puzzle.rows
    ) {
      this.entries = reveal.entries.map((row) =>
        row.map((cell) => {
          const value = String(cell ?? '').toUpperCase().slice(0, 1);
          return /^[A-Z]$/.test(value) ? value : '';
        }),
      );
    }

    this.checked = true;
    this.wrong = new Set(Array.isArray(reveal.wrong) ? reveal.wrong : []);
    this.partyCanPlay = false;

    if (Number.isInteger(reveal.id)) {
      this.mistakes = reveal.id;
    }

    this.root.classList.remove('is-won');
    this.render();
    this.root.classList.remove('is-shaking');
    void this.root.offsetWidth;
    this.root.classList.add('is-shaking');
    this.setMessage(
      reveal.message ||
        'Not quite — the wrong letters were cleared. Turn passes to the next player.',
      'error',
    );
  }

  clearPresentTimer() {
    if (this.presentTimer) {
      window.clearTimeout(this.presentTimer);
      this.presentTimer = null;
    }
  }

  setPartyTurn(canPlay) {
    if (!this.partyMode) {
      return;
    }

    this.partyCanPlay = Boolean(canPlay) && !this.solved;

    if (this.partyCanPlay && !this.selection) {
      this.selectDefaultPartyCell();
    }

    this.render();

    if (this.partyCanPlay) {
      this.setMessage('Your turn: fill in a whole word. Your turn ends when it is complete.');
      this.focus();
    } else if (!this.solved) {
      this.setMessage('Waiting for the next player. Tap a clue to read it.');
    }
  }

  selectDefaultPartyCell() {
    if (!this.puzzle) {
      return;
    }

    for (const slot of this.puzzle.slots) {
      if (this.solvedSlots.has(slotKey(slot.direction, slot.number))) {
        continue;
      }

      const cell = slot.cells.find(
        (candidate) => !this.locked.has(cellKey(candidate.row, candidate.column)),
      );

      if (cell) {
        this.direction = slot.direction;
        this.selection = { row: cell.row, column: cell.column };
        return;
      }
    }
  }

  deactivate() {
    this.clearPresentTimer();
    this.deferredPartyState = null;
    this.shownRevealKey = null;
    this.active = false;
    this.solved = false;
    this.partyMode = false;
    this.partyCanPlay = false;
    this.partyOnMove = null;
    this.partyState = null;
    this.puzzle = null;
    this.entries = [];
    this.cells = [];
    this.cellSlots = new Map();
    this.selection = null;
    this.wrong = new Set();
    this.mistakes = 0;
    this.totalMistakes = 0;
    this.checked = false;
    this.locked = new Set();
    this.solvedSlots = new Set();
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

    if (
      !cell ||
      !this.board.contains(cell) ||
      !this.isPlaying
    ) {
      return;
    }

    this.selectCell(Number(cell.dataset.row), Number(cell.dataset.column));
  }

  handleClueClick(event) {
    const button = event.target.closest('[data-crossword-direction]');

    if (
      !button ||
      !this.clueList?.contains(button) ||
      !this.isPlaying
    ) {
      return;
    }

    const slot = this.findSlot(button.dataset.crosswordDirection, Number(button.dataset.crosswordNumber));

    if (slot) {
      this.selectSlot(slot);
    }
  }

  handleKeyboardClick(event) {
    const button = event.target.closest('[data-crossword-key]');

    if (
      !button ||
      !this.keyboard?.contains(button) ||
      !this.isPlaying ||
      (this.partyMode && !this.partyCanPlay)
    ) {
      return;
    }

    const key = button.dataset.crosswordKey;

    if (key === 'BACKSPACE') {
      this.backspace();
    } else if (key === 'ENTER') {
      this.handleEnterKey();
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
      this.handleEnterKey();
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

  handleEnterKey() {
    if (this.partyMode && this.partyCanPlay) {
      const slot = this.activeSlot();
      const complete =
        slot && slot.cells.every((cell) => this.entries[cell.row][cell.column]);
      const solved =
        slot && this.solvedSlots.has(slotKey(slot.direction, slot.number));

      if (slot && complete && !solved) {
        this.submitPartyEntries({ force: true });
        return;
      }
    }

    this.toggleDirection();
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
    if (
      !this.isPlaying ||
      !this.selection ||
      !/^[A-Z]$/.test(letter) ||
      (this.partyMode && !this.partyCanPlay)
    ) {
      return;
    }

    const { row, column } = this.selection;
    const slot = this.activeSlot();

    if (!slot) {
      return;
    }

    if (this.partyMode) {
      this.enterPartyLetter(letter, row, column);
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
    this.updateWrongAfterEdit(row, column);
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

  enterPartyLetter(letter, row, column) {
    if (this.locked.has(cellKey(row, column))) {
      this.setMessage('That square is locked by a correct answer.');
      return;
    }

    const active = this.activeSlot();
    this.entries[row][column] = letter;
    this.wrong.delete(cellKey(row, column));

    if (!active) {
      this.render();
      return;
    }

    const activeComplete = active.cells.every(
      (cell) => this.entries[cell.row][cell.column],
    );

    if (!activeComplete) {
      const open = active.cells.filter(
        (cell) => !this.entries[cell.row][cell.column],
      ).length;
      this.setMessage(
        `${open} ${open === 1 ? 'square' : 'squares'} left in this word. Your turn ends when it is complete.`,
      );
      this.advanceInSlot(active);
      return;
    }

    // The server judges the word and decides the turn.
    this.submitPartyEntries();
  }

  submitPartyEntries({ force = false } = {}) {
    if (!this.partyMode || !this.isPlaying) {
      return;
    }

    this.partyCanPlay = false;
    this.partyOnMove?.({
      move: {
        type: 'entries',
        entries: this.entries.map((row) => [...row]),
        force,
      },
      status: 'playing',
    });
  }

  checkPartyWord(slot, { correction = false } = {}) {
    if (!slot || !this.isPlaying || !this.partyCanPlay) {
      return;
    }

    const key = slotKey(slot.direction, slot.number);

    if (this.solvedSlots.has(key)) {
      this.setMessage('That word is already locked in.');
      return;
    }

    const solved = this.checkSolvedSlots();
    const correct = this.solvedSlots.has(key);
    this.checked = true;
    this.refreshWrongCells();

    if (this.isFull() && !this.wrong.size) {
      this.solved = true;
      this.partyCanPlay = false;
      this.celebrate();
      this.setMessage('Crossword complete!', 'success');
      this.render();
      this.board.blur();
      this.sendPartyWin();
      return;
    }

    if (correct) {
      this.partyCanPlay = false;
      const answers = solved.map((candidate) => `“${candidate.answer}”`).join(', ');
      this.setMessage(`${answers} correct — locked in green. Turn passes.`, 'success');
      this.finishPartyMove();
      return;
    }

    if (correction) {
      this.setMessage('Still not right — keep fixing this word, or press enter to check it.');
      this.render();
      return;
    }

    this.partyCanPlay = false;
    this.mistakes += 1;
    this.root.classList.remove('is-shaking');
    void this.root.offsetWidth;
    this.root.classList.add('is-shaking');
    this.setMessage(
      'Not quite — the wrong letters were cleared. Turn passes to the next player.',
      'error',
    );
    this.finishPartyMove();
  }

  clearTurnMistakes() {
    for (const key of this.wrong) {
      if (this.locked.has(key)) {
        continue;
      }

      const [row, column] = key.split(':').map(Number);
      this.entries[row][column] = '';
    }

    this.wrong = new Set();
    this.checked = false;
    this.totalMistakes += this.mistakes;
    this.mistakes = 0;
  }

  partyTries() {
    return Math.max(1, this.totalMistakes + this.mistakes + 1);
  }

  finishPartyMove() {
    this.clearTurnMistakes();
    this.render();
    const state = this.capturePartyState();
    this.partyState = state;
    this.partyOnMove?.({
      state,
      status: 'playing',
      tries: this.partyTries(),
    });
  }

  sendPartyWin() {
    const state = this.capturePartyState();
    this.partyState = state;
    this.partyOnMove?.({
      state,
      status: 'won',
      tries: this.partyTries(),
    });
  }

  celebrate() {
    this.root.classList.add('is-won');

    for (const cell of this.board.querySelectorAll('.crossword-cell[data-row]')) {
      const delay =
        (Number(cell.dataset.row) + Number(cell.dataset.column)) * CELEBRATE_STEP_MS;
      cell.style.setProperty('--celebrate-delay', `${delay}ms`);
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
    if (!this.isPlaying || (this.partyMode && !this.partyCanPlay)) {
      return;
    }

    const slot = this.activeSlot();

    if (!this.selection) {
      return;
    }

    const { row, column } = this.selection;

    if (this.entries[row][column]) {
      if (this.locked.has(cellKey(row, column))) {
        this.setMessage('That square is locked by a correct answer.');
        return;
      }

      this.entries[row][column] = '';
      this.updateWrongAfterEdit(row, column);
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
      this.updateWrongAfterEdit(previous.row, previous.column);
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

  // Solo play marks wrong letters only when the grid is full. Between checks, a
  // red square clears as soon as it is corrected or erased.
  updateWrongAfterEdit(row, column) {
    if (this.partyMode) {
      this.wrong.delete(cellKey(row, column));
      return;
    }

    if (this.isFull()) {
      this.refreshWrongCells();
      return;
    }

    const key = cellKey(row, column);
    const value = this.entries[row][column];

    if (this.wrong.has(key) && (!value || value === this.puzzle.grid[row][column])) {
      this.wrong.delete(key);
    }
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
    this.wrong = new Set();
    this.celebrate();
    this.setMessage(
      this.mistakes === 0 ? 'Crossword complete — no mistakes.' : 'Crossword complete!',
      'success',
    );
    this.render();
    this.board.blur();
    this.onFinish?.({
      won: true,
      tries: Math.max(1, this.mistakes + 1),
      mistakes: this.mistakes,
      answer: 'CROSSWORD',
    });
  }

  render() {
    if (!this.puzzle || !this.cells.length) {
      return;
    }

    this.root.classList.toggle('is-waiting', this.partyMode && !this.partyCanPlay);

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

  buildKeyboard() {
    if (!this.keyboard) {
      return;
    }

    this.keyboard.replaceChildren();

    for (const row of KEYBOARD_ROWS) {
      const rowElement = document.createElement('div');
      rowElement.className = 'crossword-keyboard__row';

      for (const keyName of row) {
        const key = document.createElement('button');
        key.type = 'button';
        key.className = 'crossword-key';
        key.dataset.crosswordKey = keyName;

        if (keyName === 'ENTER' || keyName === 'BACKSPACE') {
          key.classList.add('crossword-key--wide');
        }

        if (keyName === 'BACKSPACE') {
          key.innerHTML = BACKSPACE_ICON;
          key.setAttribute('aria-label', 'Delete letter');
        } else if (keyName === 'ENTER') {
          key.textContent = 'enter';
          key.setAttribute(
            'aria-label',
            'Switch direction, or check a completed word',
          );
        } else {
          key.textContent = keyName;
          key.setAttribute('aria-label', keyName);
        }

        rowElement.append(key);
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

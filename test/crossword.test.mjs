import { test } from 'node:test';
import assert from 'node:assert/strict';

class FakeClassList {
  constructor() {
    this.names = new Set();
  }

  add(...names) {
    names.forEach((name) => this.names.add(name));
  }

  remove(...names) {
    names.forEach((name) => this.names.delete(name));
  }

  toggle(name, force) {
    const on = force ?? !this.names.has(name);
    if (on) {
      this.names.add(name);
    } else {
      this.names.delete(name);
    }
    return on;
  }

  contains(name) {
    return this.names.has(name);
  }
}

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.children = [];
    this.dataset = {};
    this.style = {
      setProperty(key, value) {
        this[key] = value;
      },
    };
    this.classList = new FakeClassList();
    this.attributes = {};
    this.textContent = '';
    this.offsetWidth = 0;
  }

  addEventListener() {}
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
  removeAttribute(key) {
    delete this.attributes[key];
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren() {
    this.children = [];
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  closest() {
    return null;
  }
  contains() {
    return false;
  }
  focus() {}
  blur() {}
}

const knownElements = new Map();

globalThis.document = {
  querySelector(selector) {
    if (selector !== '#crossword-stage' && selector !== '#crossword-board') {
      return null;
    }

    if (!knownElements.has(selector)) {
      knownElements.set(selector, new FakeElement());
    }

    return knownElements.get(selector);
  },
  createElement: (tag) => new FakeElement(tag),
  createDocumentFragment: () => new FakeElement('fragment'),
  addEventListener() {},
};

globalThis.window = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

const { CrosswordGame } = await import('../js/crossword.js');
const { createFallbackCrosswordPuzzle } = await import('../js/crossword-core.js');

function slotByAnswer(puzzle, answer) {
  const slot = puzzle.slots.find((candidate) => candidate.answer === answer);
  assert.ok(slot, `fixture should contain ${answer}`);
  return slot;
}

function typeLetters(game, slot, letters = slot.answer) {
  game.direction = slot.direction;

  for (let index = 0; index < slot.cells.length; index += 1) {
    const cell = slot.cells[index];
    game.selection = { row: cell.row, column: cell.column };
    game.enterLetter(letters[index]);
  }
}

function startParty(onMove) {
  const game = new CrosswordGame({ onFinish: () => {} });
  const puzzle = createFallbackCrosswordPuzzle();
  game.startParty({ puzzle }, { canPlay: true, onMove });
  return { game, puzzle };
}

function startSolo(onFinish) {
  const game = new CrosswordGame({ onFinish });
  const puzzle = createFallbackCrosswordPuzzle();
  game.start(puzzle);
  return { game, puzzle };
}

test('party: letters within an unfinished word neither send a move nor end the turn', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const slot = slotByAnswer(puzzle, 'MARS');

  typeLetters(game, slot, 'MAR');

  assert.equal(moves.length, 0);
  assert.equal(game.partyCanPlay, true);
  assert.equal(game.selection.column, slot.cells[3].column, 'selection advances to the open square');
});

test('party: a completed word sends one entries move and waits for the server', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const slot = slotByAnswer(puzzle, 'MARS');

  typeLetters(game, slot);

  assert.equal(moves.length, 1);
  assert.equal(moves[0].move.type, 'entries');
  assert.equal(
    moves[0].move.entries[slot.cells[0].row][slot.cells[0].column],
    slot.answer[0],
  );
  assert.equal(game.partyCanPlay, false);
  assert.equal(game.solvedSlots.size, 0, 'the server decides the lock');
});

test('party: a wrong word is sent for the server to judge', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const slot = slotByAnswer(puzzle, 'MARS');

  typeLetters(game, slot, 'MARZ');

  assert.equal(moves.length, 1);
  assert.equal(moves[0].move.type, 'entries');
  assert.equal(game.mistakes, 0, 'mistakes are counted on the server');
  assert.equal(game.partyCanPlay, false);
});

test('party: a wrong-word reveal shows the red letters before the cleared board', async () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const slot = slotByAnswer(puzzle, 'MARS');
  const wrongEntries = puzzle.grid.map((row) => row.map(() => ''));
  const wrongKeys = [];

  slot.cells.forEach((cell, index) => {
    wrongEntries[cell.row][cell.column] = 'MARZ'[index];
    if ('MARZ'[index] !== slot.answer[index]) {
      wrongKeys.push(`${cell.row}:${cell.column}`);
    }
  });

  game.applyPartyState(
    {
      puzzle,
      entries: puzzle.grid.map((row) => row.map(() => '')),
      mistakes: 1,
      totalMistakes: 0,
      checked: false,
      wrong: [],
      locked: [],
      solvedSlots: [],
      status: 'playing',
      reveal: {
        id: 1,
        entries: wrongEntries,
        wrong: wrongKeys,
        message: 'Not quite — the wrong letters were cleared. Turn passes to the next player.',
      },
    },
    { canPlay: false },
  );

  assert.equal(game.partyCanPlay, false);
  assert.equal(game.wrong.size, wrongKeys.length);
  assert.equal(
    game.entries[slot.cells[0].row][slot.cells[0].column],
    'M',
    'the rejected letters are visible during the reveal',
  );

  await new Promise((resolve) => setTimeout(resolve, 1500));

  assert.equal(game.entries.flat().filter(Boolean).length, 0);
  assert.equal(game.wrong.size, 0);
  assert.equal(game.partyCanPlay, false);
  game.deactivate();
});

test('party: input is ignored when it is not this player\'s turn', () => {
  const moves = [];
  const game = new CrosswordGame({ onFinish: () => {} });
  const puzzle = createFallbackCrosswordPuzzle();
  game.startParty({ puzzle }, { canPlay: false, onMove: (move) => moves.push(move) });

  typeLetters(game, slotByAnswer(puzzle, 'MARS'));

  assert.equal(moves.length, 0);
  assert.equal(game.entries.flat().filter(Boolean).length, 0);
});

test('party: a locked square cannot be overwritten on a later turn', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const slot = slotByAnswer(puzzle, 'MARS');
  const entries = puzzle.grid.map((row) => row.map(() => ''));

  for (const cell of slot.cells) {
    entries[cell.row][cell.column] = puzzle.grid[cell.row][cell.column];
  }

  game.applyPartyState(
    {
      puzzle,
      entries,
      mistakes: 0,
      checked: true,
      wrong: [],
      locked: slot.cells.map((cell) => `${cell.row}:${cell.column}`),
      solvedSlots: [`${slot.direction}:${slot.number}`],
      status: 'playing',
    },
    { canPlay: true },
  );

  const first = slot.cells[0];
  game.selection = { row: first.row, column: first.column };
  game.enterLetter('Q');

  assert.equal(game.entries[first.row][first.column], 'M');
  assert.equal(moves.length, 0);
});

test('party: applying a server state restores the board and keeps turn gating', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const slot = slotByAnswer(puzzle, 'MARS');
  typeLetters(game, slot);

  const entries = puzzle.grid.map((row) => row.map(() => ''));
  game.applyPartyState(
    { puzzle, entries, mistakes: 2, checked: false, wrong: [], locked: [], solvedSlots: [], status: 'playing' },
    { canPlay: false },
  );

  assert.equal(game.mistakes, 2);
  assert.equal(game.partyCanPlay, false);
  assert.equal(game.solvedSlots.size, 0);
  assert.equal(game.entries.flat().filter(Boolean).length, 0);
});

test('party: a server won state ends the game', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const entries = puzzle.grid.map((row) => row.map((answer) => answer || ''));
  const locked = [];

  for (const slot of puzzle.slots) {
    for (const cell of slot.cells) {
      locked.push(`${cell.row}:${cell.column}`);
    }
  }

  game.applyPartyState(
    {
      puzzle,
      entries,
      mistakes: 0,
      checked: true,
      wrong: [],
      locked,
      solvedSlots: puzzle.slots.map((slot) => `${slot.direction}:${slot.number}`),
      status: 'won',
    },
    { canPlay: false },
  );

  assert.equal(game.solved, true);
  assert.equal(game.root.classList.contains('is-won'), true);
  assert.equal(game.partyCanPlay, false);
});

test('party: a public puzzle without answers still renders', () => {
  const moves = [];
  const puzzle = createFallbackCrosswordPuzzle();
  const publicPuzzle = {
    public: true,
    rows: puzzle.rows,
    cols: puzzle.cols,
    grid: puzzle.grid.map((row) => row.map(Boolean)),
    numbers: puzzle.numbers,
    slots: puzzle.slots.map(({ answer, ...slot }) => slot),
  };
  const game = new CrosswordGame({ onFinish: () => {} });

  game.startParty(
    {
      puzzle: publicPuzzle,
      entries: publicPuzzle.grid.map((row) => row.map(() => '')),
      mistakes: 0,
      checked: false,
      wrong: [],
      locked: [],
      solvedSlots: [],
      status: 'playing',
    },
    { canPlay: true, onMove: (move) => moves.push(move) },
  );

  assert.equal(game.puzzle.public, true);
  assert.ok(game.cells.flat().filter(Boolean).length > 0);
  assert.equal(game.puzzle.slots[0].answer, undefined);
});

test('solo: finishing the grid celebrates and reports the win immediately', () => {
  let outcome = null;
  const { game, puzzle } = startSolo((result) => (outcome = result));

  for (const slot of puzzle.slots) {
    typeLetters(game, slot);
  }

  assert.equal(game.root.classList.contains('is-won'), true);
  assert.equal(outcome?.won, true);
  assert.equal(outcome?.answer, 'CROSSWORD');
  assert.equal(outcome?.mistakes, 0);
});

test('solo: a wrong final grid is not reported as a win', () => {
  let outcome = null;
  const { game, puzzle } = startSolo((result) => (outcome = result));

  for (const slot of puzzle.slots) {
    typeLetters(game, slot, slot.answer.replace(/./, (c) => (c === 'Z' ? 'Y' : 'Z')));
  }

  assert.equal(outcome, null);
  assert.equal(game.solved, false);
});

test('solo: a wrong letter is not marked red mid-word after an earlier check', () => {
  const { game, puzzle } = startSolo(() => {});
  const slot = puzzle.slots[0];
  const cell = slot.cells[0];
  const wrongLetter = puzzle.grid[cell.row][cell.column] === 'Z' ? 'Y' : 'Z';
  const other = slot.cells[1];

  game.checked = true;
  game.selection = { row: other.row, column: other.column };
  game.direction = slot.direction;
  game.enterLetter(puzzle.grid[other.row][other.column]);
  game.selection = { row: cell.row, column: cell.column };
  game.enterLetter(wrongLetter);

  assert.equal(game.wrong.size, 0, 'red marks wait until the grid is full');
});

test('solo: correcting a red square clears its red mark', () => {
  const { game, puzzle } = startSolo(() => {});
  const slot = puzzle.slots[0];
  const cell = slot.cells[0];
  const key = `${cell.row}:${cell.column}`;
  const correct = puzzle.grid[cell.row][cell.column];

  game.checked = true;
  game.wrong = new Set([key]);
  game.entries[cell.row][cell.column] = correct === 'Z' ? 'Y' : 'Z';
  game.selection = { row: cell.row, column: cell.column };
  game.direction = slot.direction;
  game.enterLetter(correct);

  assert.equal(game.wrong.has(key), false);
});

test('party: a public puzzle grants the next turn to a second player', () => {
  const puzzle = createFallbackCrosswordPuzzle();
  const publicPuzzle = {
    public: true,
    rows: puzzle.rows,
    cols: puzzle.cols,
    grid: puzzle.grid.map((row) => row.map(Boolean)),
    numbers: puzzle.numbers,
    slots: puzzle.slots.map(({ answer, ...slot }) => slot),
  };
  const entries = publicPuzzle.grid.map((row) => row.map(() => ''));
  const game = new CrosswordGame({ onFinish: () => {} });

  game.startParty(
    {
      puzzle: publicPuzzle,
      entries,
      mistakes: 0,
      checked: false,
      wrong: [],
      locked: [],
      solvedSlots: [],
      status: 'playing',
    },
    { canPlay: false, onMove: () => {} },
  );

  assert.equal(game.partyCanPlay, false);

  game.applyPartyState(
    {
      puzzle: publicPuzzle,
      entries,
      mistakes: 0,
      checked: false,
      wrong: [],
      locked: [],
      solvedSlots: [],
      status: 'playing',
    },
    { canPlay: true },
  );

  assert.equal(game.partyCanPlay, true);
  assert.ok(game.selection, 'the next player gets a starting square');
});

test('party: a waiting player can keep a clue selected for reading', () => {
  const moves = [];
  const game = new CrosswordGame({ onFinish: () => {} });
  const puzzle = createFallbackCrosswordPuzzle();
  game.startParty({ puzzle }, { canPlay: false, onMove: (move) => moves.push(move) });

  const slot = slotByAnswer(puzzle, 'MARS');
  game.selectSlot(slot);
  const selected = { ...game.selection };

  game.applyPartyState(
    {
      puzzle,
      entries: puzzle.grid.map((row) => row.map(() => '')),
      mistakes: 0,
      checked: false,
      wrong: [],
      locked: [],
      solvedSlots: [],
      status: 'playing',
    },
    { canPlay: false },
  );

  assert.deepEqual(game.selection, selected);
  assert.equal(game.partyCanPlay, false);
  assert.equal(moves.length, 0);
});

test('the pre-built crossword bank uses the current easy clue bank', async () => {
  const { CROSSWORD_CLUES } = await import('../js/crossword-questions.js');
  const { CROSSWORD_BANK } = await import('../lib/crossword-bank.mjs');
  const clues = new Map(CROSSWORD_CLUES.map((entry) => [entry.answer, entry.clue]));

  assert.ok(CROSSWORD_BANK.length >= 50);

  for (const puzzle of CROSSWORD_BANK) {
    for (const slot of puzzle.slots) {
      assert.equal(
        slot.clue,
        clues.get(slot.answer),
        `${slot.answer} should use its current clue; run scripts/build-crossword-bank.mjs`,
      );
    }
  }
});

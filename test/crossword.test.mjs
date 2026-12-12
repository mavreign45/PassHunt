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

test('party: a completed correct word sends one playing move and locks the word', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const slot = slotByAnswer(puzzle, 'MARS');

  typeLetters(game, slot);

  assert.equal(moves.length, 1);
  assert.equal(moves[0].status, 'playing');
  assert.equal(game.partyCanPlay, false);
  assert.equal(game.solvedSlots.has(`${slot.direction}:${slot.number}`), true);
  assert.equal(game.mistakes, 0);
});

test('party: a completed wrong word ends the turn and counts one mistake', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const slot = slotByAnswer(puzzle, 'MARS');

  typeLetters(game, slot, 'MARZ');

  assert.equal(moves.length, 1);
  assert.equal(moves[0].status, 'playing');
  assert.equal(game.mistakes, 0);
  assert.equal(game.totalMistakes, 1);
  assert.equal(game.partyCanPlay, false);
});

test('party: a wrong word is not counted again when the next player completes a different word', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));
  const wrong = slotByAnswer(puzzle, 'MARS');
  const next = slotByAnswer(puzzle, 'NET');

  typeLetters(game, wrong, 'MARZ');
  assert.equal(game.totalMistakes, 1);
  assert.equal(game.mistakes, 0, 'the next player starts with a fresh try');

  game.setPartyTurn(true);
  typeLetters(game, next);

  assert.equal(game.totalMistakes, 1, 'only words containing the newly typed square are judged');
  assert.equal(game.mistakes, 0);
  assert.equal(moves.length, 2);
  assert.equal(moves.at(-1).status, 'playing');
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

  typeLetters(game, slot);
  game.setPartyTurn(true);
  const first = slot.cells[0];
  game.selection = { row: first.row, column: first.column };
  game.enterLetter('Q');

  assert.equal(game.entries[first.row][first.column], 'M');
  assert.equal(moves.length, 1, 'no extra move is sent for a locked square');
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

test('party: finishing the grid sends one move per word and a won move last, with no delay', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));

  for (const slot of puzzle.slots) {
    game.setPartyTurn(true);
    typeLetters(game, slot);
  }

  assert.equal(game.solved, true);
  assert.equal(game.root.classList.contains('is-won'), true);
  assert.equal(moves.length, puzzle.slots.length);
  assert.equal(moves.at(-1).status, 'won');
  assert.equal(moves.slice(0, -1).every((move) => move.status === 'playing'), true);
  assert.equal(game.partyCanPlay, false);
});

test('party: a won move carries the completed board', () => {
  const moves = [];
  const { game, puzzle } = startParty((move) => moves.push(move));

  for (const slot of puzzle.slots) {
    game.setPartyTurn(true);
    typeLetters(game, slot);
  }

  const won = moves.at(-1);
  assert.equal(won.state.status, 'won');
  assert.equal(won.state.entries.flat().filter(Boolean).length, puzzle.grid.flat().filter(Boolean).length);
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

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { CrosswordGame } = await import('../js/crossword.js');

function makeGame({ entries, active, complete }) {
  const slotKey = `${active.direction}:${active.number}`;
  const game = {
    entries,
    active,
    puzzle: { slots: [across, down] },
    solvedSlots: new Set(),
    locked: new Set(),
    wrong: new Set(),
    mistakes: 0,
    checked: false,
    partyCanPlay: true,
    partyState: null,
    messages: [],
    moves: [],
    root: {
      classList: { add() {}, remove() {} },
      offsetWidth: 0,
    },
    board: { blur() {} },
    activeSlot: () => active,
    isFull: () => false,
    render() {},
    refreshWrongCells() {},
    capturePartyState() {
      return { entries: entries.map((row) => [...row]) };
    },
    setMessage(text, state = '') {
      this.messages.push({ text, state });
    },
    checkSolvedSlots() {
      return complete ? [active] : [];
    },
    partyOnMove(move) {
      this.moves.push(move);
    },
    celebrate() {},
    sendPartyWin() {},
  };

  if (complete) {
    game.solvedSlots.add(slotKey);
  }

  return game;
}

const across = {
  direction: 'across',
  number: 1,
  answer: 'MARS',
  cells: [
    { row: 0, column: 0 },
    { row: 0, column: 1 },
    { row: 0, column: 2 },
    { row: 0, column: 3 },
  ],
};

const down = {
  direction: 'down',
  number: 2,
  answer: 'ROPE',
  cells: [
    { row: 0, column: 2 },
    { row: 1, column: 2 },
    { row: 2, column: 2 },
    { row: 3, column: 2 },
  ],
};

function gridWithWrongCrossing() {
  const entries = Array.from({ length: 4 }, () => ['', '', '', '']);

  entries[0] = ['M', 'A', 'X', 'S'];
  entries[1][2] = 'O';
  entries[2][2] = 'P';
  entries[3][2] = 'A';

  return entries;
}

test('correcting a word is not a mistake when a crossing word is still wrong', () => {
  const entries = gridWithWrongCrossing();
  const game = makeGame({ entries, active: across, complete: true });

  CrosswordGame.prototype.enterPartyLetter.call(game, 'R', 0, 2);

  assert.equal(game.mistakes, 0);
  assert.equal(game.solvedSlots.has('across:1'), true);
  assert.match(game.messages.at(-1).text, /MARS/);
  assert.equal(game.messages.at(-1).state, 'success');
  assert.equal(game.moves.length, 1);
  assert.equal(game.moves[0].status, 'playing');
});

test('a genuinely wrong completed word still counts as a mistake', () => {
  const entries = gridWithWrongCrossing();
  const game = makeGame({ entries, active: across, complete: false });

  CrosswordGame.prototype.enterPartyLetter.call(game, 'Q', 0, 2);

  assert.equal(game.mistakes, 1);
  assert.equal(game.solvedSlots.size, 0);
  assert.equal(game.messages.at(-1).state, 'error');
  assert.equal(game.moves.length, 1);
});

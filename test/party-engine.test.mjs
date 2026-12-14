import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  applyPartyMove,
  applyPartyTimeout,
  createPartyState,
  expectedPassWord,
  partyFirstTurnMs,
  partyTurnMs,
  validatePartyState,
} = await import('../lib/party-games.mjs');
const { createZipPuzzle } = await import('../js/zip.js');

test('wordle: a claimed win without the answer is rejected', () => {
  const state = { answer: 'crane', guesses: [], status: 'playing' };
  const result = validatePartyState('wordle', state, {
    guesses: [],
    status: 'won',
  });

  assert.ok(result.error, 'an empty win is not a guess');
});

test('wordle: the result is recomputed from the guess, not trusted', () => {
  const state = { answer: 'crane', guesses: [], status: 'playing' };
  const result = validatePartyState('wordle', state, {
    guesses: [{ word: 'crane', result: ['absent', 'absent', 'absent', 'absent', 'absent'] }],
    status: 'playing',
  });

  assert.equal(result.status, 'won');
  assert.equal(result.state.guesses[0].result.every((value) => value === 'correct'), true);
  assert.equal(result.foundWord, 'CRANE');
});

test('wordle: a wrong guess stays playing even when the client says won', () => {
  const state = { answer: 'crane', guesses: [], status: 'playing' };
  const result = validatePartyState('wordle', state, {
    guesses: [{ word: 'crate' }],
    status: 'won',
  });

  assert.equal(result.status, 'playing');
  assert.equal(result.state.status, 'playing');
});

test('zip: a path that stops before the next checkpoint does not end the turn', () => {
  const state = createPartyState('zip', { booth: 'W1', letters: 5 });
  const puzzle = createZipPuzzle(state.word, state.booth);
  const start = state.path[0];
  const startRow = Math.floor(start / 5);
  const startColumn = start % 5;
  let neighbor = null;

  for (const [rowDelta, columnDelta] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    const row = startRow + rowDelta;
    const column = startColumn + columnDelta;

    if (row < 0 || row >= 5 || column < 0 || column >= 5) {
      continue;
    }

    const index = row * 5 + column;

    if (!puzzle.checkpoints.has(index)) {
      neighbor = index;
      break;
    }
  }

  if (neighbor === null) {
    return;
  }

  const result = validatePartyState('zip', state, { path: [start, neighbor] });
  assert.ok(result.error);
});

test('zip: a full path is a win decided by the server', () => {
  const state = createPartyState('zip', { booth: 'W1', letters: 5 });
  const puzzle = createZipPuzzle(state.word, state.booth);
  const result = validatePartyState('zip', state, { path: puzzle.solutionPath });

  assert.equal(result.status, 'won');
  assert.equal(result.foundWord, state.word);
});

test('zip: rerouting back to the previous checkpoint ends the turn', () => {
  const state = createPartyState('zip', { booth: 'W1', letters: 5 });
  const puzzle = createZipPuzzle(state.word, state.booth);
  const firstTurnPath = puzzle.solutionPath.slice(
    0,
    puzzle.checkpointIndexes[1] + 1,
  );
  const first = validatePartyState('zip', state, { path: firstTurnPath });

  assert.equal(first.error, undefined);

  // The next player rewinds past the checkpoint that ended the previous turn
  // and reaches it again with a corrected route.
  const correction = validatePartyState('zip', first.state, {
    path: firstTurnPath,
  });

  assert.equal(correction.error, undefined);
  assert.equal(correction.status, 'playing');
  assert.deepEqual(correction.state.path, firstTurnPath);
});

test('zip: an earlier checkpoint in the path cannot end the turn again', () => {
  const state = createPartyState('zip', { booth: 'W1', letters: 5 });
  const puzzle = createZipPuzzle(state.word, state.booth);
  const firstTurnPath = puzzle.solutionPath.slice(
    0,
    puzzle.checkpointIndexes[1] + 1,
  );
  const first = validatePartyState('zip', state, { path: firstTurnPath });
  const secondTurnPath = puzzle.solutionPath.slice(
    0,
    puzzle.checkpointIndexes[2] + 1,
  );
  const second = validatePartyState('zip', first.state, { path: secondTurnPath });

  assert.equal(second.error, undefined);

  const stale = validatePartyState('zip', second.state, { path: firstTurnPath });

  assert.ok(stale.error);
});

test('crossword: a filled but wrong grid is never a win', () => {
  const state = createPartyState('crossword', {});
  const entries = state.puzzle.grid.map((row) =>
    row.map((answer) => (answer ? 'Z' : '')),
  );
  const result = validatePartyState('crossword', state, { entries, checked: true });

  assert.equal(result.status, 'playing');
  assert.equal(result.state.status, 'playing');
});

test('crossword: the real solution wins and locks every slot', () => {
  const state = createPartyState('crossword', {});
  const entries = state.puzzle.grid.map((row) => row.map((answer) => answer || ''));
  const result = validatePartyState('crossword', state, { entries, checked: true });

  assert.equal(result.status, 'won');
  assert.equal(result.state.solvedSlots.length, state.puzzle.slots.length);
});

test('clownfish: an answer is judged on the server', () => {
  const state = createPartyState('clownfish', {});
  const question = state.deck[0];
  const correct = applyPartyMove('clownfish', state, { type: 'answer', value: question.answer });
  assert.equal(correct.state.points, 1);
  assert.equal(correct.state.reveal.correct, true);

  const wrong = applyPartyMove('clownfish', state, { type: 'answer', value: 'definitely not' });
  assert.equal(wrong.state.points, 0, 'the first miss is free');
  assert.equal(wrong.state.reveal.correct, false);
});

test('clownfish: a timeout only counts after the deadline', () => {
  const state = createPartyState('clownfish', {});
  const early = applyPartyMove('clownfish', state, { type: 'timeout' }, {
    deadline: Date.now() + 5000,
  });
  assert.ok(early.error);

  const late = applyPartyMove('clownfish', state, { type: 'timeout' }, {
    deadline: Date.now() - 1,
  });
  assert.equal(late.error, undefined);
  assert.match(late.state.reveal.message, /Time's up/);
  assert.equal(late.state.questionIndex, 1);
});

test('lingo: a wrong choice costs one point and the run continues', () => {
  const state = createPartyState('lingo', {});
  const question = state.deck[0];
  const wrongIndex = question.choices.findIndex((choice) => choice !== question.answer);
  const result = applyPartyMove('lingo', state, { type: 'choice', index: wrongIndex });

  assert.equal(result.state.points, 0);
  assert.equal(result.status, 'playing');
  assert.equal(result.state.questionIndex, 1);
  assert.equal(result.state.reveal.correct, false);
});

test('lingo: reaching ten points wins', () => {
  const state = createPartyState('lingo', {});
  state.points = 9;
  const question = state.deck[0];
  const index = question.choices.indexOf(question.answer);
  const result = applyPartyMove('lingo', state, { type: 'choice', index });

  assert.equal(result.state.points, 10);
  assert.equal(result.status, 'won');
});

test('a timeout on a state-based game passes the turn without a win', () => {
  const state = createPartyState('wordle', {});
  const result = applyPartyTimeout('wordle', state);

  assert.equal(result.status, 'playing');
  assert.equal(result.state.status, 'playing');
});

test('expectedPassWord follows the next unused phrase word', () => {
  const phrase = ['alpha', 'bravo', 'charlie', 'delta', 'echo'];
  const attempts = [
    { playerId: 'P', booth: 'B1', status: 'won', code: 'alpha' },
  ];

  assert.equal(expectedPassWord(attempts, 'P', phrase), 'bravo');
  assert.equal(expectedPassWord([], 'P', phrase), 'alpha');
  assert.equal(expectedPassWord(attempts, 'other', phrase), 'alpha');
});

const { partyPublicState } = await import('../lib/party-games.mjs');

test('wordle: a guess move is scored by the server', () => {
  const state = createPartyState('wordle', {});
  const answer = state.answer;
  const win = applyPartyMove('wordle', state, { type: 'guess', word: answer });
  assert.equal(win.status, 'won');
  assert.equal(win.state.guesses.length, 1);
  assert.equal(win.state.guesses[0].result.every((value) => value === 'correct'), true);

  const unknown = applyPartyMove('wordle', state, { type: 'guess', word: 'zzzzz' });
  assert.ok(unknown.error);
});

test('wordle: the public state hides the answer', () => {
  const state = createPartyState('wordle', {});
  const pub = partyPublicState('wordle', state);
  assert.equal(pub.answer, undefined);
  assert.deepEqual(pub.guesses, []);
  assert.equal(pub.status, 'playing');
});

test('zip: the public state hides the word and a path move wins', () => {
  const state = createPartyState('zip', { booth: 'W1', letters: 5 });
  const puzzle = createZipPuzzle(state.word, state.booth);
  const pub = partyPublicState('zip', state);

  assert.equal(pub.word, undefined);
  assert.equal(pub.puzzle.public, true);
  assert.equal(pub.puzzle.checkpoints.length, puzzle.checkpoints.size);

  const win = applyPartyMove('zip', state, { type: 'path', path: puzzle.solutionPath });
  assert.equal(win.status, 'won');
  assert.equal(win.state.path.length, 25);
});

test('crossword: the public puzzle hides every answer', () => {
  const state = createPartyState('crossword', {});
  const pub = partyPublicState('crossword', state);

  assert.equal(pub.puzzle.public, true);
  assert.equal(pub.puzzle.slots[0].answer, undefined);
  assert.equal(typeof pub.puzzle.grid[0][0], 'boolean');
});

function wrongWordEntries(state) {
  const entries = state.puzzle.grid.map((row) => row.map(() => ''));
  const slot = state.puzzle.slots[0];

  for (const cell of slot.cells) {
    const answer = state.puzzle.grid[cell.row][cell.column];
    entries[cell.row][cell.column] = answer === 'Z' ? 'Y' : 'Z';
  }

  return { entries, slot };
}

test('crossword: a newly wrong word counts a mistake and clears its letters', () => {
  const state = createPartyState('crossword', {});
  const { entries, slot } = wrongWordEntries(state);
  const result = applyPartyMove('crossword', state, { type: 'entries', entries });

  assert.equal(result.status, 'playing');
  assert.equal(result.holdTurn, false);
  assert.equal(result.state.mistakes, 1);
  assert.equal(result.state.wrong.length, 0);
  assert.equal(result.state.entries[slot.cells[0].row][slot.cells[0].column], '');
});

test('crossword: a still-wrong correction holds the turn without a mistake', () => {
  const state = createPartyState('crossword', {});
  const { entries, slot } = wrongWordEntries(state);
  const previous = { ...state, entries, mistakes: 0, locked: [], checked: true };
  const submitted = entries.map((row) => [...row]);
  const first = slot.cells[0];
  const current = submitted[first.row][first.column];
  submitted[first.row][first.column] = current === 'Y' ? 'W' : 'Y';

  const held = applyPartyMove('crossword', previous, {
    type: 'entries',
    entries: submitted,
  });

  assert.equal(held.holdTurn, true);
  assert.equal(held.state.mistakes, 0);
  assert.ok(held.state.wrong.length > 0);
});

test('crossword: pressing enter on a wrong word costs a mistake and clears it', () => {
  const state = createPartyState('crossword', {});
  const { entries, slot } = wrongWordEntries(state);
  const previous = { ...state, entries, mistakes: 0, locked: [], checked: true };

  const forced = applyPartyMove('crossword', previous, {
    type: 'entries',
    entries,
    force: true,
  });

  assert.equal(forced.holdTurn, false);
  assert.equal(forced.state.mistakes, 1);
  assert.equal(forced.state.entries[slot.cells[0].row][slot.cells[0].column], '');
});

const { CROSSWORD_BANK } = await import('../lib/crossword-bank.mjs');

test('the crossword bank is pre-generated and used', () => {
  assert.ok(CROSSWORD_BANK.length >= 50);
  assert.equal(
    new Set(CROSSWORD_BANK.map((puzzle) => puzzle.signature)).size,
    CROSSWORD_BANK.length,
  );
  const state = createPartyState('crossword', {});
  assert.ok(CROSSWORD_BANK.some((puzzle) => puzzle.signature === state.puzzle.signature));
});

test('crossword: a timeout clears the held wrong letters and counts a mistake', () => {
  const state = createPartyState('crossword', {});
  const { entries, slot } = wrongWordEntries(state);
  const previous = { ...state, entries, mistakes: 0, locked: [], checked: true, wrong: [slot.cells[0].row + ':' + slot.cells[0].column] };
  const result = applyPartyTimeout('crossword', previous);

  assert.equal(result.state.entries[slot.cells[0].row][slot.cells[0].column], '');
  assert.equal(result.state.wrong.length, 0);
  assert.equal(result.state.mistakes, 1);
  assert.equal(result.status, 'playing');
});

const { COMMON_ANSWERS } = await import('../js/words.js');
const { ZIP_WORDS } = await import('../js/zip-words.js');

test('turns are 30 seconds, except Clownfish at 15', () => {
  assert.equal(partyTurnMs('wordle'), 30000);
  assert.equal(partyTurnMs('zip'), 30000);
  assert.equal(partyTurnMs('crossword'), 30000);
  assert.equal(partyTurnMs('lingo'), 30000);
  assert.equal(partyTurnMs('clownfish'), 15000);
  assert.equal(partyFirstTurnMs('wordle'), 33000);
  assert.equal(partyFirstTurnMs('clownfish'), 18000);
});

test('party picks avoid the recent answers', () => {
  const wordle = createPartyState('wordle', {
    avoid: COMMON_ANSWERS.filter((word) => word !== 'crane'),
  });
  assert.equal(wordle.answer, 'crane');

  const target = ZIP_WORDS[5][0].word;
  const zip = createPartyState('zip', {
    booth: 'W1',
    letters: 5,
    avoid: ZIP_WORDS[5].slice(1).map((entry) => entry.word),
  });
  assert.equal(zip.word, target);

  const crossword = createPartyState('crossword', {
    avoid: CROSSWORD_BANK.slice(1).map((puzzle) => puzzle.signature),
  });
  assert.equal(crossword.puzzle.signature, CROSSWORD_BANK[0].signature);
});

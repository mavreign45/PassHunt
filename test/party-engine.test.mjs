import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  applyPartyMove,
  applyPartyTimeout,
  createPartyState,
  expectedPassWord,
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

import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  GOOD_GIRL_PROTOCOL_MESSAGE,
  violatesGoodGirlProtocol,
} = await import('../js/good-girl-protocol.js');
const { Game } = await import('../js/game.js');

test('blocks profanity and bad words', () => {
  for (const word of [
    'pussy',
    'dick',
    'DICKS',
    'bitch',
    'whore',
    'nazis',
    'rape',
    'cocks',
    'boner',
    'squaw',
  ]) {
    assert.equal(violatesGoodGirlProtocol(word), true, `${word} should be blocked`);
  }
});

test('allows ordinary words that contain similar letter patterns', () => {
  for (const word of ['grape', 'class', 'grass', 'crane', 'title', 'titan']) {
    assert.equal(violatesGoodGirlProtocol(word), false, `${word} should be allowed`);
  }
});

test('uses the exact Good Girl Protocol message', () => {
  assert.equal(
    GOOD_GIRL_PROTOCOL_MESSAGE,
    'The Good Girl protocol does not permit this word',
  );
});

test('Game rejects a blocked guess without consuming the row', () => {
  const game = new Game('crane', {
    validWords: new Set(['crane', 'pussy']),
  });

  for (const letter of 'pussy') {
    game.addLetter(letter);
  }

  assert.deepEqual(game.submitGuess(), { type: 'blocked-word' });
  assert.equal(game.guessCount, 0);
  assert.equal(game.currentGuess, 'pussy');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createStore, joinLobby } = await import('../worker/engine.js');

function makeStore(overrides = {}) {
  const store = createStore();
  const timestamp = new Date().toISOString();

  store.lobbies.ABC123 = {
    code: 'ABC123',
    name: 'The Night Owls',
    status: 'active',
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    leaderId: 'P-leader',
    members: [{ playerId: 'P-leader', name: 'Leader', joinedAt: timestamp }],
    turnIndex: 0,
    stage: null,
    game: null,
    collected: [],
    ...overrides,
  };

  return store;
}

test('a fresh party accepts a new member', () => {
  const store = makeStore();
  const result = joinLobby(store, {
    code: 'ABC123',
    playerId: 'P-newbie',
    playerName: 'Newbie',
  });

  assert.equal(result.error, undefined);
  assert.equal(result.lobby.members.length, 2);
});

test('a party with a selected booth is locked', () => {
  const store = makeStore({ stage: { booth: 'W1' } });
  const result = joinLobby(store, {
    code: 'ABC123',
    playerId: 'P-newbie',
    playerName: 'Newbie',
  });

  assert.equal(result.error, 409);
  assert.match(result.message, /already started/i);
});

test('a party with a running game is locked', () => {
  const store = makeStore({ game: { kind: 'wordle', status: 'playing' } });
  const result = joinLobby(store, {
    code: 'ABC123',
    playerId: 'P-newbie',
    playerName: 'Newbie',
  });

  assert.equal(result.error, 409);
  assert.match(result.message, /already started/i);
});

test('a party that has collected a word is locked', () => {
  const store = makeStore({ collected: [{ booth: 'W1', code: 'CRANE' }] });
  const result = joinLobby(store, {
    code: 'ABC123',
    playerId: 'P-newbie',
    playerName: 'Newbie',
  });

  assert.equal(result.error, 409);
  assert.match(result.message, /already started/i);
});

test('an existing member can still reconnect to a started party', () => {
  const store = makeStore({ stage: { booth: 'W1' } });
  const result = joinLobby(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    playerName: 'Leader',
  });

  assert.equal(result.error, undefined);
  assert.equal(result.lobby.members.length, 1);
});

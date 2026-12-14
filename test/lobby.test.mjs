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

const { startLobbyStage, moveLobbyGame } = await import('../worker/engine.js');
const { createPartyState } = await import('../lib/party-games.mjs');

function twoMemberStore(overrides = {}) {
  const timestamp = new Date().toISOString();

  return makeStore({
    members: [
      { playerId: 'P-leader', name: 'Leader', joinedAt: timestamp },
      { playerId: 'P-two', name: 'Two', joinedAt: timestamp },
    ],
    turnIndex: 1,
    stage: { booth: 'C1', title: 'Fish', game: 'clownfish', letters: 5 },
    passPhrase: ['alpha', 'bravo', 'charlie', 'delta', 'echo'],
    ...overrides,
  });
}

const fishState = { deck: [], questionIndex: 0, points: 0, status: 'playing' };

test('only the party leader can start a shared game round', () => {
  const store = twoMemberStore();

  const turnPlayer = startLobbyStage(store, {
    code: 'ABC123',
    playerId: 'P-two',
    gameState: fishState,
  });
  assert.equal(turnPlayer.error, 403);
  assert.match(turnPlayer.message, /leader/i);

  const leader = startLobbyStage(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    gameState: fishState,
  });
  assert.equal(leader.error, undefined);
  assert.ok(leader.lobby.game);
});

test('a fish move starts a shared 15-second countdown for the next question', () => {
  const state = createPartyState('clownfish', {});
  const store = twoMemberStore({
    turnIndex: 0,
    game: {
      kind: 'clownfish',
      state,
      status: 'playing',
      version: 1,
      startedAt: new Date().toISOString(),
      startedBy: 'P-leader',
      lastMove: null,
      moves: 0,
      deadline: null,
    },
  });

  const before = Date.now();
  const result = moveLobbyGame(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    version: 1,
    move: { type: 'answer', value: state.deck[0].answer },
    status: 'playing',
    tries: 1,
  });

  assert.equal(result.error, undefined);
  const untilDeadline = result.lobby.game.deadline - before;
  assert.ok(untilDeadline >= 16300 && untilDeadline < 17800, `deadline ${untilDeadline}ms`);
  assert.equal(result.lobby.game.state.points, 1);
  const pub = publicLobby(result.lobby, 'P-leader');
  assert.ok(
    pub.game.remainingMs >= 14800 && pub.game.remainingMs <= 15000,
    `public remaining ${pub.game.remainingMs}ms`,
  );
});

test('a client cannot claim a party win without solving it', () => {
  const store = twoMemberStore({
    turnIndex: 0,
    stage: { booth: 'W1', title: 'Wordle', game: 'wordle', letters: 5 },
    game: {
      kind: 'wordle',
      state: { answer: 'crane', guesses: [], status: 'playing' },
      status: 'playing',
      version: 1,
      startedAt: new Date().toISOString(),
      startedBy: 'P-leader',
      lastMove: null,
      moves: 0,
      deadline: null,
    },
  });

  const result = moveLobbyGame(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    version: 1,
    state: { answer: 'crane', guesses: [], status: 'won' },
    status: 'won',
    tries: 1,
  });

  assert.equal(result.error, 409);
  assert.equal(store.lobbies.ABC123.collected.length, 0);
});

test('a solved wordle awards the Pass Word automatically', () => {
  const store = twoMemberStore({
    turnIndex: 0,
    stage: { booth: 'W1', title: 'Wordle', game: 'wordle', letters: 5 },
    game: {
      kind: 'wordle',
      state: { answer: 'crane', guesses: [], status: 'playing' },
      status: 'playing',
      version: 1,
      startedAt: new Date().toISOString(),
      startedBy: 'P-leader',
      lastMove: null,
      moves: 0,
      deadline: null,
    },
  });

  const result = moveLobbyGame(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    version: 1,
    state: { guesses: [{ word: 'crane' }] },
    status: 'playing',
    tries: 1,
  });

  assert.equal(result.error, undefined);
  assert.equal(result.earnedWord, 'alpha');
  assert.equal(result.lobby.collected.length, 1);
  assert.equal(result.lobby.game, null);
  assert.equal(result.lobby.lastGame.kind, 'wordle');
  assert.equal(result.lobby.lastGame.status, 'won');
  assert.equal(result.lobby.lastGame.state.guesses.length, 1);

  const pub = publicLobby(result.lobby, 'P-leader');
  assert.equal(pub.lastGame.kind, 'wordle');
  assert.equal(pub.lastGame.state.guesses.length, 1);
  assert.equal(pub.lastGame.state.answer, undefined);
});

test('an expired turn passes to the next member', async () => {
  const { expirePartyTurn } = await import('../worker/engine.js');
  const state = createPartyState('clownfish', {});
  const store = twoMemberStore({
    turnIndex: 0,
    game: {
      kind: 'clownfish',
      state,
      status: 'playing',
      version: 1,
      startedAt: new Date().toISOString(),
      startedBy: 'P-leader',
      lastMove: null,
      moves: 0,
      deadline: Date.now() - 1,
    },
  });

  const changed = expirePartyTurn(store.lobbies.ABC123);
  assert.equal(changed, true);
  assert.equal(store.lobbies.ABC123.turnIndex, 1);
  assert.equal(store.lobbies.ABC123.game.state.reveal.correct, false);
  assert.equal(store.lobbies.ABC123.game.version, 2);
});

const { finishAttempt } = await import('../worker/engine.js');

function attemptStore() {
  const store = makeStore();
  const timestamp = new Date().toISOString();
  store.attempts = [
    {
      id: 'A1',
      playerId: 'P-leader',
      booth: 'W1',
      title: 'Wordle',
      game: 'wordle',
      status: 'playing',
      guesses: [],
      startedAt: timestamp,
      endedAt: null,
    },
  ];
  store.nextAttempt = 2;
  return store;
}

test('a solo win must submit the next Pass Word', () => {
  const store = attemptStore();
  const wrong = finishAttempt(store, {
    playerId: 'P-leader',
    booth: 'W1',
    attemptId: 'A1',
    won: true,
    code: 'bravo',
    passPhrase: ['alpha', 'bravo', 'charlie', 'delta', 'echo'],
  });

  assert.equal(wrong.error, 409);
  assert.equal(store.attempts[0].status, 'playing');

  const right = finishAttempt(store, {
    playerId: 'P-leader',
    booth: 'W1',
    attemptId: 'A1',
    won: true,
    code: 'alpha',
    passPhrase: ['alpha', 'bravo', 'charlie', 'delta', 'echo'],
  });

  assert.equal(right.error, undefined);
  assert.equal(right.status, 'won');
  assert.equal(right.code, 'alpha');
});

test('a player who already earned all five words can still clear booths', () => {
  const store = attemptStore();
  store.attempts.push(
    { id: 'B1', playerId: 'P-leader', booth: 'B1', status: 'won', code: 'alpha', game: 'wordle', guesses: [] },
    { id: 'B2', playerId: 'P-leader', booth: 'B2', status: 'won', code: 'bravo', game: 'wordle', guesses: [] },
    { id: 'B3', playerId: 'P-leader', booth: 'B3', status: 'won', code: 'charlie', game: 'wordle', guesses: [] },
    { id: 'B4', playerId: 'P-leader', booth: 'B4', status: 'won', code: 'delta', game: 'wordle', guesses: [] },
    { id: 'B5', playerId: 'P-leader', booth: 'B5', status: 'won', code: 'echo', game: 'wordle', guesses: [] },
  );

  const result = finishAttempt(store, {
    playerId: 'P-leader',
    booth: 'W1',
    attemptId: 'A1',
    won: true,
    code: null,
    passPhrase: ['alpha', 'bravo', 'charlie', 'delta', 'echo'],
  });

  assert.equal(result.error, undefined);
  assert.equal(result.status, 'won');
  assert.equal(result.code, null);
});

const { publicLobby } = await import('../worker/engine.js');

test('the public lobby hides fish answers and exposes the turn clock', () => {
  const state = createPartyState('clownfish', {});
  const store = twoMemberStore({
    turnIndex: 0,
    game: {
      kind: 'clownfish',
      state,
      status: 'playing',
      version: 1,
      startedAt: new Date().toISOString(),
      startedBy: 'P-leader',
      lastMove: null,
      moves: 0,
      deadline: Date.now() + 15000,
    },
  });

  const lobby = publicLobby(store.lobbies.ABC123, 'P-leader');
  assert.ok(lobby.game.remainingMs > 0);
  assert.equal(lobby.game.state.deck.every((q) => q.answer === undefined), true);
  assert.equal(lobby.game.state.deck.length, state.deck.length);
});

test('replaying a cleared booth keeps its word and is accepted', () => {
  const store = attemptStore();
  store.attempts.push(
    {
      id: 'B1',
      playerId: 'P-leader',
      booth: 'B1',
      status: 'won',
      code: 'alpha',
      game: 'wordle',
      guesses: [],
    },
    {
      id: 'A2',
      playerId: 'P-leader',
      booth: 'B1',
      status: 'playing',
      game: 'wordle',
      guesses: [],
    },
  );

  const result = finishAttempt(store, {
    playerId: 'P-leader',
    booth: 'B1',
    attemptId: 'A2',
    won: true,
    code: 'alpha',
    passPhrase: ['alpha', 'bravo', 'charlie', 'delta', 'echo'],
  });

  assert.equal(result.error, undefined);
  assert.equal(result.status, 'won');
  assert.equal(result.code, 'alpha');
});

const { pruneAttempts } = await import('../worker/engine.js');

test('finished attempts older than the retention window are pruned', () => {
  const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
  const recent = new Date().toISOString();
  const store = {
    attempts: [
      { id: 'A1', status: 'won', startedAt: old, endedAt: old },
      { id: 'A2', status: 'playing', startedAt: old },
      { id: 'A3', status: 'lost', startedAt: recent, endedAt: recent },
    ],
  };

  const removed = pruneAttempts(store);

  assert.equal(removed, 1);
  assert.deepEqual(store.attempts.map((attempt) => attempt.id), ['A2', 'A3']);
});

const { leaveLobby, promoteIdleLeader } = await import('../worker/engine.js');

test('a non-turn member leaving keeps the shared game running', () => {
  const state = createPartyState('wordle', {});
  const store = twoMemberStore({
    turnIndex: 0,
    stage: { booth: 'W1', title: 'Wordle', game: 'wordle', letters: 5 },
    game: {
      kind: 'wordle',
      state,
      status: 'playing',
      version: 1,
      startedAt: new Date().toISOString(),
      startedBy: 'P-leader',
      lastMove: null,
      moves: 0,
      deadline: Date.now() + 15000,
    },
  });

  const result = leaveLobby(store, { code: 'ABC123', playerId: 'P-two' });

  assert.equal(result.error, undefined);
  assert.ok(result.lobby.game);
  assert.equal(result.lobby.stage.game, 'wordle');
  assert.equal(result.lobby.turnIndex, 0);
});

test('the turn player leaving ends the shared game', () => {
  const state = createPartyState('wordle', {});
  const store = twoMemberStore({
    turnIndex: 0,
    stage: { booth: 'W1', title: 'Wordle', game: 'wordle', letters: 5 },
    game: {
      kind: 'wordle',
      state,
      status: 'playing',
      version: 1,
      startedAt: new Date().toISOString(),
      startedBy: 'P-leader',
      lastMove: null,
      moves: 0,
      deadline: Date.now() + 15000,
    },
  });

  const result = leaveLobby(store, { code: 'ABC123', playerId: 'P-leader' });

  assert.equal(result.error, undefined);
  assert.equal(result.lobby.game, null);
  assert.equal(result.lobby.stage, null);
  assert.equal(result.lobby.leaderId, 'P-two');
});

test('a second game on the same booth avoids the previous Wordle answer', () => {
  const store = twoMemberStore({
    stage: { booth: 'W1', title: 'Wordle', game: 'wordle', letters: 5 },
  });
  store.booths.W1 = { id: 'W1', game: 'wordle', title: 'Wordle', letters: 5 };

  const first = startLobbyStage(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    gameState: {},
  });
  const firstAnswer = first.lobby.game.state.answer;
  store.lobbies.ABC123.game = null;

  const second = startLobbyStage(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    gameState: {},
  });

  assert.equal(second.error, undefined);
  assert.notEqual(second.lobby.game.state.answer, firstAnswer);
});

test('an idle leader hands leadership to an active member', () => {
  const store = twoMemberStore({ turnIndex: 0 });
  const lobby = store.lobbies.ABC123;
  lobby.members[0].lastSeen = new Date(Date.now() - 3 * 60 * 1000).toISOString();
  lobby.members[1].lastSeen = new Date().toISOString();

  assert.equal(promoteIdleLeader(lobby), true);
  assert.equal(lobby.leaderId, 'P-two');
  assert.equal(lobby.version, 2);
});

test('an active leader is not promoted', () => {
  const store = twoMemberStore({ turnIndex: 0 });
  const lobby = store.lobbies.ABC123;
  lobby.members[0].lastSeen = new Date().toISOString();
  lobby.members[1].lastSeen = new Date().toISOString();

  assert.equal(promoteIdleLeader(lobby), false);
  assert.equal(lobby.leaderId, 'P-leader');
});

test('a Wordle first turn gets 33 seconds and a later turn 30', () => {
  const state = createPartyState('wordle', {});
  const store = twoMemberStore({
    turnIndex: 0,
    stage: { booth: 'W1', title: 'Wordle', game: 'wordle', letters: 5 },
  });
  store.booths.W1 = { id: 'W1', game: 'wordle', title: 'Wordle', letters: 5 };

  const before = Date.now();
  const started = startLobbyStage(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    gameState: {},
  });
  const firstDeadline = started.lobby.game.deadline - before;
  assert.ok(firstDeadline >= 32900 && firstDeadline < 34300, `first ${firstDeadline}ms`);

  store.lobbies.ABC123.game.state = state;
  store.lobbies.ABC123.game.deadline = Date.now() + 30000;

  const guess = state.answer === 'crane' ? 'crate' : 'crane';
  const moveBefore = Date.now();
  const moved = moveLobbyGame(store, {
    code: 'ABC123',
    playerId: 'P-leader',
    version: store.lobbies.ABC123.game.version,
    move: { type: 'guess', word: guess },
    status: 'playing',
    tries: 1,
  });

  assert.equal(moved.error, undefined);
  const nextDeadline = moved.lobby.game.deadline - moveBefore;
  assert.ok(nextDeadline >= 29900 && nextDeadline < 31300, `next ${nextDeadline}ms`);
});

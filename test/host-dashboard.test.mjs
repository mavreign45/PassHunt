import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildDashboard, createStore } = await import('../worker/engine.js');

function makeStore() {
  const store = createStore();
  const timestamp = new Date().toISOString();
  const members = [
    { playerId: 'P-alex', name: 'Alex', joinedAt: timestamp },
    { playerId: 'P-casey', name: 'Casey', joinedAt: timestamp },
  ];

  store.players['P-alex'] = {
    id: 'P-alex',
    name: 'Alex',
    createdAt: timestamp,
    lastSeen: timestamp,
  };
  store.players['P-casey'] = {
    id: 'P-casey',
    name: 'Casey',
    createdAt: timestamp,
    lastSeen: timestamp,
  };
  store.lobbies.ABC123 = {
    code: 'ABC123',
    name: 'Night Owls',
    status: 'active',
    version: 2,
    createdAt: timestamp,
    updatedAt: timestamp,
    leaderId: 'P-alex',
    members: [members[0]],
    turnIndex: 0,
    stage: null,
    game: null,
    collected: [
      {
        booth: 'W1',
        title: 'Booth 1',
        code: 'CRANE',
        completedBy: 'P-alex',
        completedByName: 'Alex',
        completedAt: timestamp,
      },
    ],
  };
  store.lobbies.DEF456 = {
    code: 'DEF456',
    name: 'Day Foxes',
    status: 'complete',
    version: 9,
    createdAt: timestamp,
    updatedAt: timestamp,
    completedAt: timestamp,
    leaderId: 'P-casey',
    members,
    turnIndex: 0,
    stage: null,
    game: null,
    collected: ['CRANE', 'APPLE', 'GRAPE', 'SLATE', 'STONE'].map((code, index) => ({
      booth: `W${index + 1}`,
      title: `Booth ${index + 1}`,
      code,
      completedBy: 'P-casey',
      completedByName: 'Casey',
      completedAt: timestamp,
    })),
  };

  return store;
}

test('host dashboard exposes party members and collected word details', () => {
  const dashboard = buildDashboard(makeStore(), {
    SUPABASE_URL: 'https://example.supabase.co',
  });
  const active = dashboard.lobbies.find((lobby) => lobby.code === 'ABC123');
  const complete = dashboard.partyCompletions.find((party) => party.code === 'DEF456');

  assert.deepEqual(active.memberNames, ['Alex']);
  assert.equal(active.collectedEntries.length, 1);
  assert.equal(active.collectedEntries[0].code, 'CRANE');
  assert.equal(active.collectedEntries[0].completedByName, 'Alex');

  assert.deepEqual(complete.memberNames, ['Alex', 'Casey']);
  assert.equal(complete.collectedEntries.length, 5);
  assert.deepEqual(complete.words, ['CRANE', 'APPLE', 'GRAPE', 'SLATE', 'STONE']);
  assert.equal(dashboard.totals.partyPlayers, 2);
});

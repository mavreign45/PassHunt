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
  constructor() {
    this.children = [];
    this.dataset = {};
    this.classList = new FakeClassList();
    this.attributes = {};
    this.style = { setProperty() {} };
    this.textContent = '';
    this.value = '';
    this.disabled = false;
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
  querySelectorAll(selector) {
    if (!selector.includes('data-lingo-choice')) {
      return [];
    }

    return this.children.filter((child) => child.dataset.lingoChoice !== undefined);
  }
  closest() {
    return null;
  }
  contains() {
    return true;
  }
  focus() {}
  blur() {}
}

const elements = new Map();
const MISSING = new Set(['#clownfish-water']);

globalThis.document = {
  querySelector(selector) {
    if (MISSING.has(selector)) {
      return null;
    }

    if (!elements.has(selector)) {
      elements.set(selector, new FakeElement());
    }

    return elements.get(selector);
  },
  querySelectorAll: () => [],
  createElement: () => new FakeElement(),
};

globalThis.window = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id),
};

const { ClownfishGame } = await import('../js/clownfish.js');
const { LingoGame } = await import('../js/lingo.js');
const { CLOWNFISH_QUESTIONS } = await import('../js/clownfish-questions.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const noopEvent = { preventDefault() {} };

function deckOf(count) {
  return CLOWNFISH_QUESTIONS.slice(0, count).map((question) => ({ ...question }));
}

function mountFish() {
  elements.clear();
  return new ClownfishGame({ onFinish: () => {} });
}

function mountLingo() {
  elements.clear();
  const finished = [];
  const game = new LingoGame({ onFinish: (outcome) => finished.push(outcome) });
  return { game, finished };
}

function wrongIndex(question) {
  return question.choices.findIndex((choice) => choice !== question.answer);
}

function rightIndex(question) {
  return question.choices.findIndex((choice) => choice === question.answer);
}

test('fish: a party answer is sent to the server and judged there', async () => {
  const game = mountFish();
  const moves = [];
  const deck = deckOf(3);

  game.startParty(
    { deck, questionIndex: 0, points: 0, status: 'playing' },
    { canPlay: true, onMove: (move) => moves.push(move), remainingMs: 15000 },
  );
  game.input.value = 'not the answer';
  game.handleSubmit(noopEvent);

  assert.equal(moves.length, 1);
  assert.equal(moves[0].move.type, 'answer');
  assert.equal(moves[0].move.value, 'not the answer');
  assert.equal(game.partyCanPlay, false);

  game.applyPartyState(
    { deck, questionIndex: 0, points: 0, status: 'playing' },
    { canPlay: true, remainingMs: 15000 },
  );
  assert.equal(game.partyCanPlay, false, 'a stale poll cannot reopen the answered turn');
  game.deactivate();
});

test('fish: every player sees the reveal before the next question', async () => {
  const deck = deckOf(3);
  const game = mountFish();
  game.startParty(
    { deck, questionIndex: 0, points: 0, status: 'playing' },
    { canPlay: false, remainingMs: 15000 },
  );

  game.applyPartyState(
    {
      deck,
      questionIndex: 1,
      points: 0,
      status: 'playing',
      reveal: {
        prompt: deck[0].prompt,
        typed: 'nope',
        answer: deck[0].answer,
        correct: false,
        message: `Not quite — ${deck[0].answer}.`,
        state: 'wrong',
      },
    },
    { canPlay: false, remainingMs: 14000 },
  );

  assert.equal(game.input.value, 'nope');
  assert.equal(game.input.classList.contains('is-wrong'), true);
  assert.match(game.message.textContent, new RegExp(deck[0].answer));

  await sleep(1500);
  assert.equal(game.input.value, '');
  assert.equal(game.question.textContent, deck[1].prompt);
  game.deactivate();
});

test('fish: only the player whose move won sees the treasure swim', async () => {
  const deck = deckOf(3);
  const wonState = {
    deck,
    questionIndex: 0,
    points: 5,
    status: 'won',
    reveal: {
      prompt: deck[0].prompt,
      typed: deck[0].answer,
      answer: deck[0].answer,
      correct: true,
      message: 'Correct',
      state: 'correct',
    },
  };

  const completer = mountFish();
  let completerSwims = 0;
  completer.celebrateTreasure = () => {
    completerSwims += 1;
    return Promise.resolve();
  };
  completer.startParty(
    { deck, questionIndex: 0, points: 4, status: 'playing' },
    { canPlay: true, onMove: () => {}, remainingMs: 15000 },
  );
  completer.input.value = deck[0].answer;
  completer.handleSubmit(noopEvent);
  assert.equal(completerSwims, 0, 'the swim waits for the server result');
  completer.applyPartyState(wonState, { canPlay: false, remainingMs: null });
  assert.equal(completerSwims, 1);

  const spectator = mountFish();
  let spectatorSwims = 0;
  spectator.celebrateTreasure = () => {
    spectatorSwims += 1;
    return Promise.resolve();
  };
  spectator.startParty(
    { deck, questionIndex: 0, points: 4, status: 'playing' },
    { canPlay: false, remainingMs: 15000 },
  );
  spectator.applyPartyState(wonState, { canPlay: false, remainingMs: null });
  assert.equal(spectatorSwims, 0);
  assert.equal(spectator.won, true);
  completer.deactivate();
  spectator.deactivate();
});

test('fish: the shared countdown running out sends a timeout move', async () => {
  const game = mountFish();
  const moves = [];
  const deck = deckOf(3);

  game.startParty(
    { deck, questionIndex: 1, points: 2, status: 'playing' },
    { canPlay: true, onMove: (move) => moves.push(move), remainingMs: 0 },
  );
  await sleep(350);

  assert.equal(moves.length, 1);
  assert.equal(moves[0].move.type, 'timeout');
  assert.equal(moves[0].status, 'playing');
  game.deactivate();
});

test('lingo: a wrong answer costs one point and the run keeps going', async () => {
  const { game, finished } = mountLingo();
  game.start();

  game.answer(rightIndex(game.current));
  assert.equal(game.points, 1);

  await sleep(1500);
  game.answer(wrongIndex(game.current));
  assert.equal(game.points, 0);
  assert.equal(game.isPlaying, true);

  await sleep(1500);
  game.answer(wrongIndex(game.current));
  assert.equal(game.points, 0, 'points never go below zero');
  assert.equal(game.isPlaying, true);
  assert.deepEqual(finished, []);
  game.deactivate();
});

test('lingo: reaching ten points clears the run', async () => {
  const { game, finished } = mountLingo();
  game.start();
  game.points = 9;
  game.updateProgress();

  game.answer(rightIndex(game.current));
  await sleep(20);

  assert.equal(game.won, true);
  assert.equal(finished.length, 1);
  assert.equal(finished[0].won, true);
  game.deactivate();
});

test('lingo: a party choice is sent to the server for judging', async () => {
  const { game } = mountLingo();
  const moves = [];
  const deck = game.buildDeck();

  game.startParty(
    { deck, questionIndex: 0, points: 3, status: 'playing' },
    { canPlay: true, onMove: (move) => moves.push(move) },
  );
  const index = wrongIndex(game.current);
  game.answer(index);

  assert.equal(moves.length, 1);
  assert.equal(moves[0].move.type, 'choice');
  assert.equal(moves[0].move.index, index);
  assert.equal(game.partyCanPlay, false);
  game.deactivate();
});

test('lingo: the server reveal shows before the next question', async () => {
  const { game } = mountLingo();
  const deck = game.buildDeck();

  game.startParty(
    { deck, questionIndex: 0, points: 3, status: 'playing' },
    { canPlay: true, onMove: () => {} },
  );
  game.answer(wrongIndex(game.current));

  game.applyPartyState(
    {
      deck,
      questionIndex: 1,
      points: 2,
      status: 'playing',
      reveal: {
        questionIndex: 0,
        prompt: deck[0].prompt,
        category: deck[0].category,
        choices: deck[0].choices,
        index: wrongIndex(deck[0]),
        correctIndex: rightIndex(deck[0]),
        answer: deck[0].answer,
        correct: false,
        message: `Not quite — the answer was “${deck[0].answer}”. One point lost.`,
        state: 'wrong',
      },
    },
    { canPlay: true },
  );

  assert.match(game.feedback.textContent, /One point lost/);
  await sleep(1500);
  assert.equal(game.prompt.textContent, deck[1].prompt);
  game.deactivate();
});

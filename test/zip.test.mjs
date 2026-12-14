import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createZipPuzzle, ZipGame } = await import('../js/zip.js');

const SIZE = 5;
const CELL_COUNT = SIZE * SIZE;

function isAdjacent(first, second) {
  return (
    Math.abs(Math.floor(first / SIZE) - Math.floor(second / SIZE)) +
      Math.abs((first % SIZE) - (second % SIZE)) ===
    1
  );
}

test('zip solutions cover the grid with one continuous path', () => {
  const cases = [
    ['CRANE', 'W1'],
    ['TIGER', 'W2'],
    ['GARDEN', 'W3'],
    ['PUZZLE', 'W4'],
  ];

  for (const [word, booth] of cases) {
    const puzzle = createZipPuzzle(word, booth);
    const path = puzzle.solutionPath;

    assert.equal(path.length, CELL_COUNT, `${word} should visit every cell`);
    assert.equal(new Set(path).size, CELL_COUNT, `${word} should not revisit cells`);
    assert.equal(puzzle.startCell, path[0], `${word} should start at the first cell`);

    for (let index = 1; index < path.length; index += 1) {
      assert.equal(
        isAdjacent(path[index - 1], path[index]),
        true,
        `${word} has a jump between path cells`,
      );
    }

    const letters = puzzle.checkpointIndexes
      .map((pathIndex) => puzzle.checkpoints.get(path[pathIndex]).letter)
      .join('');

    assert.equal(letters, word, `${word} checkpoints should spell the word`);
  }
});

test('zip party turns unlock the previous endpoint so a correction can pass', () => {
  const puzzle = createZipPuzzle('CRANE', 'W1');
  const path = puzzle.solutionPath.slice(0, puzzle.checkpointIndexes[2] + 1);
  const game = {
    path,
    partyEmitted: true,
    partyMoved: true,
    partyCheckpointsAtStart: new Set(),
    puzzle,
  };

  ZipGame.prototype.beginPartyTurn.call(game);

  const start = path[0];
  const intermediate = path[puzzle.checkpointIndexes[1]];
  const previousEndpoint = path[path.length - 1];

  assert.equal(game.partyEmitted, false);
  assert.equal(game.partyMoved, false);
  assert.ok(game.partyCheckpointsAtStart.has(start));
  assert.ok(game.partyCheckpointsAtStart.has(intermediate));
  assert.equal(game.partyCheckpointsAtStart.has(previousEndpoint), false);
  assert.equal(ZipGame.prototype.reachedNewCheckpoint.call(game), true);
});

test('zip puzzles are deterministic per booth and word', () => {
  const first = createZipPuzzle('CRANE', 'W1');
  const second = createZipPuzzle('CRANE', 'W1');

  assert.deepEqual(first.solutionPath, second.solutionPath);
  assert.deepEqual([...first.checkpoints.entries()], [...second.checkpoints.entries()]);
});

test('zip puzzle layouts vary across booths and words', () => {
  const boothPaths = new Set();

  for (let booth = 1; booth <= 20; booth += 1) {
    boothPaths.add(createZipPuzzle('CRANE', `W${booth}`).solutionPath.join(','));
  }

  assert.ok(
    boothPaths.size >= 15,
    `expected varied booth layouts, got ${boothPaths.size} unique paths`,
  );

  const wordPaths = new Set(
    ['CRANE', 'TIGER', 'RIVER', 'PLANT', 'STONE'].map((word) =>
      createZipPuzzle(word, 'W1').solutionPath.join(','),
    ),
  );

  assert.ok(
    wordPaths.size >= 4,
    `expected varied word layouts, got ${wordPaths.size} unique paths`,
  );
});

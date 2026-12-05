import { CROSSWORD_CLUES } from './crossword-questions.js';

// The layout is built on a padded canvas, then cropped to its white cells.
const CANVAS_SIZE = 8;
const MIN_WORDS = 4;
const TARGET_WORDS = 5;
const MAX_LAYOUT_ATTEMPTS = 90;
const MIN_WORD_LENGTH = 3;
const MAX_WORD_LENGTH = 6;
const DIRECTIONS = Object.freeze({
  across: { row: 0, column: 1 },
  down: { row: 1, column: 0 },
});

const FALLBACK_WORDS = Object.freeze([
  { answer: 'MARS', category: 'SCIENCE', clue: 'Which planet is known as the Red Planet?' },
  { answer: 'PEN', category: 'GENERAL', clue: 'What do you write with?' },
  { answer: 'MAP', category: 'RIDDLE', clue: 'What has cities but no houses, and rivers but no water?' },
  { answer: 'ROPE', category: 'GENERAL', clue: 'What strong cord is used for tying or climbing?' },
  { answer: 'NET', category: 'GENERAL', clue: 'What mesh is used to catch fish?' },
]);

const FALLBACK_PLACEMENTS = Object.freeze([
  { answer: 'MARS', direction: 'across', row: 0, column: 0 },
  { answer: 'PEN', direction: 'across', row: 2, column: 2 },
  { answer: 'MAP', direction: 'down', row: 0, column: 0 },
  { answer: 'ROPE', direction: 'down', row: 0, column: 2 },
  { answer: 'NET', direction: 'down', row: 2, column: 4 },
]);

/**
 * Builds a fresh interlocking crossword puzzle.
 *
 * The returned puzzle is already cropped and numbered:
 * - `grid` contains uppercase letters and `null` for blocked cells
 * - `numbers` contains clue numbers and `null` for cells without a number
 * - `slots` contains every across/down answer with its clue and cell list
 *
 * The function always returns a valid puzzle: if random construction fails,
 * a known-good fallback is used.
 */
export function createCrosswordPuzzle({
  random = Math.random,
  clues = CROSSWORD_CLUES,
  words = TARGET_WORDS,
} = {}) {
  const bank = normalizeBank(clues);
  const target = clampWordCount(words);

  if (bank.length >= MIN_WORDS) {
    let best = null;

    for (let attempt = 0; attempt < MAX_LAYOUT_ATTEMPTS; attempt += 1) {
      const layout = buildLayout(bank, random, target);

      if (!layout || !validateLayout(layout.grid, layout.placements)) {
        continue;
      }

      if (!best || layout.placements.length > best.placements.length) {
        best = layout;
      }

      if (layout.placements.length >= target) {
        break;
      }
    }

    if (best) {
      return finalizePuzzle(best, bank);
    }
  }

  return createFallbackCrosswordPuzzle();
}

export function createFallbackCrosswordPuzzle() {
  const grid = createEmptyGrid(CANVAS_SIZE);
  const placements = [];
  const bank = normalizeBank(FALLBACK_WORDS);

  for (const fallback of FALLBACK_PLACEMENTS) {
    const word = bank.find((entry) => entry.answer === fallback.answer);

    if (!word) {
      continue;
    }

    const cells = [];

    for (let index = 0; index < word.answer.length; index += 1) {
      const row = fallback.row + DIRECTIONS[fallback.direction].row * index;
      const column = fallback.column + DIRECTIONS[fallback.direction].column * index;
      grid[row][column] = word.answer[index];
      cells.push({ row, column });
    }

    placements.push({
      ...word,
      direction: fallback.direction,
      row: fallback.row,
      column: fallback.column,
      cells,
    });
  }

  return finalizePuzzle({ grid, placements }, bank, false);
}

/**
 * Checks a completed puzzle object for malformed coordinates, broken runs,
 * duplicate answers, and missing clue links. Used by the game at runtime, and
 * by the test script while tuning the generator.
 */
export function validateCrosswordPuzzle(puzzle) {
  if (!puzzle || !Number.isInteger(puzzle.rows) || !Number.isInteger(puzzle.cols)) {
    return false;
  }

  const { rows, cols, grid, numbers, slots } = puzzle;

  if (
    rows < MIN_WORD_LENGTH ||
    cols < MIN_WORD_LENGTH ||
    !Array.isArray(grid) ||
    grid.length !== rows ||
    !Array.isArray(numbers) ||
    numbers.length !== rows ||
    !Array.isArray(slots) ||
    slots.length < 2
  ) {
    return false;
  }

  for (let row = 0; row < rows; row += 1) {
    if (
      !Array.isArray(grid[row]) ||
      grid[row].length !== cols ||
      !Array.isArray(numbers[row]) ||
      numbers[row].length !== cols
    ) {
      return false;
    }

    for (let column = 0; column < cols; column += 1) {
      const letter = grid[row][column];

      if (letter !== null && !/^[A-Z]$/.test(letter)) {
        return false;
      }
    }
  }

  const answers = new Set();
  const covered = new Set();
  const starts = new Map();
  let acrossCount = 0;
  let downCount = 0;

  for (const slot of slots) {
    if (
      !slot ||
      (slot.direction !== 'across' && slot.direction !== 'down') ||
      !Number.isInteger(slot.number) ||
      slot.number < 1 ||
      !/^[A-Z]{3,6}$/.test(slot.answer) ||
      typeof slot.clue !== 'string' ||
      !slot.clue ||
      !Array.isArray(slot.cells) ||
      slot.cells.length !== slot.answer.length
    ) {
      return false;
    }

    if (answers.has(slot.answer)) {
      return false;
    }

    answers.add(slot.answer);

    if (slot.direction === 'across') {
      acrossCount += 1;
    } else {
      downCount += 1;
    }

    const startKey = `${slot.direction}:${slot.row}:${slot.column}`;
    if (starts.has(startKey)) {
      return false;
    }
    starts.set(startKey, slot);

    for (const [index, cell] of slot.cells.entries()) {
      if (
        !cell ||
        !Number.isInteger(cell.row) ||
        !Number.isInteger(cell.column) ||
        cell.row < 0 ||
        cell.row >= rows ||
        cell.column < 0 ||
        cell.column >= cols
      ) {
        return false;
      }

      if (grid[cell.row][cell.column] !== slot.answer[index]) {
        return false;
      }

      const expectedRow =
        slot.direction === 'across' ? slot.row : slot.row + index;
      const expectedColumn =
        slot.direction === 'across' ? slot.column + index : slot.column;

      if (cell.row !== expectedRow || cell.column !== expectedColumn) {
        return false;
      }

      covered.add(`${cell.row}:${cell.column}`);
    }

    if (numbers[slot.row][slot.column] !== slot.number) {
      return false;
    }
  }

  if (acrossCount < 1 || downCount < 1) {
    return false;
  }

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < cols; column += 1) {
      if (grid[row][column] && !covered.has(`${row}:${column}`)) {
        return false;
      }
    }
  }

  return true;
}

export function crosswordSignature(puzzle) {
  if (!puzzle?.slots?.length) {
    return '';
  }

  return puzzle.slots
    .map((slot) => slot.answer)
    .sort()
    .join('-');
}

function buildLayout(bank, random, target) {
  const grid = createEmptyGrid(CANVAS_SIZE);
  const placements = [];
  const used = new Set();
  const pool = shuffle(bank, random);
  const firstCandidates = pool.filter(
    (word) => word.answer.length >= 4 && word.answer.length <= MAX_WORD_LENGTH,
  );

  if (!firstCandidates.length) {
    return null;
  }

  const first = firstCandidates[Math.floor(random() * firstCandidates.length)];
  const firstRow = 1 + Math.floor(random() * (CANVAS_SIZE - 2));
  const firstColumn =
    1 + Math.floor(random() * (CANVAS_SIZE - first.answer.length - 1));
  const firstPlacement = {
    ...first,
    direction: 'across',
    row: firstRow,
    column: firstColumn,
    cells: buildCells(first.answer, 'across', firstRow, firstColumn),
  };

  writePlacement(grid, firstPlacement);
  placements.push(firstPlacement);
  used.add(first.answer);

  while (placements.length < target) {
    const candidates = shuffle(
      pool.filter((word) => !used.has(word.answer)),
      random,
    );
    let chosen = null;

    for (const word of candidates) {
      const options = findPlacements(grid, word.answer);

      if (options.length) {
        const placement = pickPlacement(options, grid, random);
        chosen = {
          ...word,
          direction: placement.direction,
          row: placement.row,
          column: placement.column,
          cells: placement.cells,
        };
        break;
      }
    }

    if (!chosen) {
      break;
    }

    writePlacement(grid, chosen);
    placements.push(chosen);
    used.add(chosen.answer);
  }

  if (placements.length < MIN_WORDS) {
    return null;
  }

  return { grid, placements };
}

function findPlacements(grid, answer) {
  const placements = [];

  for (const direction of ['across', 'down']) {
    for (let row = 0; row < CANVAS_SIZE; row += 1) {
      for (let column = 0; column < CANVAS_SIZE; column += 1) {
        const placement = fitPlacement(grid, answer, direction, row, column);

        if (placement) {
          placements.push(placement);
        }
      }
    }
  }

  return placements;
}

function fitPlacement(grid, answer, direction, row, column) {
  const delta = DIRECTIONS[direction];
  const endRow = row + delta.row * (answer.length - 1);
  const endColumn = column + delta.column * (answer.length - 1);

  if (
    row < 0 ||
    column < 0 ||
    endRow >= CANVAS_SIZE ||
    endColumn >= CANVAS_SIZE
  ) {
    return null;
  }

  const beforeRow = row - delta.row;
  const beforeColumn = column - delta.column;
  const afterRow = endRow + delta.row;
  const afterColumn = endColumn + delta.column;

  if (inside(beforeRow, beforeColumn) && grid[beforeRow][beforeColumn]) {
    return null;
  }

  if (inside(afterRow, afterColumn) && grid[afterRow][afterColumn]) {
    return null;
  }

  const cells = [];
  let intersections = 0;

  for (let index = 0; index < answer.length; index += 1) {
    const currentRow = row + delta.row * index;
    const currentColumn = column + delta.column * index;
    const existing = grid[currentRow][currentColumn];

    if (existing) {
      if (existing !== answer[index] || touchesSameDirection(grid, direction, currentRow, currentColumn)) {
        return null;
      }

      intersections += 1;
    } else if (touchesPerpendicular(grid, direction, currentRow, currentColumn)) {
      // A new letter may not run directly alongside an existing parallel word.
      return null;
    }

    cells.push({ row: currentRow, column: currentColumn });
  }

  if (intersections < 1) {
    return null;
  }

  return { direction, row, column, cells, intersections };
}

function touchesSameDirection(grid, direction, row, column) {
  if (direction === 'across') {
    return Boolean(
      (inside(row, column - 1) && grid[row][column - 1]) ||
        (inside(row, column + 1) && grid[row][column + 1]),
    );
  }

  return Boolean(
    (inside(row - 1, column) && grid[row - 1][column]) ||
      (inside(row + 1, column) && grid[row + 1][column]),
  );
}

function touchesPerpendicular(grid, direction, row, column) {
  if (direction === 'across') {
    return Boolean(
      (inside(row - 1, column) && grid[row - 1][column]) ||
        (inside(row + 1, column) && grid[row + 1][column]),
    );
  }

  return Boolean(
    (inside(row, column - 1) && grid[row][column - 1]) ||
      (inside(row, column + 1) && grid[row][column + 1]),
  );
}

function pickPlacement(options, grid, random) {
  let best = options[0];
  let bestScore = -Infinity;

  for (const option of options) {
    const bounds = boundsWithPlacement(grid, option.cells);
    const area = (bounds.maxRow - bounds.minRow + 1) * (bounds.maxColumn - bounds.minColumn + 1);
    const score = option.intersections * 30 - area + random() * 2;

    if (score > bestScore) {
      best = option;
      bestScore = score;
    }
  }

  return best;
}

function boundsWithPlacement(grid, cells) {
  let minRow = CANVAS_SIZE - 1;
  let maxRow = 0;
  let minColumn = CANVAS_SIZE - 1;
  let maxColumn = 0;

  for (let row = 0; row < CANVAS_SIZE; row += 1) {
    for (let column = 0; column < CANVAS_SIZE; column += 1) {
      if (!grid[row][column]) {
        continue;
      }

      minRow = Math.min(minRow, row);
      maxRow = Math.max(maxRow, row);
      minColumn = Math.min(minColumn, column);
      maxColumn = Math.max(maxColumn, column);
    }
  }

  for (const cell of cells) {
    minRow = Math.min(minRow, cell.row);
    maxRow = Math.max(maxRow, cell.row);
    minColumn = Math.min(minColumn, cell.column);
    maxColumn = Math.max(maxColumn, cell.column);
  }

  return { minRow, maxRow, minColumn, maxColumn };
}

function writePlacement(grid, placement) {
  for (const [index, cell] of placement.cells.entries()) {
    grid[cell.row][cell.column] = placement.answer[index];
  }
}

function buildCells(answer, direction, row, column) {
  const delta = DIRECTIONS[direction];

  return Array.from({ length: answer.length }, (_, index) => ({
    row: row + delta.row * index,
    column: column + delta.column * index,
  }));
}

function validateLayout(grid, placements) {
  if (placements.length < MIN_WORDS) {
    return false;
  }

  const placementKeys = new Map();

  for (const placement of placements) {
    if (
      !/^[A-Z]{3,6}$/.test(placement.answer) ||
      !DIRECTIONS[placement.direction] ||
      placement.cells.length !== placement.answer.length
    ) {
      return false;
    }

    const key = `${placement.direction}:${placement.row}:${placement.column}`;

    if (placementKeys.has(key)) {
      return false;
    }

    placementKeys.set(key, placement);

    for (const [index, cell] of placement.cells.entries()) {
      if (grid[cell.row][cell.column] !== placement.answer[index]) {
        return false;
      }
    }
  }

  const runs = collectRuns(grid);

  if (runs.length !== placements.length) {
    return false;
  }

  for (const run of runs) {
    const key = `${run.direction}:${run.row}:${run.column}`;
    const placement = placementKeys.get(key);

    if (!placement || placement.answer !== run.text) {
      return false;
    }

    placementKeys.delete(key);
  }

  if (placementKeys.size) {
    return false;
  }

  const whiteCells = [];
  const whiteSet = new Set();

  for (let row = 0; row < CANVAS_SIZE; row += 1) {
    for (let column = 0; column < CANVAS_SIZE; column += 1) {
      if (grid[row][column]) {
        const key = `${row}:${column}`;
        whiteCells.push({ row, column });
        whiteSet.add(key);
      }
    }
  }

  const queue = [whiteCells[0]];
  const visited = new Set([`${whiteCells[0].row}:${whiteCells[0].column}`]);

  while (queue.length) {
    const current = queue.pop();

    for (const [rowDelta, columnDelta] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const row = current.row + rowDelta;
      const column = current.column + columnDelta;
      const key = `${row}:${column}`;

      if (!whiteSet.has(key) || visited.has(key)) {
        continue;
      }

      visited.add(key);
      queue.push({ row, column });
    }
  }

  return visited.size === whiteCells.length;
}

function collectRuns(grid) {
  const runs = [];

  for (let row = 0; row < CANVAS_SIZE; row += 1) {
    let column = 0;

    while (column < CANVAS_SIZE) {
      if (!grid[row][column]) {
        column += 1;
        continue;
      }

      const start = column;

      while (column < CANVAS_SIZE && grid[row][column]) {
        column += 1;
      }

      if (column - start >= 2) {
        runs.push({
          direction: 'across',
          row,
          column: start,
          text: grid[row].slice(start, column).join(''),
        });
      }
    }
  }

  for (let column = 0; column < CANVAS_SIZE; column += 1) {
    let row = 0;

    while (row < CANVAS_SIZE) {
      if (!grid[row][column]) {
        row += 1;
        continue;
      }

      const start = row;

      while (row < CANVAS_SIZE && grid[row][column]) {
        row += 1;
      }

      if (row - start >= 2) {
        let text = '';
        for (let index = start; index < row; index += 1) {
          text += grid[index][column];
        }

        runs.push({
          direction: 'down',
          row: start,
          column,
          text,
        });
      }
    }
  }

  return runs;
}

function finalizePuzzle(layout, bank, allowFallback = true) {
  const placed = layout.placements;
  let minRow = CANVAS_SIZE;
  let maxRow = 0;
  let minColumn = CANVAS_SIZE;
  let maxColumn = 0;

  for (const placement of placed) {
    for (const cell of placement.cells) {
      minRow = Math.min(minRow, cell.row);
      maxRow = Math.max(maxRow, cell.row);
      minColumn = Math.min(minColumn, cell.column);
      maxColumn = Math.max(maxColumn, cell.column);
    }
  }

  const rows = maxRow - minRow + 1;
  const cols = maxColumn - minColumn + 1;
  const grid = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, column) => {
      const letter = layout.grid[minRow + row]?.[minColumn + column];
      return letter || null;
    }),
  );
  const numbers = Array.from({ length: rows }, () => Array(cols).fill(null));
  const starts = new Map();
  let nextNumber = 0;

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < cols; column += 1) {
      if (!grid[row][column]) {
        continue;
      }

      const startsAcross = !hasLetter(grid, row, column - 1) && hasLetter(grid, row, column + 1);
      const startsDown = !hasLetter(grid, row - 1, column) && hasLetter(grid, row + 1, column);

      if (!startsAcross && !startsDown) {
        continue;
      }

      nextNumber += 1;
      numbers[row][column] = nextNumber;

      if (startsAcross) {
        starts.set(`across:${row}:${column}`, nextNumber);
      }

      if (startsDown) {
        starts.set(`down:${row}:${column}`, nextNumber);
      }
    }
  }

  const bankByAnswer = new Map(bank.map((entry) => [entry.answer, entry]));
  const slots = [];

  for (const placement of placed) {
    const row = placement.row - minRow;
    const column = placement.column - minColumn;
    const number = starts.get(`${placement.direction}:${row}:${column}`);
    const entry = bankByAnswer.get(placement.answer);

    if (!number || !entry) {
      continue;
    }

    slots.push({
      direction: placement.direction,
      number,
      row,
      column,
      length: placement.answer.length,
      answer: placement.answer,
      clue: entry.clue,
      category: entry.category,
      cells: placement.cells.map((cell) => ({
        row: cell.row - minRow,
        column: cell.column - minColumn,
      })),
    });
  }

  slots.sort((left, right) => {
    if (left.number !== right.number) {
      return left.number - right.number;
    }

    return left.direction === 'across' ? -1 : 1;
  });

  const puzzle = {
    rows,
    cols,
    grid,
    numbers,
    slots,
    signature: slots
      .map((slot) => slot.answer)
      .sort()
      .join('-'),
  };

  if (validateCrosswordPuzzle(puzzle)) {
    return puzzle;
  }

  return allowFallback ? createFallbackCrosswordPuzzle() : puzzle;
}

function hasLetter(grid, row, column) {
  return Boolean(
    row >= 0 &&
      row < grid.length &&
      column >= 0 &&
      column < grid[row].length &&
      grid[row][column],
  );
}

function createEmptyGrid(size) {
  return Array.from({ length: size }, () => Array(size).fill(null));
}

function normalizeBank(clues) {
  const seen = new Set();
  const bank = [];

  for (const raw of Array.isArray(clues) ? clues : []) {
    const answer = String(raw?.answer ?? '').trim().toUpperCase();
    const clue = String(raw?.clue ?? '').trim();
    const category = String(raw?.category ?? 'GENERAL').trim().toUpperCase() || 'GENERAL';

    if (
      !/^[A-Z]{3,6}$/.test(answer) ||
      !clue ||
      seen.has(answer) ||
      answer.length < MIN_WORD_LENGTH ||
      answer.length > MAX_WORD_LENGTH
    ) {
      continue;
    }

    seen.add(answer);
    bank.push({ answer, clue, category });
  }

  return bank;
}

function clampWordCount(value) {
  const count = Number(value);
  return Number.isInteger(count) ? Math.min(6, Math.max(MIN_WORDS, count)) : TARGET_WORDS;
}

function inside(row, column) {
  return row >= 0 && row < CANVAS_SIZE && column >= 0 && column < CANVAS_SIZE;
}

function shuffle(values, random) {
  const copy = values.slice();

  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }

  return copy;
}

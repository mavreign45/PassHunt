export const SUDOKU_SIZE = 9;
export const SUDOKU_BOX_ROWS = 3;
export const SUDOKU_BOX_COLS = 3;
export const SUDOKU_CLUES = 38;

export function createEmptyBoard() {
  return Array.from({ length: SUDOKU_SIZE }, () => Array(SUDOKU_SIZE).fill(0));
}

export function isSafePlacement(board, row, column, value) {
  for (let index = 0; index < SUDOKU_SIZE; index += 1) {
    if (board[row][index] === value || board[index][column] === value) {
      return false;
    }
  }

  const boxRow = Math.floor(row / SUDOKU_BOX_ROWS) * SUDOKU_BOX_ROWS;
  const boxColumn = Math.floor(column / SUDOKU_BOX_COLS) * SUDOKU_BOX_COLS;

  for (let rowIndex = boxRow; rowIndex < boxRow + SUDOKU_BOX_ROWS; rowIndex += 1) {
    for (
      let columnIndex = boxColumn;
      columnIndex < boxColumn + SUDOKU_BOX_COLS;
      columnIndex += 1
    ) {
      if (board[rowIndex][columnIndex] === value) {
        return false;
      }
    }
  }

  return true;
}

export function createSudokuPuzzle({ clues = SUDOKU_CLUES, random = Math.random } = {}) {
  const solution = createSolution(random);
  const puzzle = solution.map((row) => row.slice());
  const targetClues = Math.min(
    SUDOKU_SIZE * SUDOKU_SIZE,
    Math.max(28, Number(clues) || SUDOKU_CLUES),
  );
  const positions = shuffle([...Array(SUDOKU_SIZE * SUDOKU_SIZE).keys()], random);
  let remainingToRemove = SUDOKU_SIZE * SUDOKU_SIZE - targetClues;

  for (const position of positions) {
    if (remainingToRemove <= 0) {
      break;
    }

    const row = Math.floor(position / SUDOKU_SIZE);
    const column = position % SUDOKU_SIZE;
    const backup = puzzle[row][column];

    if (!backup) {
      continue;
    }

    puzzle[row][column] = 0;

    if (countSolutions(puzzle, 2) === 1) {
      remainingToRemove -= 1;
    } else {
      puzzle[row][column] = backup;
    }
  }

  return {
    puzzle,
    solution,
    clues: puzzle.flat().filter(Boolean).length,
  };
}

export function isValidBoard(board) {
  if (!Array.isArray(board) || board.length !== SUDOKU_SIZE) {
    return false;
  }

  const expected = '123456789';

  for (let row = 0; row < SUDOKU_SIZE; row += 1) {
    if (!Array.isArray(board[row]) || board[row].length !== SUDOKU_SIZE) {
      return false;
    }

    if ([...board[row]].sort().join('') !== expected) {
      return false;
    }
  }

  for (let column = 0; column < SUDOKU_SIZE; column += 1) {
    const values = [];

    for (let row = 0; row < SUDOKU_SIZE; row += 1) {
      values.push(board[row][column]);
    }

    if (values.sort().join('') !== expected) {
      return false;
    }
  }

  for (let boxRow = 0; boxRow < SUDOKU_SIZE; boxRow += SUDOKU_BOX_ROWS) {
    for (let boxColumn = 0; boxColumn < SUDOKU_SIZE; boxColumn += SUDOKU_BOX_COLS) {
      const values = [];

      for (let row = 0; row < SUDOKU_BOX_ROWS; row += 1) {
        for (let column = 0; column < SUDOKU_BOX_COLS; column += 1) {
          values.push(board[boxRow + row][boxColumn + column]);
        }
      }

      if (values.sort().join('') !== expected) {
        return false;
      }
    }
  }

  return true;
}

export function isValidSolution(puzzle, solution) {
  if (!isValidBoard(solution) || !Array.isArray(puzzle) || puzzle.length !== SUDOKU_SIZE) {
    return false;
  }

  for (let row = 0; row < SUDOKU_SIZE; row += 1) {
    if (!Array.isArray(puzzle[row]) || puzzle[row].length !== SUDOKU_SIZE) {
      return false;
    }

    for (let column = 0; column < SUDOKU_SIZE; column += 1) {
      if (puzzle[row][column] && puzzle[row][column] !== solution[row][column]) {
        return false;
      }
    }
  }

  return true;
}

export function countSolutions(board, limit = 2) {
  const working = board.map((row) => row.slice());
  let count = 0;

  const search = () => {
    if (count >= limit) {
      return;
    }

    const next = findBestEmpty(working);

    if (!next) {
      count += 1;
      return;
    }

    for (const value of next.candidates) {
      working[next.row][next.column] = value;
      search();
      working[next.row][next.column] = 0;

      if (count >= limit) {
        return;
      }
    }
  };

  search();
  return count;
}

function createSolution(random) {
  const base = Array.from({ length: SUDOKU_SIZE }, (_, row) =>
    Array.from(
      { length: SUDOKU_SIZE },
      (_, column) => ((row * SUDOKU_BOX_ROWS + Math.floor(row / SUDOKU_BOX_ROWS) + column) % SUDOKU_SIZE) + 1,
    ),
  );
  const digitMap = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], random);
  const bands = shuffle([0, 1, 2], random).map((band) =>
    shuffle([0, 1, 2], random).map((offset) => band * 3 + offset),
  );
  const stacks = shuffle([0, 1, 2], random).map((stack) =>
    shuffle([0, 1, 2], random).map((offset) => stack * 3 + offset),
  );
  const rows = bands.flat();
  const columns = stacks.flat();

  return rows.map((row) =>
    columns.map((column) => digitMap[base[row][column] - 1]),
  );
}

function findBestEmpty(board) {
  let best = null;

  for (let row = 0; row < SUDOKU_SIZE; row += 1) {
    for (let column = 0; column < SUDOKU_SIZE; column += 1) {
      if (board[row][column] !== 0) {
        continue;
      }

      const candidates = [];

      for (let value = 1; value <= SUDOKU_SIZE; value += 1) {
        if (isSafePlacement(board, row, column, value)) {
          candidates.push(value);
        }
      }

      if (candidates.length === 0) {
        return { row, column, candidates };
      }

      if (!best || candidates.length < best.candidates.length) {
        best = { row, column, candidates };
      }
    }
  }

  return best;
}

function shuffle(values, random) {
  const next = values.slice();

  for (let index = next.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [next[index], next[target]] = [next[target], next[index]];
  }

  return next;
}

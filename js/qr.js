import { VALID_GUESSES } from './words.js';

const BOOTH_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,15}$/;
const BOOTH_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
const WORD_PATTERN = /^[A-Z]{5}$/;
const CANONICAL_PATTERN =
  /^PASSHUNT(?::v1)?:([A-Za-z0-9_-]{1,16}):([A-Za-z]{5})(?::([\s\S]+))?$/i;
const ZIP_CANONICAL_PATTERN =
  /^PASSHUNT(?::v1)?:ZIP:([A-Za-z0-9_-]{1,16}):([A-Za-z]{5})(?::([\s\S]+))?$/i;
const RANDOM_WORDLE_CANONICAL =
  /^PASSHUNT:RANDOM:([A-Za-z0-9_-]{1,16}):WORDLE(?::([\s\S]+))?$/i;
const RANDOM_ZIP_CANONICAL =
  /^PASSHUNT:RANDOM:([A-Za-z0-9_-]{1,16}):ZIP:([5-7])(?::([\s\S]+))?$/i;
const RANDOM_SUDOKU_CANONICAL =
  /^PASSHUNT:RANDOM:([A-Za-z0-9_-]{1,16}):SUDOKU(?::([\s\S]+))?$/i;
const RANDOM_CLOWNFISH_CANONICAL =
  /^PASSHUNT:RANDOM:([A-Za-z0-9_-]{1,16}):CLOWNFISH(?::([\s\S]+))?$/i;
const RANDOM_LINGO_CANONICAL =
  /^PASSHUNT:RANDOM:([A-Za-z0-9_-]{1,16}):LINGO(?::([\s\S]+))?$/i;
const RANDOM_CROSSWORD_CANONICAL =
  /^PASSHUNT:RANDOM:([A-Za-z0-9_-]{1,16}):CROSSWORD(?::([\s\S]+))?$/i;
const MANUAL_PATTERN = /^([A-Za-z0-9_-]{1,16})-([A-Za-z]{5})$/;
const ZIP_MANUAL_PATTERN = /^([A-Za-z0-9_-]{1,16})-Z-([A-Za-z]{5})$/i;
const RANDOM_WORDLE_MANUAL = /^([A-Za-z0-9_-]{1,16})-W$/i;
const RANDOM_ZIP_MANUAL = /^([A-Za-z0-9_-]{1,16})-Z([5-7])$/i;
const RANDOM_SUDOKU_MANUAL = /^([A-Za-z0-9_-]{1,16})-S$/i;
const RANDOM_CLOWNFISH_MANUAL = /^([A-Za-z0-9_-]{1,16})-C$/i;
const RANDOM_LINGO_MANUAL = /^([A-Za-z0-9_-]{1,16})-L$/i;
const RANDOM_CROSSWORD_MANUAL = /^([A-Za-z0-9_-]{1,16})-X$/i;
const TITLE_LIMIT = 48;

let qrLibraryPromise = null;

export function normalizeBooth(value) {
  const booth = String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 16);

  return BOOTH_PATTERN.test(booth) ? booth : null;
}

export function normalizeBoothCode(value) {
  const code = String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);

  return BOOTH_CODE_PATTERN.test(code) ? code : null;
}

export function isFiveLetterWord(value) {
  return WORD_PATTERN.test(String(value ?? '').toUpperCase());
}

export function cleanTitle(value) {
  return String(value ?? '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TITLE_LIMIT);
}

export function defaultStageTitle(booth) {
  return `Pass Hunt ${booth}`;
}

export function createStage(stage) {
  const booth = normalizeBooth(stage.booth);
  const game = normalizeStageGame(stage.game);
  const letters = game === 'zip' ? normalizeLetters(stage.letters) : 5;
  const rawWord = String(stage.word ?? '').trim().toUpperCase();

  if (!booth) {
    throw new Error('A booth needs an ID.');
  }

  if (
    game === 'sudoku' ||
    game === 'clownfish' ||
    game === 'lingo' ||
    game === 'crossword'
  ) {
    return {
      id: booth,
      booth,
      game,
      letters: 5,
      random: true,
      title: cleanTitle(stage.title) || defaultStageTitle(booth),
    };
  }

  if (rawWord) {
    if (!isFiveLetterWord(rawWord)) {
      throw new Error('A fixed booth word must contain exactly five letters.');
    }

    if (game === 'zip' && !VALID_GUESSES.has(rawWord.toLowerCase())) {
      throw new Error('Word Zip needs a real five-letter English word.');
    }

    return {
      id: booth,
      booth,
      word: rawWord,
      game,
      letters,
      random: false,
      title: cleanTitle(stage.title) || defaultStageTitle(booth),
    };
  }

  return {
    id: booth,
    booth,
    game,
    letters,
    random: true,
    title: cleanTitle(stage.title) || defaultStageTitle(booth),
  };
}

export function createManualCode(stage) {
  const safe = createStage(stage);

  if (safe.random) {
    if (safe.game === 'zip') {
      return `${safe.booth}-Z${safe.letters}`;
    }

    if (safe.game === 'sudoku') {
      return `${safe.booth}-S`;
    }

    if (safe.game === 'clownfish') {
      return `${safe.booth}-C`;
    }

    if (safe.game === 'lingo') {
      return `${safe.booth}-L`;
    }

    return safe.game === 'crossword' ? `${safe.booth}-X` : `${safe.booth}-W`;
  }

  return `${safe.booth}-${safe.game === 'zip' ? 'Z-' : ''}${safe.word}`;
}

export function createStagePayload(stage) {
  const safe = createStage(stage);
  const title = encodeURIComponent(safe.title);

  if (safe.random) {
    if (safe.game === 'zip') {
      return `PASSHUNT:RANDOM:${safe.booth}:ZIP:${safe.letters}:${title}`;
    }

    if (safe.game === 'sudoku') {
      return `PASSHUNT:RANDOM:${safe.booth}:SUDOKU:${title}`;
    }

    if (safe.game === 'clownfish') {
      return `PASSHUNT:RANDOM:${safe.booth}:CLOWNFISH:${title}`;
    }

    if (safe.game === 'lingo') {
      return `PASSHUNT:RANDOM:${safe.booth}:LINGO:${title}`;
    }

    return safe.game === 'crossword'
      ? `PASSHUNT:RANDOM:${safe.booth}:CROSSWORD:${title}`
      : `PASSHUNT:RANDOM:${safe.booth}:WORDLE:${title}`;
  }

  if (safe.game === 'zip') {
    return `PASSHUNT:ZIP:${safe.booth}:${safe.word}:${title}`;
  }

  return `PASSHUNT:v1:${safe.booth}:${safe.word}:${title}`;
}

export function createStageLink(stage, baseHref = window.location.href) {
  const safe = createStage(stage);

  try {
    const url = new URL(baseHref);
    url.search = '';
    url.hash = '';
    url.searchParams.set('booth', safe.booth);
    url.searchParams.set('title', safe.title);
    url.searchParams.set('game', safe.game);

    if (safe.random) {
      if (safe.game === 'zip') {
        url.searchParams.set('letters', String(safe.letters));
      }
    } else {
      url.searchParams.set('word', safe.word);
    }

    return url.toString();
  } catch {
    return createStagePayload(safe);
  }
}

export function parseStageInput(raw) {
  const value = String(raw ?? '').trim();
  if (!value) {
    return null;
  }

  const fromUrl = parseStageUrl(value);
  if (fromUrl) {
    return fromUrl;
  }

  const randomZipCanonical = RANDOM_ZIP_CANONICAL.exec(value);
  if (randomZipCanonical) {
    return buildRandomStage(
      randomZipCanonical[1],
      safeDecode(randomZipCanonical[3]),
      'zip',
      randomZipCanonical[2],
    );
  }

  const randomSudokuCanonical = RANDOM_SUDOKU_CANONICAL.exec(value);
  if (randomSudokuCanonical) {
    return buildRandomStage(
      randomSudokuCanonical[1],
      safeDecode(randomSudokuCanonical[2]),
      'sudoku',
    );
  }

  const randomClownfishCanonical = RANDOM_CLOWNFISH_CANONICAL.exec(value);
  if (randomClownfishCanonical) {
    return buildRandomStage(
      randomClownfishCanonical[1],
      safeDecode(randomClownfishCanonical[2]),
      'clownfish',
    );
  }

  const randomLingoCanonical = RANDOM_LINGO_CANONICAL.exec(value);
  if (randomLingoCanonical) {
    return buildRandomStage(
      randomLingoCanonical[1],
      safeDecode(randomLingoCanonical[2]),
      'lingo',
    );
  }

  const randomCrosswordCanonical = RANDOM_CROSSWORD_CANONICAL.exec(value);
  if (randomCrosswordCanonical) {
    return buildRandomStage(
      randomCrosswordCanonical[1],
      safeDecode(randomCrosswordCanonical[2]),
      'crossword',
    );
  }

  const randomWordleCanonical = RANDOM_WORDLE_CANONICAL.exec(value);
  if (randomWordleCanonical) {
    return buildRandomStage(
      randomWordleCanonical[1],
      safeDecode(randomWordleCanonical[2]),
      'wordle',
    );
  }

  const zipCanonical = ZIP_CANONICAL_PATTERN.exec(value);
  if (zipCanonical) {
    return buildStage(zipCanonical[1], zipCanonical[2], safeDecode(zipCanonical[3]), 'zip');
  }

  const canonical = CANONICAL_PATTERN.exec(value);
  if (canonical) {
    return buildStage(canonical[1], canonical[2], safeDecode(canonical[3]));
  }

  const randomZipManual = RANDOM_ZIP_MANUAL.exec(value);
  if (randomZipManual) {
    return buildRandomStage(randomZipManual[1], '', 'zip', randomZipManual[2]);
  }

  const randomWordleManual = RANDOM_WORDLE_MANUAL.exec(value);
  if (randomWordleManual) {
    return buildRandomStage(randomWordleManual[1], '', 'wordle');
  }

  const randomSudokuManual = RANDOM_SUDOKU_MANUAL.exec(value);
  if (randomSudokuManual) {
    return buildRandomStage(randomSudokuManual[1], '', 'sudoku');
  }

  const randomClownfishManual = RANDOM_CLOWNFISH_MANUAL.exec(value);
  if (randomClownfishManual) {
    return buildRandomStage(randomClownfishManual[1], '', 'clownfish');
  }

  const randomLingoManual = RANDOM_LINGO_MANUAL.exec(value);
  if (randomLingoManual) {
    return buildRandomStage(randomLingoManual[1], '', 'lingo');
  }

  const randomCrosswordManual = RANDOM_CROSSWORD_MANUAL.exec(value);
  if (randomCrosswordManual) {
    return buildRandomStage(randomCrosswordManual[1], '', 'crossword');
  }

  const zipManual = ZIP_MANUAL_PATTERN.exec(value);
  if (zipManual) {
    return buildStage(zipManual[1], zipManual[2], '', 'zip');
  }

  const manual = MANUAL_PATTERN.exec(value);
  if (manual) {
    return buildStage(manual[1], manual[2], '');
  }

  return null;
}

export function parseStageFromLocation() {
  const fromUrl = parseStageUrl(window.location.href);
  if (fromUrl) {
    return fromUrl;
  }

  return parseStageInput(safeDecode(window.location.hash.replace(/^#/, '')));
}

export function clearStageFromLocation() {
  try {
    const url = new URL(window.location.href);

    if (!url.search && !url.hash) {
      return;
    }

    url.search = '';
    url.hash = '';
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // A malformed location is harmless; the app can keep running.
  }
}

export function createPassPayload(stages) {
  const serial = passSerial(stages);
  const codes = stages.map((stage) => `${stage.id}-${stage.code}`).join('.');
  return `PASSHUNT:PASS:${serial}:${codes}`;
}

export function passSerial(stages, mode = 'solo') {
  const source = stages
    .map((stage) => `${stage.id}:${stage.code}`)
    .sort()
    .join('|');
  let hash = 0x811c9dc5;

  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  const prefix = mode === 'party' ? 'PH-P-' : 'PH-S-';
  return `${prefix}${(hash >>> 0).toString(36).toUpperCase().padStart(6, '0')}`;
}

export async function makeQrDataUrl(text, { cellSize = 8, margin = 4 } = {}) {
  await ensureQrLibrary();

  if (typeof window.qrcode !== 'function') {
    throw new Error('The QR generator could not be loaded.');
  }

  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const count = qr.getModuleCount();
  const size = (count + margin * 2) * cellSize;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const context = canvas.getContext('2d');
  if (!context) {
    return qr.createDataURL(cellSize, margin);
  }

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#000000';

  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (!qr.isDark(row, column)) {
        continue;
      }

      context.fillRect(
        (column + margin) * cellSize,
        (row + margin) * cellSize,
        cellSize,
        cellSize,
      );
    }
  }

  return canvas.toDataURL('image/png');
}

function buildStage(boothValue, wordValue, titleValue, gameValue = 'wordle') {
  const booth = normalizeBooth(boothValue);
  const word = String(wordValue ?? '').toUpperCase();
  const game = normalizeStageGame(gameValue);

  if (!booth) {
    return null;
  }

  if (
    game === 'sudoku' ||
    game === 'clownfish' ||
    game === 'lingo' ||
    game === 'crossword'
  ) {
    return buildRandomStage(boothValue, titleValue, game);
  }

  if (!isFiveLetterWord(word)) {
    return null;
  }

  if (game === 'zip' && !VALID_GUESSES.has(word.toLowerCase())) {
    return null;
  }

  return {
    id: booth,
    booth,
    word,
    game,
    letters: 5,
    random: false,
    title: cleanTitle(titleValue) || defaultStageTitle(booth),
  };
}

function buildRandomStage(boothValue, titleValue, gameValue, lettersValue) {
  const booth = normalizeBooth(boothValue);
  const game = normalizeStageGame(gameValue);

  if (!booth) {
    return null;
  }

  return {
    id: booth,
    booth,
    game,
    letters: game === 'zip' ? normalizeLetters(lettersValue) : 5,
    random: true,
    title: cleanTitle(titleValue) || defaultStageTitle(booth),
  };
}

function normalizeStageGame(value) {
  const game = String(value ?? '').toLowerCase();
  return game === 'zip' ||
    game === 'sudoku' ||
    game === 'clownfish' ||
    game === 'lingo' ||
    game === 'crossword'
    ? game
    : 'wordle';
}

function normalizeLetters(value) {
  const letters = Number(value);
  return [5, 6, 7].includes(letters) ? letters : 5;
}

function parseStageUrl(value) {
  if (!/^https?:\/\//i.test(value)) {
    return null;
  }

  try {
    const url = new URL(value);
    const booth =
      url.searchParams.get('booth') ??
      url.searchParams.get('stage') ??
      url.searchParams.get('b');
    const word = url.searchParams.get('word') ?? url.searchParams.get('w');
    const title = url.searchParams.get('title') ?? url.searchParams.get('t');
    const game = url.searchParams.get('game') ?? url.searchParams.get('type') ?? 'wordle';
    const letters = url.searchParams.get('letters') ?? url.searchParams.get('n');

    if (word === null) {
      return booth ? buildRandomStage(booth, title, game, letters) : null;
    }

    return buildStage(booth || 'W1', word, title, game);
  } catch {
    return null;
  }
}

function safeDecode(value) {
  if (!value) {
    return '';
  }

  try {
    return decodeURIComponent(value);
  } catch {
    return String(value);
  }
}

function ensureQrLibrary() {
  if (window.qrcode) {
    return Promise.resolve();
  }

  if (!qrLibraryPromise) {
    qrLibraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('./vendor/qrcode-generator.js', import.meta.url).href;
      script.async = true;
      script.addEventListener('load', () => resolve(), { once: true });
      script.addEventListener(
        'error',
        () => reject(new Error('The QR generator could not be loaded.')),
        { once: true },
      );
      document.head.append(script);
    }).catch((error) => {
      qrLibraryPromise = null;
      throw error;
    });
  }

  return qrLibraryPromise;
}

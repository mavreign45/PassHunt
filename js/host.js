import {
  createManualCode,
  createStage,
  createStageLink,
  makeQrDataUrl,
  normalizeBooth,
} from './qr.js';

const state = {
  dashboard: null,
  refreshing: false,
  loginBusy: false,
  qrBusy: false,
  boothSuggested: false,
  refreshTimer: null,
  toastTimer: null,
  copyTimer: null,
};

const el = {};

function init() {
  cacheElements();
  bindEvents();
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  loadStorageInfo();
  resumeSession();
  state.refreshTimer = window.setInterval(() => {
    if (
      !el.dashboard.hidden &&
      document.visibilityState === 'visible' &&
      !state.refreshing &&
      !el.dashboard.contains(document.activeElement)
    ) {
      loadDashboard({ silent: true });
    }
  }, 7000);
}

function cacheElements() {
  const byId = (id) => document.getElementById(id);

  el.login = byId('host-login');
  el.loginForm = byId('login-form');
  el.loginUsername = byId('login-username');
  el.loginPassword = byId('login-password');
  el.loginError = byId('login-error');
  el.loginSubmit = byId('login-submit');
  el.loginStorage = byId('host-login-storage');
  el.dashboard = byId('host-dashboard');
  el.storage = byId('host-storage');
  el.live = byId('host-live');
  el.updated = byId('host-updated');
  el.refresh = byId('host-refresh');
  el.logout = byId('host-logout');
  el.theme = byId('host-theme');
  el.summary = byId('host-summary');
  el.leaderboardBody = byId('leaderboard-body');
  el.leaderboardEmpty = byId('leaderboard-empty');
  el.checkpointList = byId('checkpoint-list');
  el.checkpointEmpty = byId('checkpoint-empty');
  el.activityBody = byId('activity-body');
  el.activityEmpty = byId('activity-empty');
  el.qrForm = byId('qr-form');
  el.gameInputs = [...document.querySelectorAll('input[name="game"]')];
  el.gameHint = byId('game-hint');
  el.hostBooth = byId('host-booth');
  el.zipLettersField = byId('zip-letters-field');
  el.hostLetters = byId('host-letters');
  el.hostTitle = byId('host-stage-title');
  el.hostError = byId('host-error');
  el.hostSubmit = byId('host-submit');
  el.studioStatus = byId('studio-status');
  el.boothPreview = byId('booth-preview');
  el.boothQr = byId('booth-qr');
  el.boothKicker = byId('booth-kicker');
  el.boothCardName = byId('booth-card-name');
  el.boothStageTitle = byId('booth-stage-title');
  el.boothManualCode = byId('booth-manual-code');
  el.boothDownload = byId('booth-download');
  el.boothCopy = byId('booth-copy');
  el.toast = byId('toast');
}

function bindEvents() {
  el.loginForm.addEventListener('submit', (event) => handleLogin(event));
  el.refresh.addEventListener('click', () => loadDashboard());
  el.logout.addEventListener('click', () => handleLogout());
  el.theme.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  el.qrForm.addEventListener('submit', (event) => handleQrSubmit(event));

  for (const input of el.gameInputs) {
    input.addEventListener('change', () => {
      updateGameHint();
      el.boothPreview.hidden = true;
      el.hostError.textContent = '';
      setStudioStatus('');
    });
  }

  for (const input of [el.hostBooth, el.hostTitle]) {
    input.addEventListener('input', () => {
      el.hostError.textContent = '';
      el.hostBooth.removeAttribute('aria-invalid');
    });
  }

  el.hostLetters.addEventListener('change', () => {
    el.boothPreview.hidden = true;
    el.hostError.textContent = '';
    setStudioStatus('');
  });

  el.boothCopy.addEventListener('click', () => copyManualCode());

  updateGameHint();

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      !el.dashboard.hidden &&
      !el.dashboard.contains(document.activeElement)
    ) {
      loadDashboard({ silent: true });
    }
  });
}

async function resumeSession() {
  try {
    const session = await apiRequest('/api/host/session');

    if (session.authenticated) {
      await loadDashboard({ initial: true });
    } else {
      showLogin();
    }
  } catch {
    showLogin('The host server could not be reached.');
  }
}

async function loadDashboard({ initial = false, silent = false } = {}) {
  if (state.refreshing) {
    return;
  }

  state.refreshing = true;

  if (!silent) {
    setLive('Refreshing…');
  }

  try {
    const dashboard = await apiRequest('/api/host/dashboard');
    state.dashboard = dashboard;
    showDashboard();
    renderStorage(
      dashboard.storage,
      dashboard.storageTarget,
      dashboard.storageHealthy,
      dashboard.lastSaveError,
    );
    renderDashboard(dashboard);
    setLive(`Updated ${formatClock(dashboard.generatedAt)}`);
  } catch (error) {
    if (error.status === 401) {
      showLogin(initial ? '' : 'Your host session expired. Sign in again.');
    } else if (initial) {
      showLogin('The host server could not be reached.');
    } else if (!silent) {
      showToast(error.message || 'Could not refresh host data.');
    }
  } finally {
    state.refreshing = false;
  }
}

function showLogin(message = '') {
  state.dashboard = null;
  el.dashboard.hidden = true;
  el.login.hidden = false;
  el.live.hidden = true;
  el.refresh.hidden = true;
  el.logout.hidden = true;
  document.title = 'Pass Hunt — Host Login';
  el.loginError.textContent = message;

  if (message) {
    el.loginPassword.focus();
  }
}

function showDashboard() {
  el.login.hidden = true;
  el.dashboard.hidden = false;
  el.live.hidden = false;
  el.refresh.hidden = false;
  el.logout.hidden = false;
  document.title = 'Pass Hunt — Host Control';
}

function renderStorage(storage, target = null, healthy = true, lastError = null) {
  if (!el.storage) {
    return;
  }

  const supabase = storage === 'supabase';
  el.storage.hidden = false;
  el.storage.dataset.kind = !supabase ? 'error' : healthy === false ? 'error' : 'supabase';
  el.storage.textContent = !supabase
    ? 'NO STORAGE'
    : healthy === false
      ? 'SAVE ERROR'
      : 'SUPABASE';

  if (!supabase) {
    el.storage.title = 'Supabase is not connected. Check the server configuration.';
  } else if (healthy === false) {
    el.storage.title = lastError
      ? `Supabase is connected, but the last save failed: ${lastError}`
      : 'Supabase is connected, but the last save failed. Check the server logs.';
  } else {
    el.storage.title = target?.database
      ? `Saving to Supabase: ${target.database} @ ${target.host}`
      : 'Accounts and event data are being saved to Supabase.';
  }
}

async function loadStorageInfo() {
  if (!el.loginStorage) {
    return;
  }

  try {
    const config = await apiRequest('/api/config');
    const supabase = config?.storage === 'supabase';
    const healthy = config?.storageHealthy !== false;
    el.loginStorage.hidden = false;
    el.loginStorage.classList.toggle('is-error', !supabase || !healthy);

    if (!supabase) {
      el.loginStorage.textContent =
        'Warning: Supabase storage is not connected. Check the server configuration.';
    } else if (!healthy) {
      el.loginStorage.textContent =
        'Warning: Supabase is connected, but the last event-data save failed.';
    } else {
      el.loginStorage.textContent = 'Storage check: Supabase is connected.';
    }
  } catch {
    // Login can still be attempted if /api/config is briefly unavailable.
  }
}

async function handleLogin(event) {
  event.preventDefault();

  if (state.loginBusy) {
    return;
  }

  const username = el.loginUsername.value.trim();
  const password = el.loginPassword.value;

  if (!username || !password) {
    el.loginError.textContent = 'Enter the staff username and password.';
    return;
  }

  state.loginBusy = true;
  el.loginError.textContent = '';
  el.loginSubmit.disabled = true;
  el.loginSubmit.textContent = 'Checking…';

  try {
    await apiRequest('/api/host/login', {
      method: 'POST',
      body: { username, password },
    });
    el.loginPassword.value = '';
    await loadDashboard();
  } catch (error) {
    el.loginError.textContent =
      error.status === 429
        ? 'Too many attempts. Wait a few minutes, then try again.'
        : error.status === 401
          ? 'Incorrect username or password.'
          : 'The host server could not be reached.';
  } finally {
    state.loginBusy = false;
    el.loginSubmit.disabled = false;
    el.loginSubmit.textContent = 'Sign in';
  }
}

async function handleLogout() {
  try {
    await apiRequest('/api/host/logout', { method: 'POST' });
  } catch {
    // The local session is discarded even if the server is already unreachable.
  }

  showLogin();
}

function renderDashboard(dashboard) {
  renderSummary(dashboard);
  renderLeaderboard(dashboard);
  renderCheckpoints(dashboard);
  renderActivity(dashboard);

  if (!state.boothSuggested && !el.hostBooth.value) {
    el.hostBooth.value = nextBoothId(dashboard.checkpoints);
    state.boothSuggested = true;
  }
}

function renderSummary(dashboard) {
  const values = [
    ['PLAYERS', dashboard.totals.players],
    ['CHECKPOINTS', dashboard.totals.checkpoints],
    ['ANSWERS', dashboard.totals.answers],
    ['FULL PASSES', dashboard.totals.fullPasses],
  ];

  el.summary.replaceChildren();

  for (const [label, value] of values) {
    const card = document.createElement('div');
    card.className = 'summary-card';
    const text = document.createElement('span');
    text.textContent = label;
    const number = document.createElement('strong');
    number.textContent = String(value);
    card.append(text, number);
    el.summary.append(card);
  }
}

function renderLeaderboard(dashboard) {
  const players = dashboard.leaderboard;
  el.leaderboardBody.replaceChildren();
  el.leaderboardEmpty.hidden = players.length > 0;

  for (const player of players) {
    const row = document.createElement('tr');
    row.append(
      cell(String(player.rank).padStart(2, '0'), 'host-rank'),
      playerCell(player),
      progressCell(player, dashboard.passWordsRequired),
      cell(String(player.totalTries || '—'), 'host-metric'),
      cell(formatDuration(player.totalTimeMs), 'host-metric'),
      statusCell(player),
    );
    el.leaderboardBody.append(row);
  }
}

function playerCell(player) {
  const cell = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'host-player';
  const name = document.createElement('strong');
  name.textContent = player.name;
  name.title = player.name;
  const meta = document.createElement('span');
  meta.textContent = `${player.id} · ${formatRelative(player.lastSeen)}`;
  wrap.append(name, meta);
  cell.append(wrap);
  return cell;
}

function progressCell(player, passWordsRequired) {
  const cell = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'host-progress';
  const track = document.createElement('div');
  track.className = 'host-progress__track';
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  track.setAttribute('aria-valuenow', String(player.progress));
  track.setAttribute('aria-label', `${player.name} pass progress`);
  const fill = document.createElement('div');
  fill.className = 'host-progress__fill';
  fill.style.width = `${player.progress}%`;
  track.append(fill);
  const required = Math.max(1, Number(passWordsRequired) || 5);
  const collected = Math.min(Number(player.passWords) || 0, required);
  const label = document.createElement('span');
  label.className = 'host-progress__label';
  label.textContent = `${collected} / ${required} WORDS · ${player.progress}%`;
  wrap.append(track, label);

  const codes = Object.entries(player.codes ?? {})
    .map(([booth, code]) => `${booth}-${code}`)
    .join(' · ');

  if (codes) {
    const codeLine = document.createElement('span');
    codeLine.className = 'host-progress__codes';
    codeLine.textContent = codes;
    codeLine.title = codes;
    wrap.append(codeLine);
  }

  cell.append(wrap);
  return cell;
}

function statusCell(player) {
  const cell = document.createElement('td');
  const badge = document.createElement('span');
  badge.className = `host-badge${player.hasPass ? ' host-badge--pass' : ''}`;
  badge.textContent = player.hasPass ? 'PASS READY' : 'IN PROGRESS';
  cell.append(badge);
  return cell;
}

function renderCheckpoints(dashboard) {
  el.checkpointList.replaceChildren();
  el.checkpointEmpty.hidden = dashboard.checkpoints.length > 0;

  for (const checkpoint of dashboard.checkpoints) {
    el.checkpointList.append(checkpointCard(checkpoint));
  }
}

function checkpointCard(checkpoint) {
  const card = document.createElement('article');
  card.className = 'checkpoint-card';

  const top = document.createElement('div');
  top.className = 'checkpoint-card__top';
  const heading = document.createElement('div');
  const idRow = document.createElement('div');
  idRow.className = 'checkpoint-card__id';
  const id = document.createElement('span');
  id.textContent = checkpoint.id;
  const game = document.createElement('span');
  game.className = 'checkpoint-card__game';
  game.textContent =
    checkpoint.game === 'zip'
      ? 'WORD ZIP'
      : checkpoint.game === 'sudoku'
        ? 'SUDOKU 9×9'
        : 'WORDLE';
  idRow.append(id, game);
  const title = document.createElement('div');
  title.className = 'checkpoint-card__title';
  title.textContent = checkpoint.title;
  heading.append(idRow, title);
  const word = document.createElement('span');
  word.className = 'checkpoint-card__word';
  word.textContent = checkpoint.word
    ? `${checkpoint.game === 'zip' ? 'ZIP WORD' : 'WORD'} ${checkpoint.word}`
    : checkpoint.game === 'zip'
      ? `RANDOM · ${checkpoint.letters} LETTERS`
      : checkpoint.game === 'sudoku'
        ? 'RANDOM · 9×9 · EASY'
        : 'RANDOM · ENDLESS';
  top.append(heading, word);

  const stats = document.createElement('div');
  stats.className = 'checkpoint-card__stats';
  stats.append(
    stat('CLEARS', checkpoint.clears),
    stat('PLAYERS', checkpoint.players),
    stat('ATTEMPTS', checkpoint.attempts),
  );

  const leaderboardSection = document.createElement('section');
  leaderboardSection.className = 'checkpoint-card__section';
  const leaderboardLabel = document.createElement('span');
  leaderboardLabel.className = 'checkpoint-card__label';
  leaderboardLabel.textContent = 'Leaderboard';
  leaderboardSection.append(leaderboardLabel);

  if (checkpoint.leaderboard.length) {
    const list = document.createElement('div');
    list.className = 'checkpoint-list';

    checkpoint.leaderboard.slice(0, 5).forEach((entry, index) => {
      const row = document.createElement('div');
      row.className = 'checkpoint-list__row';
      const player = document.createElement('div');
      player.className = 'checkpoint-list__player';
      const rank = document.createElement('span');
      rank.className = 'checkpoint-list__rank';
      rank.textContent = String(index + 1).padStart(2, '0');
      const name = document.createElement('span');
      name.className = 'checkpoint-list__name';
      name.textContent = entry.name;
      player.append(rank, name);
      const metric = document.createElement('span');
      metric.className = 'checkpoint-list__metric';
      metric.textContent =
        checkpoint.game === 'sudoku'
          ? `${Math.max(0, entry.tries - 1)} ${
              entry.tries === 2 ? 'MISTAKE' : 'MISTAKES'
            } · ${formatDuration(entry.durationMs)}`
          : `${entry.tries} ${entry.tries === 1 ? 'TRY' : 'TRIES'} · ${formatDuration(
              entry.durationMs,
            )}`;
      row.append(player, metric);
      list.append(row);
    });

    leaderboardSection.append(list);
  } else {
    leaderboardSection.append(emptyLine('No clears yet.'));
  }

  const answersSection = document.createElement('section');
  answersSection.className = 'checkpoint-card__section';
  const answersLabel = document.createElement('span');
  answersLabel.className = 'checkpoint-card__label';
  answersLabel.textContent =
    checkpoint.game === 'sudoku' ? 'Latest clears' : 'Latest answers';
  answersSection.append(answersLabel);

  if (checkpoint.recentAnswers.length) {
    for (const answer of checkpoint.recentAnswers.slice(0, 5)) {
      const row = document.createElement('div');
      row.className = 'checkpoint-answer';
      const who = document.createElement('span');
      who.className = 'checkpoint-answer__who';
      const strong = document.createElement('strong');
      strong.textContent = answer.playerName;
      who.append(strong, document.createTextNode(` · ${formatRelative(answer.at)}`));
      row.append(who, answerDisplay(answer));
      answersSection.append(row);
    }
  } else {
    answersSection.append(
      emptyLine(checkpoint.game === 'sudoku' ? 'No grid clears yet.' : 'No answers yet.'),
    );
  }

  card.append(top, stats, leaderboardSection, answersSection);
  return card;
}

function stat(label, value) {
  const item = document.createElement('span');
  item.append(document.createTextNode(`${label} `));
  const strong = document.createElement('strong');
  strong.textContent = String(value);
  item.append(strong);
  return item;
}

function renderActivity(dashboard) {
  const activity = dashboard.activity;
  el.activityBody.replaceChildren();
  el.activityEmpty.hidden = activity.length > 0;

  for (const answer of activity) {
    const row = document.createElement('tr');
    row.append(
      cell(formatClock(answer.at), 'host-metric'),
      cell(answer.playerName, ''),
      checkpointCell(answer),
      answerCell(answer),
      resultCell(answer),
    );
    el.activityBody.append(row);
  }
}

function checkpointCell(answer) {
  const cell = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'host-player';
  const name = document.createElement('strong');
  name.textContent = answer.booth;
  const title = document.createElement('span');
  title.textContent = answer.title;
  wrap.append(name, title);
  cell.append(wrap);
  return cell;
}

function answerCell(answer) {
  const cell = document.createElement('td');
  cell.append(answerDisplay(answer));
  return cell;
}

function answerDisplay(answer) {
  if (answer.sudoku) {
    const badge = document.createElement('span');
    badge.className = 'host-badge host-badge--pass';
    badge.textContent = 'GRID COMPLETE';
    return badge;
  }

  return answerTiles(answer.word, answer.result);
}

function resultCell(answer) {
  const cell = document.createElement('td');

  if (answer.won) {
    const badge = document.createElement('span');
    badge.className = 'host-badge host-badge--pass';
    badge.textContent = 'CLEAR';
    cell.append(badge);
  } else {
    const dash = document.createElement('span');
    dash.className = 'host-metric';
    dash.textContent = '—';
    cell.append(dash);
  }

  return cell;
}

function answerTiles(word, result) {
  const wrap = document.createElement('span');
  wrap.className = 'answer-tiles';
  wrap.setAttribute('role', 'img');
  wrap.setAttribute(
    'aria-label',
    `${word}: ${[...word]
      .map((letter, index) => `${letter} ${result?.[index] || 'absent'}`)
      .join(', ')}`,
  );

  [...word].forEach((letter, index) => {
    const tile = document.createElement('span');
    tile.className = 'answer-tile';
    tile.dataset.state = result?.[index] || 'absent';
    tile.textContent = letter;
    wrap.append(tile);
  });

  return wrap;
}

function selectedGame() {
  const value = el.gameInputs.find((input) => input.checked)?.value;
  return value === 'zip' || value === 'sudoku' ? value : 'wordle';
}

function selectedLetters() {
  return [5, 6, 7].includes(Number(el.hostLetters.value))
    ? Number(el.hostLetters.value)
    : 5;
}

function updateGameHint() {
  const game = selectedGame();
  el.zipLettersField.hidden = game !== 'zip';

  if (game === 'zip') {
    el.gameHint.textContent =
      'Every run gets a fresh random word. Choose 5–7 checkpoint letters; more letters make a harder 5×5 path. Players get progressive hints.';
    return;
  }

  if (game === 'sudoku') {
    el.gameHint.textContent =
      'A fresh 9×9 Sudoku every run. Easy fixed difficulty, digits 1–9, and wrong placements are marked so players can correct them.';
    return;
  }

  el.gameHint.textContent =
    'Endless tries. Green is the right spot, yellow is the wrong spot, grey is not in the word. Every run gets a fresh random word.';
}

async function handleQrSubmit(event) {
  event.preventDefault();

  if (state.qrBusy) {
    return;
  }

  el.hostError.textContent = '';
  el.hostBooth.removeAttribute('aria-invalid');

  const booth = normalizeBooth(el.hostBooth.value);
  const game = selectedGame();

  if (!booth) {
    el.hostError.textContent =
      'Start the booth ID with a letter or number. Use up to 16 letters, numbers, hyphens, or underscores.';
    el.hostBooth.setAttribute('aria-invalid', 'true');
    el.hostBooth.focus();
    return;
  }

  if (booth === 'DEMO') {
    el.hostError.textContent = 'DEMO is reserved for the built-in demo stage.';
    el.hostBooth.setAttribute('aria-invalid', 'true');
    el.hostBooth.focus();
    return;
  }

  let stage;

  try {
    stage = createStage({
      booth,
      game,
      letters: game === 'zip' ? selectedLetters() : 5,
      title: el.hostTitle.value,
    });
  } catch (error) {
    el.hostError.textContent = error.message;
    return;
  }

  state.qrBusy = true;
  el.hostSubmit.disabled = true;
  el.hostSubmit.textContent = 'Registering…';
  el.boothPreview.hidden = true;
  setStudioStatus('Registering booth…');

  let registered = false;

  try {
    // Register first so a displayed QR is always usable by players.
    await apiRequest('/api/booths', {
      method: 'POST',
      body: {
        id: stage.booth,
        game: stage.game,
        letters: stage.letters,
        title: stage.title,
      },
    });
    registered = true;

    const link = createStageLink(stage, new URL('/', window.location.origin).href);
    const dataUrl = await makeQrDataUrl(link, { cellSize: 6, margin: 4 });
    const manualCode = createManualCode(stage);

    el.boothQr.src = dataUrl;
    el.boothQr.alt = `QR code for booth ${stage.booth}`;
    el.boothCardName.textContent = stage.booth;
    el.boothStageTitle.textContent = stage.title.toUpperCase();
    el.boothKicker.textContent = `${
      stage.game === 'zip'
        ? `WORD ZIP ${stage.letters} LETTERS`
        : stage.game === 'sudoku'
          ? '9×9 SUDOKU'
          : 'WORDLE'
    } · SCAN TO ENTER`;
    el.boothManualCode.textContent = manualCode;
    el.boothDownload.href = dataUrl;
    el.boothDownload.download = `pass-hunt-${stage.booth.toLowerCase()}.png`;
    el.boothPreview.hidden = false;

    setStudioStatus(
      `Booth ${stage.booth} registered. It now counts toward every hunter’s true-pass progress.`,
    );
    await loadDashboard({ silent: true });
    el.hostBooth.value = nextBoothId(state.dashboard?.checkpoints ?? []);
    el.hostTitle.value = '';
  } catch (error) {
    if (error.status === 401) {
      setStudioStatus('Your host session expired. Sign in to register the booth.', true);
      showLogin('Your host session expired. Sign in again.');
    } else if (registered) {
      setStudioStatus(
        'Booth registered, but the QR could not be generated. Try again.',
        true,
      );
    } else {
      setStudioStatus(
        error.message || 'The booth could not be registered on the server.',
        true,
      );
    }
  } finally {
    state.qrBusy = false;
    el.hostSubmit.disabled = false;
    el.hostSubmit.textContent = 'Generate & register booth QR';
  }
}

function nextBoothId(checkpoints) {
  let highest = 0;

  for (const checkpoint of checkpoints) {
    const match = /^W(\d+)$/i.exec(checkpoint.id);
    if (match) {
      highest = Math.max(highest, Number(match[1]));
    }
  }

  return `W${highest + 1}`;
}

function setStudioStatus(message, isError = false) {
  el.studioStatus.textContent = message;
  el.studioStatus.classList.toggle('is-error', isError);
}

async function copyManualCode() {
  const value = el.boothManualCode.textContent;
  if (!value) {
    return;
  }

  let copied = false;

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      copied = true;
    } else {
      copied = copyFallback(value);
    }
  } catch {
    copied = copyFallback(value);
  }

  const label = el.boothCopy.querySelector('.copy-button__label');
  const original = el.boothCopy.dataset.copyLabel || label.textContent;
  el.boothCopy.dataset.copyLabel = original;
  label.textContent = copied ? 'Copied' : 'Copy failed';
  el.boothCopy.classList.toggle('is-copied', copied);
  el.boothCopy.classList.toggle('is-copy-error', !copied);

  window.clearTimeout(state.copyTimer);
  state.copyTimer = window.setTimeout(() => {
    label.textContent = el.boothCopy.dataset.copyLabel || original;
    el.boothCopy.classList.remove('is-copied', 'is-copy-error');
  }, 1600);
}

function copyFallback(value) {
  const input = document.createElement('input');
  input.value = value;
  input.setAttribute('readonly', '');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.append(input);
  input.select();

  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    input.remove();
  }
}

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next;

  try {
    window.localStorage.setItem('passhunt.theme', next);
  } catch {
    // Theme still applies for this visit.
  }

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.content = next === 'dark' ? '#0b0b0b' : '#f5f5f1';
  }

  el.theme.setAttribute('aria-pressed', String(next === 'dark'));
  el.theme.setAttribute(
    'aria-label',
    next === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
  );
}

function setLive(message) {
  el.updated.textContent = message;
}

function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('is-visible');
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => {
    el.toast.classList.remove('is-visible');
  }, 1800);
}

function cell(text, className = '') {
  const element = document.createElement('td');

  if (className) {
    element.className = className;
  }

  element.textContent = text;
  return element;
}

function emptyLine(text) {
  const element = document.createElement('p');
  element.className = 'host-empty';
  element.textContent = text;
  return element;
}

function formatClock(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

function formatDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
    return '—';
  }

  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}m ${String(rest).padStart(2, '0')}s`;
}

function formatRelative(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  const difference = Date.now() - date.getTime();
  if (difference < 30_000) {
    return 'just now';
  }

  if (difference < 60 * 60 * 1000) {
    return `${Math.max(1, Math.round(difference / 60_000))}m ago`;
  }

  if (difference < 24 * 60 * 60 * 1000) {
    return `${Math.round(difference / (60 * 60 * 1000))}h ago`;
  }

  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

async function apiRequest(pathname, { method = 'GET', body = null } = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10000);
  const options = {
    method,
    credentials: 'same-origin',
    headers: {},
    signal: controller.signal,
  };

  if (body !== null) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  try {
    const response = await fetch(pathname, options);
    let payload = null;

    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const error = new Error(payload?.error || `Request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }

    return payload;
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('The host server did not respond in time.');
      timeoutError.status = 0;
      throw timeoutError;
    }

    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

init();

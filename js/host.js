import {
  certificateFileName,
  downloadCertificate,
  drawCertificate,
} from './certificate.js';
import {
  createManualCode,
  createStage,
  createStageLink,
  makeQrDataUrl,
  normalizeBooth,
  normalizeBoothCode,
  passSerial,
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
  qrCache: new Map(),
  printTimer: null,
  filter: 'all',
  layoutEditing: false,
  certificate: null,
  dragWidget: null,
  autoBlock: false,
  autoBlocking: new Set(),
};

const el = {};

function init() {
  cacheElements();
  bindEvents();
  initWidgetTools();
  applySavedLayout();
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  loadStorageInfo();
  resumeSession();
  state.refreshTimer = window.setInterval(() => {
    if (
      !el.dashboard.hidden &&
      document.visibilityState === 'visible' &&
      !state.refreshing &&
      !el.dashboard.contains(document.activeElement) &&
      !document.querySelector('.checkpoint-card__qr[open]')
    ) {
      loadDashboard({ silent: true });
    }
  }, 2000);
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
  el.layout = byId('host-layout');
  el.leaderboardLink = byId('host-leaderboard-link');
  el.filters = byId('host-filters');
  el.filterButtons = [...document.querySelectorAll('[data-host-filter]')];
  el.autoBlock = byId('host-auto-block');
  el.summary = byId('host-summary');
  el.widgets = byId('host-widgets');
  el.playersList = byId('players-list');
  el.playersEmpty = byId('players-empty');
  el.partiesList = byId('parties-list');
  el.partiesEmpty = byId('parties-empty');
  el.certificateDialog = byId('certificate-dialog');
  el.certificateKicker = byId('host-certificate-kicker');
  el.certificateTitle = byId('host-certificate-title');
  el.certificateCopy = byId('host-certificate-copy');
  el.certificateCanvas = byId('host-certificate-canvas');
  el.certificateDownload = byId('host-certificate-download');
  el.certificateQrButton = byId('host-certificate-qr-button');
  el.certificateQrWrap = byId('host-certificate-qr-wrap');
  el.certificateQr = byId('host-certificate-qr');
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
  el.hostCode = byId('host-code');
  el.hostCodeHint = byId('host-code-hint');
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
  el.boothCardCode = byId('booth-card-code');
  el.boothDownload = byId('booth-download');
  el.boothCopy = byId('booth-copy');
  el.boothPrint = byId('booth-print');
  el.printBooth = byId('print-booth');
  el.toast = byId('toast');
}

function bindEvents() {
  el.loginForm.addEventListener('submit', (event) => handleLogin(event));
  el.refresh.addEventListener('click', () => loadDashboard());
  el.logout.addEventListener('click', () => handleLogout());
  el.layout.addEventListener('click', () => toggleLayout());
  el.certificateDownload.addEventListener('click', () => downloadHostCertificate());
  el.certificateQrButton.addEventListener('click', () => generateHostCertificateQr());
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-close-modal]')) {
      const dialog = event.target.closest('dialog');

      if (dialog) {
        dialog.close();
      }
    }
  });

  for (const button of el.filterButtons) {
    button.addEventListener('click', () => setFilter(button.dataset.hostFilter));
  }

  try {
    state.autoBlock = window.localStorage.getItem('passhunt.host.autoBlock') === 'on';
  } catch {
    state.autoBlock = false;
  }

  el.autoBlock.checked = state.autoBlock;
  el.autoBlock.addEventListener('change', () => {
    state.autoBlock = el.autoBlock.checked;

    try {
      window.localStorage.setItem(
        'passhunt.host.autoBlock',
        state.autoBlock ? 'on' : 'off',
      );
    } catch {
      // The setting still applies for this visit.
    }
  });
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
      updateCodeHint();
    });
  }

  for (const input of [el.hostBooth, el.hostTitle]) {
    input.addEventListener('input', () => {
      el.hostError.textContent = '';
      el.hostBooth.removeAttribute('aria-invalid');
      updateCodeHint();
    });
  }

  el.hostCode.addEventListener('input', () => {
    const cleaned = normalizeBoothCode(el.hostCode.value) || '';
    if (el.hostCode.value !== cleaned) {
      el.hostCode.value = cleaned;
    }
    el.hostError.textContent = '';
    el.hostCode.removeAttribute('aria-invalid');
    updateCodeHint();
  });

  el.hostLetters.addEventListener('change', () => {
    el.boothPreview.hidden = true;
    el.hostError.textContent = '';
    setStudioStatus('');
    updateCodeHint();
  });

  el.boothCopy.addEventListener('click', () => copyManualCode());
  el.boothPrint.addEventListener('click', () =>
    printBoothCard(document.querySelector('#booth-preview .booth-card'), 'booth QR'),
  );

  updateGameHint();
  updateCodeHint();

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      !el.dashboard.hidden &&
      !el.dashboard.contains(document.activeElement) &&
      !document.querySelector('.checkpoint-card__qr[open]')
    ) {
      loadDashboard({ silent: true });
    }
  });
}

const HOST_LAYOUT_KEY = 'passhunt.host.layout.v2';

function defaultWidgetSpan(widget) {
  return ['activity', 'studio'].includes(widget.dataset.widget) ? 6 : 12;
}

function hostWidgets() {
  return [...document.querySelectorAll('.host-widget')];
}

function initWidgetTools() {
  for (const widget of hostWidgets()) {
    if (widget.querySelector('.host-widget__tools')) {
      continue;
    }

    if (!widget.dataset.span) {
      widget.dataset.span = String(defaultWidgetSpan(widget));
    }

    const tools = document.createElement('div');
    tools.className = 'host-widget__tools';
    const drag = document.createElement('span');
    drag.className = 'host-widget__drag';
    drag.draggable = true;
    drag.title = 'Drag to reorder';
    drag.textContent = '⠿';
    const narrower = widgetButton('‹', 'Narrower', () => resizeWidget(widget, -2));
    const wider = widgetButton('›', 'Wider', () => resizeWidget(widget, 2));
    const shorter = widgetButton('−', 'Shorter', () => resizeWidgetHeight(widget, -80));
    const taller = widgetButton('+', 'Taller', () => resizeWidgetHeight(widget, 80));
    tools.append(drag, narrower, wider, shorter, taller);
    widget.append(tools);

    drag.addEventListener('dragstart', (event) => {
      state.dragWidget = widget;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', widget.dataset.widget);
    });
    widget.addEventListener('dragover', (event) => {
      if (state.dragWidget && state.dragWidget !== widget) {
        event.preventDefault();
      }
    });
    widget.addEventListener('drop', (event) => {
      if (!state.dragWidget || state.dragWidget === widget) {
        return;
      }
      event.preventDefault();
      widget.parentNode.insertBefore(state.dragWidget, widget);
      state.dragWidget = null;
      saveLayout();
    });
    drag.addEventListener('dragend', () => {
      state.dragWidget = null;
    });
  }

  applyWidgetSpans();
}

function widgetButton(label, title, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'host-widget__button';
  button.textContent = label;
  button.title = title;
  button.addEventListener('click', onClick);
  return button;
}

function resizeWidget(widget, delta) {
  const current = Number(widget.dataset.span) || defaultWidgetSpan(widget);
  const span = Math.min(12, Math.max(4, Math.round((current + delta) / 2) * 2));
  widget.dataset.span = String(span);
  widget.style.gridColumn = `span ${span}`;
  saveLayout();
}

function resizeWidgetHeight(widget, delta) {
  const current = Number(widget.dataset.height) || widget.getBoundingClientRect().height || 320;
  const height = Math.min(900, Math.max(220, Math.round(current + delta)));
  widget.dataset.height = String(height);
  widget.style.minHeight = `${height}px`;
  saveLayout();
}

function toggleLayout() {
  state.layoutEditing = !state.layoutEditing;
  el.dashboard.classList.toggle('is-layout-editing', state.layoutEditing);
  el.layout.setAttribute('aria-pressed', String(state.layoutEditing));
  el.layout.textContent = state.layoutEditing ? 'Done' : 'Customize';
}

function applyWidgetSpans() {
  for (const widget of hostWidgets()) {
    const span = Number(widget.dataset.span) || defaultWidgetSpan(widget);
    widget.dataset.span = String(span);
    widget.style.gridColumn = `span ${span}`;
    const height = Number(widget.dataset.height);

    if (height) {
      widget.style.minHeight = `${height}px`;
    }
  }
}

function saveLayout() {
  const layout = {
    order: hostWidgets().map((widget) => widget.dataset.widget),
    spans: Object.fromEntries(
      hostWidgets().map((widget) => [widget.dataset.widget, widget.dataset.span]),
    ),
    heights: Object.fromEntries(
      hostWidgets()
        .filter((widget) => widget.dataset.height)
        .map((widget) => [widget.dataset.widget, widget.dataset.height]),
    ),
  };

  try {
    window.localStorage.setItem(HOST_LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // Layout persistence is a convenience only.
  }
}

function applySavedLayout() {
  let layout = null;

  try {
    layout = JSON.parse(window.localStorage.getItem(HOST_LAYOUT_KEY) || 'null');
  } catch {
    layout = null;
  }

  if (!layout || typeof layout !== 'object') {
    applyWidgetSpans();
    return;
  }

  for (const widget of hostWidgets()) {
    const id = widget.dataset.widget;
    const span = Number(layout.spans?.[id]);
    const height = Number(layout.heights?.[id]);

    if (Number.isFinite(span)) {
      widget.dataset.span = String(Math.min(12, Math.max(4, span)));
    }

    if (Number.isFinite(height)) {
      widget.dataset.height = String(Math.min(900, Math.max(220, height)));
    }
  }

  if (Array.isArray(layout.order)) {
    for (const id of layout.order) {
      const widget = document.querySelector(`.host-widget[data-widget="${CSS.escape(id)}"]`);

      if (widget) {
        el.widgets.append(widget);
      }
    }
  }

  applyWidgetSpans();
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
  el.layout.hidden = true;
  el.leaderboardLink.hidden = true;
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
  el.layout.hidden = false;
  el.leaderboardLink.hidden = false;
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
  renderPlayers(dashboard);
  renderParties(dashboard);
  renderCheckpoints(dashboard);
  renderActivity(dashboard);

  if (!state.boothSuggested && !el.hostBooth.value) {
    el.hostBooth.value = nextBoothId(dashboard.checkpoints);
    state.boothSuggested = true;
  }
}

function setFilter(filter) {
  state.filter = ['all', 'solo', 'party'].includes(filter) ? filter : 'all';

  for (const button of el.filterButtons) {
    button.classList.toggle('is-active', button.dataset.hostFilter === state.filter);
  }

  if (state.dashboard) {
    renderDashboard(state.dashboard);
  }
}

function playerMatchesFilter(player) {
  if (state.filter === 'solo') {
    return Boolean(player.modes?.solo);
  }

  if (state.filter === 'party') {
    return Boolean(player.modes?.party);
  }

  return true;
}

function renderPlayers(dashboard) {
  const players = (dashboard.players || []).filter(playerMatchesFilter);
  el.playersList.replaceChildren();
  el.playersEmpty.hidden = players.length > 0;

  for (const player of players) {
    el.playersList.append(playerCard(player));
  }

  maybeAutoBlock(players);
}

function maybeAutoBlock(players) {
  if (!state.autoBlock) {
    return;
  }

  for (const player of players) {
    if (
      player.blocked ||
      Number(player.risk?.score) < 8 ||
      state.autoBlocking.has(player.id)
    ) {
      continue;
    }

    state.autoBlocking.add(player.id);
    apiRequest(`/api/host/player/${encodeURIComponent(player.id)}/access`, {
      method: 'POST',
      body: {
        blocked: true,
        reason: 'Automatically blocked for high-risk activity.',
      },
    })
      .then(() => {
        showToast(`${player.name} auto-blocked (risk ${player.risk.score}/10)`);
        loadDashboard({ silent: true });
      })
      .catch(() => {
        state.autoBlocking.delete(player.id);
      });
  }
}

function playerCard(player) {
  const card = document.createElement('article');
  card.className = 'host-player-card';

  const identity = document.createElement('div');
  identity.className = 'host-player-card__identity';

  if (player.hasPhoto) {
    const photo = document.createElement('a');
    photo.className = 'host-player-card__photo';
    photo.href = `/api/host/player/${encodeURIComponent(player.id)}/photo`;
    photo.target = '_blank';
    photo.rel = 'noopener';
    const image = document.createElement('img');
    image.src = photo.href;
    image.alt = `${player.name} check-in photo`;
    image.loading = 'lazy';
    photo.append(image);
    identity.append(photo);
  } else {
    const placeholder = document.createElement('span');
    placeholder.className = 'host-player-card__photo host-player-card__photo--initial';
    placeholder.textContent = String(player.name || '?').trim().charAt(0).toUpperCase();
    identity.append(placeholder);
  }

  const name = document.createElement('strong');
  name.textContent = player.fullName || player.name;
  const fullName = document.createElement('span');
  fullName.textContent = player.fullName
    ? `Display name: ${player.name}`
    : 'Real full name not set';
  const account = document.createElement('span');
  account.textContent = [player.gmail || player.email, player.gmailName]
    .filter(Boolean)
    .join(' · ') || 'No Gmail captured';
  const badges = document.createElement('span');
  badges.className = 'host-player-card__badges';
  badges.append(
    hostBadge(player.modes?.solo ? 'SOLO' : 'NO SOLO'),
    hostBadge(player.modes?.party ? 'PARTY' : 'NO PARTY'),
    hostBadge(player.phone || player.fullName ? 'CHECKED IN' : 'CHECK-IN MISSING'),
  );

  if (player.blocked) {
    badges.append(hostBadge('BLOCKED'));
  } else if (Number(player.risk?.score) >= 4) {
    badges.append(hostBadge(`RISK ${player.risk.score}/10`));
  }

  identity.append(name, fullName, account, badges);

  const facts = document.createElement('dl');
  facts.className = 'host-player-card__facts';
  facts.append(
    fact('PHONE', player.phone ? phoneLink(player.phone) : '—'),
    fact('IP', player.presence?.ip || '—'),
    fact('LOCATION', locationLink(player)),
    fact('LAST LOGIN', player.lastLoginAt ? formatRelative(player.lastLoginAt) : '—'),
    fact('LOGINS', String(player.loginCount || 0)),
    fact(
      'RISK',
      player.risk?.flags?.length
        ? player.risk.flags.join(' · ')
        : `${player.risk?.score || 0}/10`,
    ),
  );

  const actions = document.createElement('div');
  actions.className = 'host-player-card__actions';

  if (player.soloCertificate) {
    const certificate = document.createElement('button');
    certificate.className = 'button button--secondary';
    certificate.type = 'button';
    certificate.textContent = 'Solo certificate';
    certificate.addEventListener('click', () => openPlayerCertificate(player));
    actions.append(certificate);
  }

  const access = document.createElement('button');
  access.className = player.blocked ? 'button button--secondary' : 'button button--quiet';
  access.type = 'button';
  access.textContent = player.blocked ? 'Unblock player' : 'Block / log out';
  access.addEventListener('click', () => setPlayerAccess(player, !player.blocked));
  actions.append(access);

  card.append(identity, facts, actions);
  return card;
}

async function setPlayerAccess(player, blocked) {
  const action = blocked ? 'block' : 'unblock';

  if (blocked && !window.confirm(`Block ${player.name} and end their app access?`)) {
    return;
  }

  try {
    await apiRequest(`/api/host/player/${encodeURIComponent(player.id)}/access`, {
      method: 'POST',
      body: {
        blocked,
        reason: blocked ? 'Suspended by event staff.' : '',
      },
    });
    showToast(blocked ? `${player.name} blocked` : `${player.name} unblocked`);
    await loadDashboard({ silent: true });
  } catch (error) {
    showToast(error.message || `Could not ${action} that player.`);
  }
}

function hostBadge(label) {
  const badge = document.createElement('span');
  badge.className = 'host-badge';
  badge.textContent = label;
  return badge;
}

function fact(label, value) {
  const item = document.createElement('div');
  const term = document.createElement('dt');
  term.textContent = label;
  const detail = document.createElement('dd');
  if (value instanceof Node) {
    detail.append(value);
  } else {
    detail.textContent = value;
  }
  item.append(term, detail);
  return item;
}

function phoneLink(phone) {
  const link = document.createElement('a');
  link.href = `tel:${String(phone).replace(/[^\d+]/g, '')}`;
  link.textContent = phone;
  return link;
}

function locationLink(player) {
  const checkin = player.checkin;
  const presence = player.presence;

  if (checkin) {
    const link = document.createElement('a');
    link.href = `https://www.google.com/maps?q=${checkin.latitude},${checkin.longitude}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = `${checkin.latitude.toFixed(4)}, ${checkin.longitude.toFixed(4)}`;
    return link;
  }

  if (presence?.city || presence?.country) {
    const label = [presence.city, presence.region, presence.country].filter(Boolean).join(', ');
    const link = document.createElement('a');
    link.href = `https://www.google.com/maps?q=${encodeURIComponent(label)}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = label;
    return link;
  }

  if (presence?.latitude != null && presence?.longitude != null) {
    const link = document.createElement('a');
    link.href = `https://www.google.com/maps?q=${presence.latitude},${presence.longitude}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = `${Number(presence.latitude).toFixed(4)}, ${Number(
      presence.longitude,
    ).toFixed(4)}`;
    return link;
  }

  return '—';
}

function renderSummary(dashboard) {
  const values = [
    ['PLAYERS', dashboard.totals.players],
    ['SOLO', dashboard.totals.soloPlayers || 0],
    ['PARTY PLAYERS', dashboard.totals.partyPlayers || 0],
    ['LIVE PARTIES', dashboard.totals.lobbies || 0],
    ['COMPLETED PARTIES', dashboard.totals.partyCompletions || 0],
    ['CHECKPOINTS', dashboard.totals.checkpoints],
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
  const players = (dashboard.leaderboard || []).filter(playerMatchesFilter);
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

function renderParties(dashboard) {
  const active = state.filter === 'solo' ? [] : dashboard.lobbies || [];
  const completed = (dashboard.partyCompletions || []).filter((party) => {
    if (state.filter === 'solo') {
      return false;
    }

    return state.filter !== 'party' || party.members.length > 0;
  });
  el.partiesList.replaceChildren();
  el.partiesEmpty.hidden = active.length + completed.length > 0;

  for (const lobby of active) {
    el.partiesList.append(activePartyCard(lobby));
  }

  for (const party of completed) {
    el.partiesList.append(completedPartyCard(party));
  }
}

function activePartyCard(lobby) {
  const card = document.createElement('article');
  card.className = 'host-party-card';
  const head = document.createElement('div');
  head.className = 'host-party-card__head';
  const title = document.createElement('strong');
  title.textContent = lobby.name;
  const badge = hostBadge('LIVE');
  head.append(title, badge);

  const code = document.createElement('span');
  code.className = 'host-party-card__code';
  code.textContent = `CODE ${lobby.code} · ${lobby.collected}/${lobby.wordsRequired} WORDS`;

  const meta = document.createElement('p');
  meta.className = 'host-party-card__meta';
  meta.textContent = `Leader ${lobby.leaderName} · Turn ${lobby.turnPlayerName || '—'} · ${
    lobby.members
  } member${lobby.members === 1 ? '' : 's'}${
    lobby.stage ? ` · ${lobby.stage.title} (${lobby.stage.game})` : ''
  }`;

  const track = document.createElement('div');
  track.className = 'host-progress__track';
  const fill = document.createElement('div');
  fill.className = 'host-progress__fill';
  fill.style.width = `${Math.round(
    (lobby.collected / Math.max(1, lobby.wordsRequired)) * 100,
  )}%`;
  track.append(fill);

  card.append(head, code, meta, track);
  return card;
}

function completedPartyCard(party) {
  const card = document.createElement('article');
  card.className = 'host-party-card host-party-card--complete';
  const head = document.createElement('div');
  head.className = 'host-party-card__head';
  const title = document.createElement('strong');
  title.textContent = party.name;
  head.append(title, hostBadge('COMPLETE'));

  const code = document.createElement('span');
  code.className = 'host-party-card__code';
  code.textContent = `CODE ${party.code} · ${formatRelative(party.completedAt)}`;

  const words = document.createElement('p');
  words.className = 'host-party-card__words';
  words.textContent = party.words.join(' · ');

  const members = document.createElement('div');
  members.className = 'host-party-card__members';

  for (const member of party.members) {
    const row = document.createElement('div');
    row.className = 'host-party-card__member';
    const name = document.createElement('span');
    name.textContent = member.name;
    const download = document.createElement('button');
    download.className = 'button button--secondary';
    download.type = 'button';
    download.textContent = 'Download';
    download.addEventListener('click', () => openPartyCertificate(party, member));
    const qr = document.createElement('button');
    qr.className = 'button button--quiet';
    qr.type = 'button';
    qr.textContent = 'QR';
    qr.addEventListener('click', () =>
      openPartyCertificate(party, member, { showQr: true }),
    );
    row.append(name, download, qr);
    members.append(row);
  }

  card.append(head, code, words, members);
  return card;
}

async function openPlayerCertificate(player) {
  const certificate = player.soloCertificate;

  if (!certificate) {
    showToast('This player has not completed a solo pass yet.');
    return;
  }

  const stages = certificate.stages?.length
    ? certificate.stages
    : Object.entries(player.codes || {}).map(([booth, code]) => ({ id: booth, code }));
  const serial = passSerial(stages, 'solo');
  await showHostCertificate({
    mode: 'solo',
    name: player.fullName || player.name,
    words: certificate.words,
    date: certificate.completedAt,
    serial,
    stages,
  });
}

async function openPartyCertificate(party, member, { showQr = false } = {}) {
  const stages = party.collected.map((entry) => ({
    id: entry.booth,
    code: entry.code,
  }));
  const serial = passSerial(stages, 'party');
  const profile = (state.dashboard?.players || []).find(
    (player) => player.id === member.id,
  );
  await showHostCertificate({
    mode: 'party',
    name: profile?.fullName || member.name,
    words: party.words,
    date: party.completedAt,
    serial,
    stages,
    partyName: party.name,
    partyCode: party.code,
  });

  if (showQr) {
    await generateHostCertificateQr();
  }
}

async function showHostCertificate(data) {
  state.certificate = data;
  const date = new Date(data.date);
  const label = Number.isNaN(date.getTime())
    ? new Date()
    : date;
  el.certificateKicker.textContent =
    data.mode === 'party' ? 'PARTY CERTIFICATE' : 'SOLO CERTIFICATE';
  el.certificateTitle.textContent =
    data.mode === 'party' ? 'Party pass certificate' : 'Solo pass certificate';
  el.certificateCopy.textContent = `${
    data.mode === 'party' ? 'Party' : 'Solo'
  } certificate for ${data.name} · ${formatDate(label)}${
    data.partyCode ? ` · Party ${data.partyCode}` : ''
  }`;
  el.certificateQrWrap.hidden = true;

  await drawCertificate(el.certificateCanvas, {
    name: data.name,
    date: label,
    serial: data.serial,
    words: data.words,
    mode: data.mode,
    partyName: data.partyName || '',
    partyCode: data.partyCode || '',
  });

  if (!el.certificateDialog.open) {
    el.certificateDialog.showModal();
  }
}

async function downloadHostCertificate() {
  if (!state.certificate) {
    return;
  }

  try {
    await downloadCertificate(
      el.certificateCanvas,
      certificateFileName(state.certificate.serial, state.certificate.mode),
    );
  } catch (error) {
    showToast(error.message || 'The certificate could not be downloaded.');
  }
}

async function generateHostCertificateQr() {
  if (!state.certificate) {
    return;
  }

  const data = state.certificate;
  const payload = {
    v: 1,
    mode: data.mode,
    name: data.name,
    date: new Date(data.date).toISOString(),
    serial: data.serial,
    words: data.words,
    partyName: data.partyName || '',
    partyCode: data.partyCode || '',
  };

  try {
    const signed = await apiRequest('/api/host/certificate/sign', {
      method: 'POST',
      body: payload,
    });

    if (!signed?.token) {
      throw new Error('The certificate link could not be signed.');
    }

    const url = new URL('/certificate.html', window.location.origin);
    url.hash = signed.token;
    el.certificateQr.src = await makeQrDataUrl(url.toString(), {
      cellSize: 5,
      margin: 3,
    });
    el.certificateQrWrap.hidden = false;
  } catch (error) {
    showToast(error.message || 'The QR code could not be generated.');
  }
}

function renderCheckpoints(dashboard) {
  el.checkpointList.replaceChildren();
  el.checkpointEmpty.hidden = dashboard.checkpoints.length > 0;

  for (const checkpoint of dashboard.checkpoints) {
    el.checkpointList.append(checkpointCard(checkpoint));
  }
}

function checkpointStage(checkpoint) {
  return {
    id: checkpoint.id,
    booth: checkpoint.id,
    title: checkpoint.title,
    game: checkpoint.game,
    letters: checkpoint.letters,
    ...(checkpoint.word ? { word: checkpoint.word } : {}),
  };
}

function checkpointQrSection(checkpoint) {
  const details = document.createElement('details');
  details.className = 'checkpoint-card__qr';

  const summary = document.createElement('summary');
  summary.textContent = 'Booth QR, code & download';
  details.append(summary);

  const panel = document.createElement('div');
  panel.className = 'checkpoint-card__qr-panel';

  const card = document.createElement('div');
  card.className = 'booth-card';
  const kicker = document.createElement('span');
  kicker.className = 'booth-card__kicker';
  kicker.textContent = `${
    checkpoint.game === 'zip'
      ? 'WORD ZIP'
      : checkpoint.game === 'sudoku'
        ? '9×9 SUDOKU'
        : checkpoint.game === 'clownfish'
          ? 'CLOWNFISH RUN'
          : checkpoint.game === 'lingo'
            ? 'LINGO RUN'
            : checkpoint.game === 'crossword'
              ? 'CROSSWORD'
              : 'WORDLE'
  } · SCAN TO ENTER`;
  const image = document.createElement('img');
  image.alt = `QR code for booth ${checkpoint.id}`;
  const foot = document.createElement('div');
  foot.className = 'booth-card__foot';
  const name = document.createElement('strong');
  name.textContent = checkpoint.id;
  const title = document.createElement('span');
  title.textContent = String(checkpoint.title || '').toUpperCase();
  const code = checkpoint.code || createManualCode(checkpointStage(checkpoint));
  const cardCode = document.createElement('span');
  cardCode.className = 'booth-card__code';
  cardCode.textContent = code;
  foot.append(name, title, cardCode);
  card.append(kicker, image, foot);

  const info = document.createElement('div');
  info.className = 'booth-preview__info checkpoint-card__qr-actions';
  const label = document.createElement('span');
  label.className = 'field__label';
  label.textContent = 'Booth code';
  const codeDisplay = document.createElement('code');
  codeDisplay.textContent = code;
  const codeWarning = document.createElement('span');
  codeWarning.className = 'checkpoint-card__qr-warning';
  codeWarning.textContent =
    code === checkpoint.id
      ? 'This code matches the booth ID. Change it in the QR studio before printing.'
      : '';
  const copy = document.createElement('button');
  copy.className = 'copy-button';
  copy.type = 'button';
  copy.textContent = 'Copy code';
  const download = document.createElement('a');
  download.className = 'button button--secondary';
  download.download = `pass-hunt-${String(checkpoint.id).toLowerCase()}.png`;
  download.textContent = 'Download QR';
  const print = document.createElement('button');
  print.className = 'button button--secondary';
  print.type = 'button';
  print.textContent = 'Print QR';
  info.append(label, codeDisplay);
  if (codeWarning.textContent) {
    info.append(codeWarning);
  }
  info.append(copy, download, print);
  panel.append(card, info);
  details.append(panel);

  let qrPromise = null;
  const ensureQr = async () => {
    if (qrPromise) {
      return qrPromise;
    }

    qrPromise = (async () => {
      const stage = checkpointStage(checkpoint);
      const link = createStageLink(stage, new URL('/', window.location.origin).href);
      let dataUrl = state.qrCache.get(link);

      if (!dataUrl) {
        dataUrl = await makeQrDataUrl(link, { cellSize: 6, margin: 4 });
        state.qrCache.set(link, dataUrl);
      }

      image.src = dataUrl;
      download.href = (await makeBoothCardDataUrl(card, dataUrl)) || dataUrl;
    })().catch(() => {
      qrPromise = null;
      image.alt = `QR code for booth ${checkpoint.id} could not be generated`;
    });

    return qrPromise;
  };

  details.addEventListener('toggle', () => {
    if (details.open) {
      ensureQr();
    }
  });
  copy.addEventListener('click', () => copyValue(code, copy));
  print.addEventListener('click', async () => {
    await ensureQr();
    printBoothCard(card, `booth ${checkpoint.id}`);
  });

  return details;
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
        : checkpoint.game === 'clownfish'
          ? 'CLOWNFISH RUN'
          : checkpoint.game === 'lingo'
            ? 'LINGO RUN'
            : checkpoint.game === 'crossword'
              ? 'CROSSWORD'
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
        : checkpoint.game === 'clownfish'
          ? 'RANDOM · 5 POINTS TO WIN'
          : checkpoint.game === 'lingo'
            ? 'RANDOM · 10 ROUNDS'
            : checkpoint.game === 'crossword'
              ? 'RANDOM · 4–5 CLUES'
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
          : checkpoint.game === 'clownfish'
            ? `${entry.tries} ${entry.tries === 1 ? 'QUESTION' : 'QUESTIONS'} · ${formatDuration(
                entry.durationMs,
              )}`
            : checkpoint.game === 'lingo'
              ? `10 CORRECT · ${formatDuration(entry.durationMs)}`
              : checkpoint.game === 'crossword'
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
    checkpoint.game === 'sudoku' ||
    checkpoint.game === 'clownfish' ||
    checkpoint.game === 'lingo' ||
    checkpoint.game === 'crossword'
      ? 'Latest clears'
      : 'Latest answers';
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
      emptyLine(
        checkpoint.game === 'sudoku'
          ? 'No grid clears yet.'
          : checkpoint.game === 'clownfish'
            ? 'No run clears yet.'
            : checkpoint.game === 'lingo'
              ? 'No perfect runs yet.'
              : checkpoint.game === 'crossword'
                ? 'No crossword clears yet.'
                : 'No answers yet.',
      ),
    );
  }

  card.append(top, stats, checkpointQrSection(checkpoint), leaderboardSection, answersSection);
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

  if (answer.clownfish) {
    const badge = document.createElement('span');
    badge.className = 'host-badge host-badge--pass';
    badge.textContent = 'RUN CLEARED';
    return badge;
  }

  if (answer.lingo) {
    const badge = document.createElement('span');
    badge.className = 'host-badge host-badge--pass';
    badge.textContent = 'TEN IN A ROW';
    return badge;
  }

  if (answer.crossword) {
    const badge = document.createElement('span');
    badge.className = 'host-badge host-badge--pass';
    badge.textContent = 'CROSSWORD CLEARED';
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
  return value === 'zip' ||
    value === 'sudoku' ||
    value === 'clownfish' ||
    value === 'lingo' ||
    value === 'crossword'
    ? value
    : 'wordle';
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
      'A fresh 9×9 Sudoku every run. Easy fixed difficulty, digits 1–9, and conflicting numbers are marked so players can correct them.';
    return;
  }

  if (game === 'clownfish') {
    el.gameHint.textContent =
      'One-word trivia with a 15-second clock. Correct answers dive deeper, misses float up, and five points clear the run. A miss on the first question is free.';
    return;
  }

  if (game === 'lingo') {
    el.gameHint.textContent =
      'A ten-question language quiz with three choices. No timer. One wrong answer ends the run; answer all ten correctly to clear it.';
    return;
  }

  if (game === 'crossword') {
    el.gameHint.textContent =
      'A fresh crossword every run. Players read the clues, fill crossing letters, and fix any red squares after the grid checks itself.';
    return;
  }

  el.gameHint.textContent =
    'Endless tries. Green is the right spot, yellow is the wrong spot, grey is not in the word. Every run gets a fresh random word.';
}

function updateCodeHint() {
  const booth = normalizeBooth(el.hostBooth.value);
  const game = selectedGame();
  let automatic = '';

  if (booth) {
    try {
      automatic = createManualCode({
        booth,
        game,
        letters: game === 'zip' ? selectedLetters() : 5,
      });
    } catch {
      automatic = '';
    }
  }

  const entered = normalizeBoothCode(el.hostCode.value);
  el.hostCodeHint.classList.remove('is-warning');

  if (entered && booth && entered === booth) {
    el.hostCodeHint.textContent =
      'This code matches the booth ID. Change it so the printed code is easy to tell apart.';
    el.hostCodeHint.classList.add('is-warning');
    return;
  }

  if (entered) {
    el.hostCodeHint.textContent = `Printed underneath the QR. Automatic code would be ${
      automatic || 'generated on save'
    }.`;
    return;
  }

  el.hostCodeHint.textContent = automatic
    ? `Printed underneath the QR. Automatic code: ${automatic}.`
    : 'Printed underneath the QR. Leave blank to use the automatic code.';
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

  const requestedCode = normalizeBoothCode(el.hostCode.value);

  if (el.hostCode.value.trim() && !requestedCode) {
    el.hostError.textContent =
      'Booth codes can use up to 32 letters, numbers, hyphens, or underscores.';
    el.hostCode.setAttribute('aria-invalid', 'true');
    el.hostCode.focus();
    return;
  }

  const manualCode = requestedCode || createManualCode(stage);

  state.qrBusy = true;
  el.hostSubmit.disabled = true;
  el.hostSubmit.textContent = 'Registering…';
  el.boothPreview.hidden = true;
  setStudioStatus('Registering booth…');

  let registered = false;

  try {
    // Register first so a displayed QR is always usable by players.
    const response = await apiRequest('/api/booths', {
      method: 'POST',
      body: {
        id: stage.booth,
        game: stage.game,
        letters: stage.letters,
        title: stage.title,
        code: requestedCode || '',
      },
    });
    registered = true;

    const savedCode = response?.booth?.code || manualCode;
    const codeWarning =
      response?.warning === 'booth-code-matches-id' || savedCode === stage.booth;
    const wasUpdated = Boolean(response?.booth?.updated);
    const link = createStageLink(stage, new URL('/', window.location.origin).href);
    const dataUrl = await makeQrDataUrl(link, { cellSize: 6, margin: 4 });

    el.boothQr.src = dataUrl;
    el.boothQr.alt = `QR code for booth ${stage.booth}`;
    el.boothCardName.textContent = stage.booth;
    el.boothStageTitle.textContent = stage.title.toUpperCase();
    el.boothKicker.textContent = `${
      stage.game === 'zip'
        ? `WORD ZIP ${stage.letters} LETTERS`
        : stage.game === 'sudoku'
          ? '9×9 SUDOKU'
          : stage.game === 'clownfish'
            ? 'CLOWNFISH RUN'
            : stage.game === 'lingo'
              ? 'LINGO RUN'
              : stage.game === 'crossword'
                ? 'CROSSWORD'
                : 'WORDLE'
    } · SCAN TO ENTER`;
    el.boothManualCode.textContent = savedCode;
    el.boothCardCode.textContent = savedCode;
    el.boothDownload.href =
      (await makeBoothCardDataUrl(
        document.querySelector('#booth-preview .booth-card'),
        dataUrl,
      )) || dataUrl;
    el.boothDownload.download = `pass-hunt-${stage.booth.toLowerCase()}.png`;
    el.boothPreview.hidden = false;

    setStudioStatus(
      codeWarning
        ? `Booth ${stage.booth} ${wasUpdated ? 'updated' : 'registered'}, but its code matches the booth ID. Change the code before printing.`
        : `Booth ${stage.booth} ${wasUpdated ? 'updated' : 'registered'}. It now counts toward every hunter’s true-pass progress.`,
      false,
      codeWarning,
    );
    await loadDashboard({ silent: true });
    el.hostBooth.value = nextBoothId(state.dashboard?.checkpoints ?? []);
    el.hostTitle.value = '';
    el.hostCode.value = '';
    updateCodeHint();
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
  let boothHighest = 0;
  let boothCount = 0;
  let wordleHighest = 0;

  for (const checkpoint of checkpoints) {
    const boothMatch = /^BOOTH(\d+)$/i.exec(checkpoint.id);

    if (boothMatch) {
      boothCount += 1;
      boothHighest = Math.max(boothHighest, Number(boothMatch[1]));
      continue;
    }

    const wordleMatch = /^W(\d+)$/i.exec(checkpoint.id);
    if (wordleMatch) {
      wordleHighest = Math.max(wordleHighest, Number(wordleMatch[1]));
    }
  }

  const prefix = boothCount > 0 ? 'BOOTH' : 'W';
  const existing = new Set(checkpoints.map((checkpoint) => checkpoint.id));
  let next = (boothCount > 0 ? boothHighest : wordleHighest) + 1;

  while (existing.has(`${prefix}${next}`)) {
    next += 1;
  }

  return `${prefix}${next}`;
}

function setStudioStatus(message, isError = false, isWarning = false) {
  el.studioStatus.textContent = message;
  el.studioStatus.classList.toggle('is-error', isError);
  el.studioStatus.classList.toggle('is-warning', isWarning);
}

async function copyManualCode() {
  await copyValue(el.boothManualCode.textContent, el.boothCopy);
}

async function copyValue(value, button) {
  if (!value || !button) {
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

  const label = button.querySelector('.copy-button__label') || button;
  const original = button.dataset.copyLabel || label.textContent;
  button.dataset.copyLabel = original;
  label.textContent = copied ? 'Copied' : 'Copy failed';
  button.classList.toggle('is-copied', copied);
  button.classList.toggle('is-copy-error', !copied);

  window.clearTimeout(state.copyTimer);
  state.copyTimer = window.setTimeout(() => {
    label.textContent = button.dataset.copyLabel || original;
    button.classList.remove('is-copied', 'is-copy-error');
  }, 1600);
}

async function makeBoothCardDataUrl(card, qrSrc) {
  if (!card || !qrSrc) {
    return '';
  }

  const image = new Image();
  image.src = qrSrc;

  try {
    await image.decode?.();
  } catch {
    return '';
  }

  const width = 640;
  const height = 860;
  const padding = 48;
  const qrSize = width - padding * 2;
  const qrY = padding;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');

  if (!context) {
    return '';
  }

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.strokeStyle = '#000000';
  context.lineWidth = 6;
  context.strokeRect(3, 3, width - 6, height - 6);
  context.drawImage(image, padding, qrY, qrSize, qrSize);

  const kicker = card.querySelector('.booth-card__kicker')?.textContent || '';
  const booth = card.querySelector('.booth-card__foot strong')?.textContent || '';
  const title = card.querySelector('.booth-card__foot span:not(.booth-card__code)')?.textContent || '';
  const code = card.querySelector('.booth-card__code')?.textContent || '';
  const maxWidth = width - padding * 2;
  const textCenter = width / 2;
  const textTop = qrY + qrSize;

  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillStyle = '#000000';
  context.font = '700 16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  context.fillText(kicker.toUpperCase(), textCenter, textTop + 36, maxWidth);
  context.font = '700 42px Arial, Helvetica, sans-serif';
  context.fillText(booth.toUpperCase(), textCenter, textTop + 90, maxWidth);
  context.font = '700 17px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  context.fillText(title.toUpperCase(), textCenter, textTop + 120, maxWidth);
  context.beginPath();
  context.moveTo(padding, textTop + 144);
  context.lineTo(width - padding, textTop + 144);
  context.stroke();
  context.font = '700 26px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  context.fillText(code.toUpperCase(), textCenter, textTop + 184, maxWidth);

  return canvas.toDataURL('image/png');
}

async function printBoothCard(card, label = 'booth QR') {
  if (!card || !el.printBooth) {
    return;
  }

  const clone = card.cloneNode(true);
  clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  const images = [...clone.querySelectorAll('img')];

  await Promise.all(
    images.map((image) =>
      image.decode
        ? image.decode().catch(() => {
            // Printing can proceed even if the browser cannot decode the preview.
          })
        : Promise.resolve(),
    ),
  );

  el.printBooth.replaceChildren(clone);
  el.printBooth.hidden = false;
  document.body.classList.add('is-printing-booth');

  const cleanup = () => {
    document.body.classList.remove('is-printing-booth');
    el.printBooth.hidden = true;
    el.printBooth.replaceChildren();
    window.removeEventListener('afterprint', cleanup);
    window.clearTimeout(state.printTimer);
  };

  state.printTimer = window.setTimeout(cleanup, 30000);
  window.addEventListener('afterprint', cleanup, { once: true });
  window.print();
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

function formatDate(value) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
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

const state = {
  dashboard: null,
  loading: false,
  timer: null,
};

const el = {
  body: document.getElementById('leaderboard-page-body'),
  empty: document.getElementById('leaderboard-page-empty'),
  parties: document.getElementById('leaderboard-parties'),
  partiesEmpty: document.getElementById('leaderboard-parties-empty'),
  note: document.getElementById('leaderboard-note'),
  updated: document.getElementById('leaderboard-updated'),
  error: document.getElementById('leaderboard-error'),
};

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
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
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
    return `${Math.max(1, Math.floor(difference / 60_000))}m ago`;
  }

  if (difference < 24 * 60 * 60 * 1000) {
    return `${Math.floor(difference / (60 * 60 * 1000))}h ago`;
  }

  return formatDate(value);
}

function cell(text, className = '') {
  const element = document.createElement('td');
  element.textContent = text;
  if (className) {
    element.className = className;
  }
  return element;
}

function dashboardParties(dashboard) {
  const active = (dashboard.lobbies || []).map((lobby) => ({
    code: lobby.code,
    name: lobby.name,
    status: 'live',
    memberNames: lobby.memberNames || [],
    memberCount:
      Number(lobby.members) || (Array.isArray(lobby.memberNames) ? lobby.memberNames.length : 0),
    collectedEntries: Array.isArray(lobby.collectedEntries) ? lobby.collectedEntries : [],
    updatedAt: lobby.updatedAt,
    completedAt: null,
  }));
  const completed = (dashboard.partyCompletions || []).map((party) => ({
    ...party,
    status: 'complete',
    memberNames:
      party.memberNames ||
      (Array.isArray(party.members) ? party.members.map((member) => member.name) : []),
    memberCount:
      Array.isArray(party.members) ? party.members.length : Number(party.members) || 0,
    collectedEntries: Array.isArray(party.collectedEntries)
      ? party.collectedEntries
      : Array.isArray(party.collected)
        ? party.collected
        : [],
    updatedAt: party.completedAt,
  }));

  return [...active, ...completed];
}

function sortedParties(dashboard) {
  return dashboardParties(dashboard).sort((left, right) => {
    const leftWords = left.collectedEntries.length;
    const rightWords = right.collectedEntries.length;

    if (leftWords !== rightWords) {
      return rightWords - leftWords;
    }

    if (left.status !== right.status) {
      return left.status === 'complete' ? -1 : 1;
    }

    return String(right.updatedAt || '').localeCompare(String(left.updatedAt || ''));
  });
}

function partyCell(party) {
  const tableCell = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'host-player';
  const name = document.createElement('strong');
  name.textContent = party.name;
  name.title = party.name;
  const meta = document.createElement('span');
  meta.textContent = `${party.code} · ${party.memberNames.join(', ') || 'No members'}`;
  wrap.append(name, meta);
  tableCell.append(wrap);
  return tableCell;
}

function partyProgressCell(party, requiredWords) {
  const tableCell = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'host-progress';
  const required = Math.max(1, Number(requiredWords) || 5);
  const collected = Math.min(party.collectedEntries.length, required);
  const percent = Math.round((collected / required) * 100);
  const track = document.createElement('div');
  track.className = 'host-progress__track';
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', String(required));
  track.setAttribute('aria-valuenow', String(collected));
  track.setAttribute('aria-label', `${party.name} party pass progress`);
  const fill = document.createElement('div');
  fill.className = 'host-progress__fill';
  fill.style.width = `${percent}%`;
  track.append(fill);
  const label = document.createElement('span');
  label.className = 'host-progress__label';
  label.textContent = `${collected} / ${required} WORDS · ${percent}%`;
  wrap.append(track, label);

  const words = party.collectedEntries.map((entry) => entry.code).filter(Boolean);

  if (words.length) {
    const codeLine = document.createElement('span');
    codeLine.className = 'host-progress__codes';
    codeLine.textContent = words.join(' · ');
    codeLine.title = words.join(' · ');
    wrap.append(codeLine);
  }

  tableCell.append(wrap);
  return tableCell;
}

function statusCell(party) {
  const tableCell = document.createElement('td');
  const badge = document.createElement('span');
  const complete = party.status === 'complete';
  badge.className = `host-badge${complete ? ' host-badge--pass' : ''}`;
  badge.textContent = complete ? 'COMPLETE' : 'LIVE';
  tableCell.append(badge);
  return tableCell;
}

function render() {
  const dashboard = state.dashboard;

  if (!dashboard) {
    return;
  }

  const parties = sortedParties(dashboard);
  el.body.replaceChildren();
  el.empty.hidden = parties.length > 0;

  parties.forEach((party, index) => {
    const row = document.createElement('tr');
    row.append(
      cell(String(index + 1).padStart(2, '0'), 'host-rank'),
      partyCell(party),
      cell(String(party.memberCount || party.memberNames.length || 0), 'host-metric'),
      partyProgressCell(party, dashboard.passWordsRequired),
      cell(formatRelative(party.completedAt || party.updatedAt), 'host-metric'),
      statusCell(party),
    );
    el.body.append(row);
  });

  const completed = dashboard.partyCompletions || [];
  el.parties.replaceChildren();
  el.partiesEmpty.hidden = completed.length > 0;

  for (const party of completed) {
    const card = document.createElement('article');
    card.className = 'host-party-card host-party-card--complete';
    const head = document.createElement('div');
    head.className = 'host-party-card__head';
    const title = document.createElement('strong');
    title.textContent = party.name;
    const badge = document.createElement('span');
    badge.className = 'host-badge host-badge--pass';
    badge.textContent = 'COMPLETE';
    head.append(title, badge);

    const meta = document.createElement('p');
    meta.className = 'host-party-card__code';
    meta.textContent = `CODE ${party.code} · ${formatDate(party.completedAt)} · ${
      Array.isArray(party.members) ? party.members.length : party.memberNames?.length || 0
    } members`;

    const words = document.createElement('p');
    words.className = 'host-party-card__words';
    words.textContent = party.words.join(' · ');

    card.append(head, meta, words);
    el.parties.append(card);
  }

  el.note.textContent = `Updated ${formatClock(dashboard.generatedAt)} · ${
    dashboard.totals.players
  } players · ${parties.length} parties · ${
    dashboard.totals.partyCompletions || 0
  } completed`;
  el.updated.textContent = `Live · ${formatClock(dashboard.generatedAt)}`;
}

async function load() {
  if (state.loading) {
    return;
  }

  state.loading = true;

  try {
    const response = await fetch('/api/host/dashboard', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });

    if (response.status === 401) {
      el.note.textContent = 'Host sign-in required. Open the host panel to sign in.';
      el.error.textContent = 'The leaderboard uses the same host session as /host.';
      return;
    }

    if (!response.ok) {
      throw new Error('The leaderboard could not be loaded.');
    }

    state.dashboard = await response.json();
    el.error.textContent = '';
    render();
  } catch (error) {
    el.error.textContent = error.message || 'The leaderboard could not be loaded.';
  } finally {
    state.loading = false;
  }
}

load();
state.timer = window.setInterval(load, 2000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    load();
  }
});

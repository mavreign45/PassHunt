const state = {
  dashboard: null,
  filter: 'all',
  loading: false,
  timer: null,
};

const el = {
  body: document.getElementById('leaderboard-page-body'),
  empty: document.getElementById('leaderboard-page-empty'),
  parties: document.getElementById('leaderboard-parties'),
  partiesEmpty: document.getElementById('leaderboard-parties-empty'),
  partyPanel: document.getElementById('party-board-panel'),
  note: document.getElementById('leaderboard-note'),
  updated: document.getElementById('leaderboard-updated'),
  error: document.getElementById('leaderboard-error'),
  filters: [...document.querySelectorAll('[data-leaderboard-filter]')],
};

function formatDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
    return '—';
  }

  const seconds = Math.round(milliseconds / 1000);

  if (seconds < 60) {
    return `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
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
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function cell(text, className = '') {
  const element = document.createElement('td');
  element.textContent = text;
  if (className) {
    element.className = className;
  }
  return element;
}

function filterMatches(player) {
  if (state.filter === 'solo') {
    return Boolean(player.modes?.solo);
  }

  if (state.filter === 'party') {
    return Boolean(player.modes?.party);
  }

  return true;
}

function render() {
  const dashboard = state.dashboard;

  if (!dashboard) {
    return;
  }

  const players = (dashboard.leaderboard || []).filter(filterMatches);
  el.body.replaceChildren();
  el.empty.hidden = players.length > 0;

  for (const player of players) {
    const row = document.createElement('tr');
    const name = document.createElement('td');
    const wrap = document.createElement('div');
    wrap.className = 'host-player';
    const strong = document.createElement('strong');
    strong.textContent = player.fullName || player.name;
    const meta = document.createElement('span');
    meta.textContent = [player.name, player.gmail || player.email, player.presence?.ip]
      .filter(Boolean)
      .join(' · ');
    wrap.append(strong, meta);
    name.append(wrap);

    const mode = document.createElement('td');
    mode.textContent = player.modes?.party ? 'Solo + Party' : 'Solo';

    row.append(
      cell(String(player.rank).padStart(2, '0'), 'host-rank'),
      name,
      mode,
      cell(`${player.passWords} / ${dashboard.passWordsRequired || 5} words`, 'host-metric'),
      cell(String(player.totalTries || '—'), 'host-metric'),
      cell(formatDuration(player.totalTimeMs), 'host-metric'),
      cell(player.hasPass ? 'PASS READY' : 'IN PROGRESS', 'host-metric'),
    );
    el.body.append(row);
  }

  const parties = (dashboard.partyCompletions || []).filter(
    (party) => state.filter !== 'solo',
  );
  el.parties.replaceChildren();
  el.partiesEmpty.hidden = parties.length > 0;

  for (const party of parties) {
    const card = document.createElement('article');
    card.className = 'host-party-card host-party-card--complete';
    const head = document.createElement('div');
    head.className = 'host-party-card__head';
    const title = document.createElement('strong');
    title.textContent = party.name;
    const badge = document.createElement('span');
    badge.className = 'host-badge';
    badge.textContent = 'COMPLETE';
    head.append(title, badge);

    const meta = document.createElement('p');
    meta.className = 'host-party-card__code';
    meta.textContent = `CODE ${party.code} · ${formatDate(party.completedAt)} · ${
      party.members.length
    } members`;

    const words = document.createElement('p');
    words.className = 'host-party-card__words';
    words.textContent = party.words.join(' · ');

    card.append(head, meta, words);
    el.parties.append(card);
  }

  const soloPanel = el.body.closest('.host-panel');
  soloPanel.hidden = state.filter === 'party';
  el.partyPanel.hidden = state.filter === 'solo';
  el.note.textContent = `Updated ${formatClock(dashboard.generatedAt)} · ${
    dashboard.totals.players
  } players · ${dashboard.totals.partyCompletions || 0} completed parties`;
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

for (const button of el.filters) {
  button.addEventListener('click', () => {
    state.filter = button.dataset.leaderboardFilter;

    for (const item of el.filters) {
      item.classList.toggle('is-active', item === button);
    }

    render();
  });
}

load();
state.timer = window.setInterval(load, 2000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    load();
  }
});

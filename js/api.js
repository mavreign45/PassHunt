import { getAccessToken } from './supabase-client.js';

const REQUEST_TIMEOUT = 10000;

let queue = Promise.resolve();
let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

export function recordStageStart(_player, stage) {
  return enqueue('/api/stages/start', {
    booth: stage.booth,
    title: stage.title,
    word: stage.word,
    game: stage.game,
    letters: stage.letters,
  });
}

export function recordStageGuess(_player, stage, word, attemptId = null) {
  return enqueue('/api/stages/guess', {
    booth: stage.booth,
    word,
    attemptId,
  });
}

export function recordStageFinish(
  _player,
  stage,
  { won, code = null, tries, foundWord = null },
  attemptId = null,
) {
  return enqueue('/api/stages/finish', {
    booth: stage.booth,
    won,
    code,
    tries,
    foundWord,
    attemptId,
  });
}

export function recordStageAbandon(_player, stage, attemptId = null) {
  return enqueue('/api/stages/abandon', {
    booth: stage.booth,
    attemptId,
  });
}

export async function fetchSession() {
  return authRequest('/api/auth/me', { method: 'GET' });
}

export async function resolveBoothCode(code) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const response = await fetch(
      `/api/booths/resolve?code=${encodeURIComponent(String(code ?? ''))}`,
      {
        method: 'GET',
        credentials: 'same-origin',
        signal: controller.signal,
      },
    );
    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload?.booth) {
      return null;
    }

    return payload.booth;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function updateProfilePhoto(picture) {
  return authRequest('/api/profile/photo', {
    method: 'POST',
    body: { picture },
  });
}

export async function savePassPhrase(words) {
  return authRequest('/api/profile/passphrase', {
    method: 'POST',
    body: { words },
  });
}

export async function saveCheckin({ phone, location = null } = {}) {
  return authRequest('/api/profile/checkin', {
    method: 'POST',
    body: { phone, location },
  });
}

export async function resetPlayerProgress() {
  return authRequest('/api/profile/reset', {
    method: 'POST',
    body: {},
  });
}

export async function fetchCurrentLobby() {
  return authRequest('/api/lobbies/current', { method: 'GET' });
}

export async function createParty(body) {
  return authRequest('/api/lobbies', { method: 'POST', body });
}

export async function joinParty(code) {
  return authRequest('/api/lobbies/join', { method: 'POST', body: { code } });
}

export async function fetchParty(code, since = null) {
  const query = since !== null && since !== undefined
    ? `?since=${encodeURIComponent(String(since))}`
    : '';
  return authRequest(`/api/lobbies/${encodeURIComponent(code)}${query}`, {
    method: 'GET',
  });
}

async function partyAction(code, action, body = {}) {
  return authRequest(`/api/lobbies/${encodeURIComponent(code)}/${action}`, {
    method: 'POST',
    body,
  });
}

export function selectPartyBooth(code, booth) {
  return partyAction(code, 'select', { booth });
}

export function startPartyTurn(
  code,
  { word = null, category = null, gameState = null } = {},
) {
  return partyAction(code, 'start', { word, category, gameState });
}

export function movePartyGame(
  code,
  { version, state, status = 'playing', tries = 1, foundWord = null },
) {
  return partyAction(code, 'move', { version, state, status, tries, foundWord });
}

export function finishPartyTurn(code, { won, tries, foundWord = null }) {
  return partyAction(code, 'finish', { won, tries, foundWord });
}

export function passPartyTurn(code) {
  return partyAction(code, 'pass');
}

export function leaveParty(code) {
  return partyAction(code, 'leave');
}

export function closeParty(code) {
  return partyAction(code, 'close');
}

function enqueue(pathname, payload) {
  queue = queue.then(() => post(pathname, payload)).catch(() => null);
  return queue;
}

async function requestOptions({ method, body, keepalive = false, signal }) {
  const token = await getAccessToken();
  const headers = {};

  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return {
    method,
    headers,
    body: body === null ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    keepalive,
    signal,
  };
}

async function authRequest(pathname, { method = 'POST', body = null } = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const response = await fetch(
      pathname,
      await requestOptions({ method, body, signal: controller.signal }),
    );
    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      const error = new Error(payload?.error || 'The request could not be completed.');
      error.status = response.status;

      if (response.status === 401) {
        unauthorizedHandler?.();
      }

      if (
        response.status === 403 &&
        /suspended|blocked/i.test(String(payload?.error || ''))
      ) {
        unauthorizedHandler?.();
      }

      throw error;
    }

    return payload;
  } finally {
    window.clearTimeout(timer);
  }
}

async function post(pathname, payload) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const response = await fetch(
      pathname,
      await requestOptions({
        method: 'POST',
        body: payload,
        keepalive: true,
        signal: controller.signal,
      }),
    );

    if (response.status === 401) {
      unauthorizedHandler?.();
      return null;
    }

    if (!response.ok) {
      return null;
    }

    return await response.json();
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

const REQUEST_TIMEOUT = 8000;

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

export function recordStageGuess(_player, stage, word) {
  return enqueue('/api/stages/guess', {
    booth: stage.booth,
    word,
  });
}

export function recordStageFinish(
  _player,
  stage,
  { won, code = null, tries, foundWord = null },
) {
  return enqueue('/api/stages/finish', {
    booth: stage.booth,
    won,
    code,
    tries,
    foundWord,
  });
}

export function recordStageAbandon(_player, stage) {
  return enqueue('/api/stages/abandon', {
    booth: stage.booth,
  });
}

export async function fetchSession() {
  return authRequest('/api/auth/me', { method: 'GET' });
}

export async function registerManual({ name, email, password }) {
  return authRequest('/api/auth/register', {
    method: 'POST',
    body: { name, email, password },
  });
}

export async function loginManual({ email, password }) {
  return authRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
}

export async function loginGoogle(accessToken) {
  return authRequest('/api/auth/google', {
    method: 'POST',
    body: { accessToken },
  });
}

export async function logoutSession() {
  return authRequest('/api/auth/logout', { method: 'POST', body: {} });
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

function enqueue(pathname, payload) {
  queue = queue.then(() => post(pathname, payload)).catch(() => null);
  return queue;
}

async function authRequest(pathname, { method = 'POST', body = null } = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const response = await fetch(pathname, {
      method,
      headers: body === null ? undefined : { 'Content-Type': 'application/json' },
      body: body === null ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      const error = new Error(payload?.error || 'The request could not be completed.');
      error.status = response.status;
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
    const response = await fetch(pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
      keepalive: true,
      signal: controller.signal,
    });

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

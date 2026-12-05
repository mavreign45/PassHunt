import {
  abandonAttempt,
  buildDashboard,
  findBoothByCode,
  finishAttempt,
  normalizeStore,
  playerProgress,
  recordGuess,
  registerBooth,
  startAttempt,
} from './worker/engine.js';
import {
  bearerToken,
  clearHostCookie,
  createHostToken,
  getHostSession,
  hostCookie,
  isProfilePicture,
  json,
  normalizeEmail,
  passwordMatches,
  readJson,
  requestOriginAllowed,
  safeGooglePicture,
  sanitizeName,
  serverError,
  hashToken,
  SECURITY_HEADERS,
} from './worker/http.js';

const HOST_SESSION_SECONDS = 12 * 60 * 60;
const AUTH_CACHE_MS = 60 * 1000;
const MUSIC_FILES = [
  'BlankSpace.mp3',
  'BreakFree.mp3',
  'CP2077.mp3',
  'Gnarly.mp3',
  'Gurenge.mp3',
  'IBetMyLife.mp3',
  'LoveMeHarder.mp3',
  'Megalovania.mp3',
  'Starboy.mp3',
  'Style.mp3',
  'SuperMario.mp3',
];

const MUSIC_TITLES = Object.freeze({
  'blankspace.mp3': 'Blank Space',
  'breakfree.mp3': 'Break Free',
  'cp2077.mp3': 'I Really Want to Stay At Your House',
  'gnarly.mp3': 'Gnarly',
  'gurenge.mp3': 'Gurenge',
  'ibetmylife.mp3': 'I Bet My Life',
  'lovemeharder.mp3': 'Love Me Harder',
  'megalovania.mp3': 'Megalovania',
  'starboy.mp3': 'Starboy',
  'style.mp3': 'Style',
  'supermario.mp3': 'Super Mario Bros. Theme',
});

function musicTitle(fileName) {
  const known = MUSIC_TITLES[String(fileName).toLowerCase()];

  if (known) {
    return known;
  }

  return String(fileName)
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim() || 'Music';
}

const playerAuthCache = new Map();
const hostLoginFailures = new Map();
const signupAttempts = new Map();
const SIGNUP_WINDOW_MS = 10 * 60 * 1000;
const SIGNUP_MAX_ATTEMPTS = 60;

function now() {
  return new Date().toISOString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function supabaseHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    ...extra,
  };
}

async function rest(env, path, { method = 'GET', body, prefer, headers = {} } = {}) {
  const requestHeaders = supabaseHeaders(env, headers);

  if (body !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  if (prefer) {
    requestHeaders.Prefer = prefer;
  }

  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const error = new Error(
      data?.message || data?.error_description || `Supabase request failed (${response.status}).`,
    );
    error.status = response.status;
    error.details = data;
    throw error;
  }

  return { data, headers: response.headers, status: response.status };
}

async function getAuthUser(env, token) {
  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    return null;
  }

  return response.json();
}

async function getProfile(env, userId) {
  const { data } = await rest(
    env,
    `profiles?id=eq.${encodeURIComponent(userId)}&select=*`,
  );
  return data?.[0] || null;
}

async function upsertProfile(env, profile) {
  const { data } = await rest(env, 'profiles?on_conflict=id', {
    method: 'POST',
    body: profile,
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  return data?.[0] || null;
}

async function updateProfile(env, userId, patch) {
  const { data } = await rest(
    env,
    `profiles?id=eq.${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: patch,
      prefer: 'return=representation',
    },
  );
  return data?.[0] || null;
}

function profilePictureFromAuthUser(user) {
  const metadata = user?.user_metadata || {};
  return safeGooglePicture(metadata.avatar_url || metadata.picture || '');
}

function profileNameFromAuthUser(user) {
  const metadata = user?.user_metadata || {};
  const requested = sanitizeName(
    metadata.name || metadata.full_name || metadata.display_name || '',
  );

  if (requested) {
    return requested;
  }

  const email = normalizeEmail(user?.email || '');
  const local = email ? sanitizeName(email.split('@')[0].replace(/[._-]+/g, ' ')) : '';
  return local || 'Hunter';
}

function playerIdForAuthUser(userId) {
  const clean = String(userId || '').replace(/[^A-Za-z0-9_-]/g, '');
  return `P-${clean}`.slice(0, 40);
}

function profileToUser(profile) {
  if (!profile) {
    return null;
  }

  return {
    id: profile.id,
    playerId: profile.player_id,
    name: profile.name,
    email: profile.email || '',
    picture: profile.picture || '',
    provider: profile.provider === 'google' ? 'google' : 'manual',
    passPhrase: Array.isArray(profile.pass_phrase) ? profile.pass_phrase.slice(0, 5) : null,
  };
}

function publicUser(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.playerId,
    name: user.name,
    email: user.email,
    picture: user.picture,
    source: user.provider === 'google' ? 'google' : 'manual',
    passPhrase: user.passPhrase,
  };
}

async function ensureProfile(env, authUser) {
  const existing = await getProfile(env, authUser.id);
  const rawEmail = normalizeEmail(authUser.email || '');
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : '';
  const provider = authUser.app_metadata?.provider === 'google' ? 'google' : 'manual';
  const picture = profilePictureFromAuthUser(authUser);
  const name = existing?.name || profileNameFromAuthUser(authUser);
  const timestamp = now();

  const profile = {
    id: authUser.id,
    player_id: existing?.player_id || playerIdForAuthUser(authUser.id),
    name,
    email: email || existing?.email || '',
    provider: existing?.provider || provider,
    picture: existing?.picture || picture || null,
    pass_phrase: Array.isArray(existing?.pass_phrase) ? existing.pass_phrase : null,
    created_at: existing?.created_at || timestamp,
    last_login: timestamp,
  };

  const needsWrite =
    !existing ||
    existing.email !== profile.email ||
    existing.provider !== profile.provider ||
    existing.name !== profile.name ||
    (existing.picture || null) !== profile.picture;

  const saved = needsWrite ? await upsertProfile(env, profile) : existing;
  return profileToUser(saved);
}

async function getPlayerUser(request, env) {
  const token = bearerToken(request);

  if (!token) {
    return null;
  }

  const cacheKey = await hashToken(token);
  const cached = playerAuthCache.get(cacheKey);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  const authUser = await getAuthUser(env, token);

  if (!authUser?.id) {
    playerAuthCache.delete(cacheKey);
    return null;
  }

  const user = await ensureProfile(env, authUser);
  playerAuthCache.set(cacheKey, {
    user,
    expiresAt: Date.now() + AUTH_CACHE_MS,
  });

  if (playerAuthCache.size > 1000) {
    const timestamp = Date.now();
    for (const [key, entry] of playerAuthCache) {
      if (entry.expiresAt <= timestamp) {
        playerAuthCache.delete(key);
      }
    }
  }

  return user;
}

async function requirePlayer(request, env) {
  const user = await getPlayerUser(request, env);

  if (!user) {
    return { error: json({ error: 'Please sign in first.' }, 401) };
  }

  return { user };
}

async function getStateRow(env) {
  const { data } = await rest(env, 'app_state?id=eq.1&select=state,updated_at');
  return data?.[0] || null;
}

async function saveStateRow(env, state, expectedUpdatedAt) {
  const updatedAt = now();

  if (!expectedUpdatedAt) {
    try {
      const { data } = await rest(env, 'app_state', {
        method: 'POST',
        body: { id: 1, state, updated_at: updatedAt },
        prefer: 'return=representation',
      });
      return data?.[0] || null;
    } catch (error) {
      if (error.status === 409) {
        return null;
      }
      throw error;
    }
  }

  const { data } = await rest(
    env,
    `app_state?id=eq.1&updated_at=eq.${encodeURIComponent(expectedUpdatedAt)}`,
    {
      method: 'PATCH',
      body: { state, updated_at: updatedAt },
      prefer: 'return=representation',
    },
  );

  return data?.[0] || null;
}

async function mutateState(env, mutator) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const row = await getStateRow(env);
    const store = normalizeStore(row?.state || {});
    const result = mutator(store);

    if (result?.error) {
      return result;
    }

    const saved = await saveStateRow(env, store, row?.updated_at || null);

    if (saved) {
      return result;
    }

    await sleep(20 + Math.random() * 50);
  }

  throw new Error('The event state changed too often. Try again.');
}

async function countProfiles(env) {
  const { data } = await rest(env, 'profiles?select=id');
  return Array.isArray(data) ? data.length : 0;
}

function hostFailureKey(request) {
  return (
    request.headers.get('cf-connecting-ip') ||
    String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'unknown'
  );
}

function hostLoginBlocked(key) {
  const record = hostLoginFailures.get(key);

  if (!record) {
    return false;
  }

  if (record.resetAt <= Date.now()) {
    hostLoginFailures.delete(key);
    return false;
  }

  return record.count >= 8;
}

function recordHostFailure(key) {
  const current = hostLoginFailures.get(key);

  if (!current || current.resetAt <= Date.now()) {
    hostLoginFailures.set(key, { count: 1, resetAt: Date.now() + 10 * 60 * 1000 });
    return;
  }

  current.count += 1;
}

function clearHostFailures(key) {
  hostLoginFailures.delete(key);
}

function signupBlocked(key) {
  const record = signupAttempts.get(key);

  if (!record) {
    return false;
  }

  if (record.resetAt <= Date.now()) {
    signupAttempts.delete(key);
    return false;
  }

  return record.count >= SIGNUP_MAX_ATTEMPTS;
}

function recordSignupAttempt(key) {
  const current = signupAttempts.get(key);

  if (!current || current.resetAt <= Date.now()) {
    signupAttempts.set(key, { count: 1, resetAt: Date.now() + SIGNUP_WINDOW_MS });
    return;
  }

  current.count += 1;
}

function musicTracks() {
  return MUSIC_FILES.map((name) => ({
    id: `assets/${name}`,
    name,
    title: musicTitle(name),
    url: `/assets/${encodeURIComponent(name)}`,
    default: name === 'Megalovania.mp3',
  })).sort(
    (left, right) =>
      Number(right.default) - Number(left.default) || left.name.localeCompare(right.name),
  );
}

function storageTarget(env) {
  let host = '';

  try {
    host = new URL(env.SUPABASE_URL).host;
  } catch {
    host = env.SUPABASE_URL;
  }

  return { kind: 'supabase', host, database: 'profiles + app_state' };
}

async function createConfirmedAuthUser(env, { email, password, name }) {
  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { name },
    }),
  });
  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const message = String(data?.msg || data?.message || data?.error_description || '');
    const code = String(data?.code || data?.error_code || '');

    if (
      response.status === 422 ||
      code === 'email_exists' ||
      /already|registered|exists/i.test(message)
    ) {
      const error = new Error(
        'That email is already registered. If it uses Google, continue with Google instead.',
      );
      error.status = 409;
      throw error;
    }

    const error = new Error('Account creation is temporarily unavailable. Try again.');
    error.status = response.status >= 500 ? 502 : 400;
    throw error;
  }

  if (!data?.id) {
    const error = new Error('Account creation is temporarily unavailable. Try again.');
    error.status = 502;
    throw error;
  }

  return data;
}

async function signInWithPasswordGrant(env, email, password) {
  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });
  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok || !data?.access_token || !data?.refresh_token) {
    const error = new Error('Account created. Please log in with your new password.');
    error.status = 502;
    throw error;
  }

  return data;
}

async function handleAuthRegister(request, env) {
  const key = hostFailureKey(request);

  if (signupBlocked(key)) {
    return json({ error: 'Too many sign-up attempts. Try again later.' }, 429);
  }

  recordSignupAttempt(key);

  const body = await readJson(request);
  const name = sanitizeName(body.name);
  const email = normalizeEmail(body.email);
  const password = String(body.password ?? '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) {
    return json({ error: 'Enter a valid email address.' }, 400);
  }

  if (name.length < 2) {
    return json({ error: 'Use a display name between 2 and 24 characters.' }, 400);
  }

  if (
    password.length < 10 ||
    password.length > 128 ||
    !/[a-z]/i.test(password) ||
    !/[0-9]/.test(password)
  ) {
    return json({ error: 'Use at least 10 characters with one letter and one number.' }, 400);
  }

  await createConfirmedAuthUser(env, { email, password, name });
  const session = await signInWithPasswordGrant(env, email, password);

  return json({
    ok: true,
    session: {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: session.expires_in,
      token_type: session.token_type,
    },
  });
}

async function handleAuthMe(request, env) {
  const user = await getPlayerUser(request, env);

  if (!user) {
    return json({ authenticated: false });
  }

  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});

  return json({
    authenticated: true,
    user: publicUser(user),
    progress: playerProgress(store, user.playerId),
  });
}

async function handleProfilePhoto(request, env, user) {
  const body = await readJson(request);
  const picture = String(body.picture ?? '');

  if (!isProfilePicture(picture)) {
    return json({ error: 'Choose a valid cropped image under 300 KB.' }, 400);
  }

  const updated = await updateProfile(env, user.id, { picture });
  playerAuthCache.clear();
  const updatedUser = profileToUser(updated);
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});

  return json({
    ok: true,
    user: publicUser(updatedUser),
    progress: playerProgress(store, updatedUser.playerId),
  });
}

async function handleProfileReset(request, env, user) {
  const result = await mutateState(env, (store) => {
    const before = store.attempts.length;
    store.attempts = store.attempts.filter(
      (attempt) => attempt.playerId !== user.playerId,
    );
    return { removedAttempts: before - store.attempts.length };
  });

  await updateProfile(env, user.id, { pass_phrase: null }).catch(() => null);
  playerAuthCache.clear();

  return json({
    ok: true,
    removedAttempts: result.removedAttempts,
    progress: { stages: {}, verified: false },
  });
}

async function handleProfilePassPhrase(request, env, user) {
  const body = await readJson(request);
  const words = Array.isArray(body.words)
    ? body.words.map((word) => String(word ?? '').trim().toLowerCase()).slice(0, 5)
    : [];

  if (words.length !== 5 || words.some((word) => !/^[a-z]{1,24}$/.test(word))) {
    return json({ error: 'That Pass sentence is not valid.' }, 400);
  }

  await updateProfile(env, user.id, { pass_phrase: words });
  playerAuthCache.clear();
  return json({ ok: true, passPhrase: words });
}

async function handleStageStart(request, env, user) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const attempt = startAttempt(store, {
      ...body,
      playerId: user.playerId,
      playerName: user.name,
    });

    return attempt ? { attempt } : { error: 400 };
  });

  if (result.error) {
    return json({ error: 'The stage details are not valid.' }, result.error);
  }

  return json({
    ok: true,
    attemptId: result.attempt.id,
    booth: result.attempt.booth,
    startedAt: result.attempt.startedAt,
  });
}

async function handleStageGuess(request, env, user) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const guess = recordGuess(store, {
      ...body,
      playerId: user.playerId,
    });

    return guess.error ? guess : { guess };
  });

  if (result.error) {
    return json({ error: 'That guess could not be recorded.' }, result.error);
  }

  return json({
    ok: true,
    result: result.guess.result,
    status: result.guess.status,
    guessCount: result.guess.guessCount,
  });
}

async function handleStageFinish(request, env, user) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const attempt = finishAttempt(store, {
      ...body,
      playerId: user.playerId,
    });

    return attempt ? { attempt } : { error: 404 };
  });

  if (result.error) {
    return json({ error: 'That stage attempt was not found.' }, result.error);
  }

  return json({
    ok: true,
    status: result.attempt.status,
    code: result.attempt.code,
  });
}

async function handleStageAbandon(request, env, user) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const attempt = abandonAttempt(store, {
      ...body,
      playerId: user.playerId,
    });

    return attempt ? { attempt } : { error: 404 };
  });

  if (result.error) {
    return json({ error: 'That stage attempt was not found.' }, result.error);
  }

  return json({ ok: true, status: result.attempt.status });
}

async function handleBoothRegister(request, env) {
  const body = await readJson(request);
  const result = await mutateState(env, (store) => {
    const booth = registerBooth(
      store,
      body.id,
      body.title,
      body.game,
      body.letters,
      body.code,
    );

    if (!booth) {
      return { error: 400 };
    }

    if (booth.conflict) {
      return { conflict: booth.booth };
    }

    if (booth.codeConflict) {
      return { codeConflict: booth.booth, code: booth.code };
    }

    return { booth, warning: booth.warning || null };
  });

  if (result.error) {
    return json({ error: 'The booth details are not valid.' }, result.error);
  }

  if (result.conflict) {
    return json(
      {
        error: `Booth ${result.conflict.id} is already registered as ${String(
          result.conflict.game,
        ).toUpperCase()}. Use a new booth ID or keep its existing game and letters.`,
        booth: result.conflict,
      },
      409,
    );
  }

  if (result.codeConflict) {
    return json(
      {
        error: `That booth code is already used by booth ${result.codeConflict.id}. Choose a different code.`,
        booth: result.codeConflict,
        code: result.code,
      },
      409,
    );
  }

  return json({ ok: true, booth: result.booth, warning: result.warning || null });
}

async function handleHostLogin(request, env) {
  const key = hostFailureKey(request);

  if (hostLoginBlocked(key)) {
    return json({ error: 'Too many attempts. Try again later.' }, 429);
  }

  if (!env.HOST_COOKIE_SECRET) {
    return json({ error: 'HOST_COOKIE_SECRET is not configured.' }, 500);
  }

  if (String(env.HOST_PASSWORD || '').length < 10) {
    return json({ error: 'HOST_PASSWORD must be at least 10 characters.' }, 500);
  }

  const body = await readJson(request);
  const username = String(body.username ?? '').trim();

  if (
    username !== String(env.HOST_USER || 'admin') ||
    !(await passwordMatches(body.password, env.HOST_PASSWORD))
  ) {
    recordHostFailure(key);
    return json({ error: 'Incorrect username or password.' }, 401);
  }

  clearHostFailures(key);
  const token = await createHostToken(env);
  return json(
    { ok: true },
    200,
    { 'Set-Cookie': hostCookie(request, token, HOST_SESSION_SECONDS) },
  );
}

async function handleHostDashboard(request, env) {
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});
  const dashboard = buildDashboard(store, env);
  return json(dashboard);
}

async function handleHostDiagnostics(request, env) {
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});
  const profiles = await countProfiles(env);

  return json({
    generatedAt: now(),
    storage: 'supabase',
    target: storageTarget(env),
    database: {
      profiles,
      stateBytes: row?.state ? JSON.stringify(row.state).length : 0,
      stateUpdatedAt: row?.updated_at || null,
    },
    state: {
      players: Object.keys(store.players).length,
      booths: Object.keys(store.booths).length,
      attempts: store.attempts.length,
    },
    build: env.BUILD_ID || 'worker-1',
    save: { healthy: true, lastError: null, lastSavedAt: now() },
  });
}

async function handleBoothLookup(request, env, url) {
  const row = await getStateRow(env);
  const store = normalizeStore(row?.state || {});
  const booth = findBoothByCode(store, url.searchParams.get('code'));

  if (!booth) {
    return json({ error: 'No booth matches that code.' }, 404);
  }

  return json({
    booth: {
      id: booth.id,
      title: booth.title,
      game: booth.game,
      letters: booth.letters,
      word: booth.word || null,
    },
  });
}

async function handleApi(request, env, url) {
  if (request.method === 'POST' && !requestOriginAllowed(request, url)) {
    return json({ error: 'Request origin is not allowed.' }, 403);
  }

  if (request.method === 'GET' && url.pathname === '/api/config') {
    return json({
      supabaseUrl: env.SUPABASE_URL,
      supabaseAnonKey: env.SUPABASE_ANON_KEY,
      storage: 'supabase',
      storageHealthy: true,
    });
  }

  if (request.method === 'GET' && url.pathname === '/api/build') {
    return json({ build: env.BUILD_ID || 'worker-1' });
  }

  if (request.method === 'GET' && url.pathname === '/api/music') {
    return json({ tracks: musicTracks() });
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/me') {
    return handleAuthMe(request, env);
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/register') {
    return handleAuthRegister(request, env);
  }

  if (request.method === 'POST' && url.pathname === '/api/host/login') {
    return handleHostLogin(request, env);
  }

  if (request.method === 'POST' && url.pathname === '/api/host/logout') {
    return json({ ok: true }, 200, { 'Set-Cookie': clearHostCookie(request) });
  }

  if (request.method === 'GET' && url.pathname === '/api/host/session') {
    return json({ authenticated: Boolean(await getHostSession(request, env)) });
  }

  if (request.method === 'GET' && url.pathname === '/api/host/dashboard') {
    if (!(await getHostSession(request, env))) {
      return json({ error: 'Host login required.' }, 401);
    }
    return handleHostDashboard(request, env);
  }

  if (request.method === 'GET' && url.pathname === '/api/host/diagnostics') {
    if (!(await getHostSession(request, env))) {
      return json({ error: 'Host login required.' }, 401);
    }
    return handleHostDiagnostics(request, env);
  }

  if (request.method === 'POST' && url.pathname === '/api/booths') {
    if (!(await getHostSession(request, env))) {
      return json({ error: 'Host login required.' }, 401);
    }
    return handleBoothRegister(request, env);
  }

  if (request.method === 'GET' && url.pathname === '/api/booths/resolve') {
    return handleBoothLookup(request, env, url);
  }

  const player = await requirePlayer(request, env);

  if (player.error) {
    return player.error;
  }

  if (request.method === 'POST' && url.pathname === '/api/profile/photo') {
    return handleProfilePhoto(request, env, player.user);
  }

  if (request.method === 'POST' && url.pathname === '/api/profile/passphrase') {
    return handleProfilePassPhrase(request, env, player.user);
  }

  if (request.method === 'POST' && url.pathname === '/api/profile/reset') {
    return handleProfileReset(request, env, player.user);
  }

  if (request.method === 'POST' && url.pathname === '/api/stages/start') {
    return handleStageStart(request, env, player.user);
  }

  if (request.method === 'POST' && url.pathname === '/api/stages/guess') {
    return handleStageGuess(request, env, player.user);
  }

  if (request.method === 'POST' && url.pathname === '/api/stages/finish') {
    return handleStageFinish(request, env, player.user);
  }

  if (request.method === 'POST' && url.pathname === '/api/stages/abandon') {
    return handleStageAbandon(request, env, player.user);
  }

  return json({ error: 'API route not found.' }, 404);
}

function safeAssetPath(pathname) {
  let decoded;

  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  if (!decoded || decoded.includes('\0')) {
    return null;
  }

  if (decoded === '/' || decoded === '') {
    return '/index.html';
  }

  if (decoded === '/host' || decoded === '/host/') {
    return '/host.html';
  }

  if (decoded === '/index.html' || decoded === '/host.html') {
    return decoded;
  }

  if (!/^\/(css|js|assets)\//.test(decoded)) {
    return null;
  }

  if (
    decoded
      .split(/[\\/]/)
      .some((segment) => segment === '..' || segment.startsWith('.'))
  ) {
    return null;
  }

  return decoded;
}

async function serveAsset(request, env, url, pathname) {
  const assetUrl = new URL(pathname + url.search, url.origin);
  const assetRequest = new Request(assetUrl.toString(), {
    method: request.method,
    headers: request.headers,
  });
  const response = await env.ASSETS.fetch(assetRequest);
  const headers = new Headers(response.headers);

  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (url.pathname === '/health') {
        try {
          await rest(env, 'app_state?id=eq.1&select=id');
          return json({
            ok: true,
            storage: 'supabase',
            database: 'connected',
            save: 'ok',
          });
        } catch (error) {
          return json(
            {
              ok: false,
              storage: 'supabase',
              database: 'unavailable',
            },
            503,
          );
        }
      }

      if (url.pathname.startsWith('/api/')) {
        return await handleApi(request, env, url);
      }

      const assetPath = safeAssetPath(url.pathname);

      if (!assetPath) {
        return json({ error: 'Not found.' }, 404);
      }

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return json({ error: 'Method not allowed.' }, 405);
      }

      return await serveAsset(request, env, url, assetPath);
    } catch (error) {
      console.error('[worker]', error);
      return serverError(error);
    }
  },
};

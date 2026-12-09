const SUPABASE_VENDOR_URL = '/js/vendor/supabase.js?v=2.57.4';

let configPromise = null;
let client = null;
let initResult = null;
let initPromise = null;

// Supabase uses the Web Locks API for token refresh. Its built-in immediate
// `ifAvailable` path throws when another tab briefly owns the lock, which
// surfaces as an unhandled rejection. This lock keeps cross-tab safety where
// available but simply skips an immediate refresh when another tab owns it.
export function createAuthLock() {
  let tabQueue = Promise.resolve();

  const queueInTab = (fn) => {
    const run = tabQueue.then(() => fn());
    tabQueue = run.catch(() => {});
    return run;
  };

  return async (name, acquireTimeout, fn) => {
    const lockManager = globalThis.navigator?.locks;

    if (lockManager?.request) {
      if (acquireTimeout === 0) {
        try {
          return await lockManager.request(
            name,
            { mode: 'exclusive', ifAvailable: true },
            async (lock) => (lock ? fn() : undefined),
          );
        } catch {
          // Another tab owns the lock or the browser refused the request.
          // Skipping this tick is safe; the next refresh tick retries.
          return undefined;
        }
      }

      if (acquireTimeout < 0) {
        return lockManager.request(name, { mode: 'exclusive' }, () => fn());
      }

      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), acquireTimeout);

      try {
        return await lockManager.request(
          name,
          { mode: 'exclusive', signal: controller.signal },
          () => fn(),
        );
      } catch (error) {
        if (controller.signal.aborted) {
          const timeout = new Error(`Timed out acquiring auth lock "${name}".`);
          timeout.isAcquireTimeout = true;
          throw timeout;
        }

        throw error;
      } finally {
        window.clearTimeout(timer);
      }
    }

    return queueInTab(fn);
  };
}

async function loadConfig() {
  if (!configPromise) {
    configPromise = fetch('/api/config', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Config request failed (${response.status}).`);
        }

        return response.json();
      })
      .catch((error) => {
        configPromise = null;
        throw error;
      });
  }

  return configPromise;
}

async function ensureSupabaseLibrary() {
  if (window.supabase?.createClient) {
    return true;
  }

  await new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = SUPABASE_VENDOR_URL;
    script.async = true;
    script.addEventListener('load', resolve, { once: true });
    script.addEventListener('error', resolve, { once: true });
    document.head.append(script);
  });

  return Boolean(window.supabase?.createClient);
}

export async function initializeSupabase() {
  if (initResult) {
    return initResult;
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      const config = await loadConfig();
      const url = String(config?.supabaseUrl || '').trim();
      const anonKey = String(config?.supabaseAnonKey || '').trim();

      if (!url || !anonKey) {
        throw new Error('Supabase is not configured on this server.');
      }

      if (!(await ensureSupabaseLibrary())) {
        throw new Error(
          'The Supabase client could not be loaded. Redeploy with js/vendor/supabase.js or clear the Cloudflare cache.',
        );
      }

      client = window.supabase.createClient(url, anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
          lock: createAuthLock(),
        },
      });

      initResult = { ready: true, client };
      return initResult;
    } catch (error) {
      return {
        ready: false,
        error: error.message || 'Supabase could not be initialized.',
      };
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export function getSupabase() {
  return client;
}

export async function getSession() {
  if (!client) {
    return null;
  }

  const { data, error } = await client.auth.getSession();

  if (error) {
    return null;
  }

  return data?.session || null;
}

export async function getAccessToken() {
  const session = await getSession();
  return session?.access_token || '';
}

export async function signUpManual({ name, email, password }) {
  if (!client) {
    throw new Error('Supabase is not ready.');
  }

  const response = await fetch('/api/auth/register', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(payload?.error || `Account creation failed (${response.status}).`);
  }

  if (!payload?.session?.access_token || !payload?.session?.refresh_token) {
    throw new Error('Account created, but the session could not be started. Please log in.');
  }

  const { data, error } = await client.auth.setSession({
    access_token: payload.session.access_token,
    refresh_token: payload.session.refresh_token,
  });

  if (error) {
    throw new Error(error.message || 'Account created, but sign-in failed. Please log in.');
  }

  return data;
}

export async function signInManual({ email, password }) {
  if (!client) {
    throw new Error('Supabase is not ready.');
  }

  const { data, error } = await client.auth.signInWithPassword({ email, password });

  if (error) {
    throw new Error(error.message || 'Sign-in failed.');
  }

  return data;
}

export async function signInWithGoogle() {
  if (!client) {
    throw new Error('Supabase is not ready.');
  }

  const redirectTo = window.location.origin;
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo },
  });

  if (error) {
    throw new Error(error.message || 'Google sign-in failed.');
  }
}

export async function signOutSupabase() {
  if (!client) {
    return;
  }

  try {
    await client.auth.signOut();
  } catch {
    try {
      await client.auth.signOut({ scope: 'local' });
    } catch {
      // The local player cache is cleared by the caller regardless.
    }
  }
}

export function onAuthStateChange(callback) {
  return client?.auth.onAuthStateChange(callback) || null;
}

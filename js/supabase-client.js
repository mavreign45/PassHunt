let configPromise = null;
let client = null;
let initResult = null;
let initPromise = null;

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

      if (!window.supabase?.createClient) {
        throw new Error('The Supabase client could not be loaded.');
      }

      client = window.supabase.createClient(url, anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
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

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      data: { name },
    },
  });

  if (error) {
    throw new Error(error.message || 'Account creation failed.');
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

  const redirectTo = window.location.href.split('#')[0];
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

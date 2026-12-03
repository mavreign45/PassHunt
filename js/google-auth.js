const GIS_SOURCE = 'https://accounts.google.com/gsi/client';

let configPromise = null;
let gisPromise = null;
let tokenClient = null;
let pendingRequest = null;

async function loadConfig() {
  if (!configPromise) {
    configPromise = fetch('/api/config', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
  }

  return configPromise;
}

function loadGis() {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }

  if (gisPromise) {
    return gisPromise;
  }

  gisPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SOURCE;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener(
      'error',
      () => {
        gisPromise = null;
        reject(new Error('Google sign-in could not be loaded.'));
      },
      { once: true },
    );
    document.head.append(script);
  });

  return gisPromise;
}

function handleTokenResponse(response) {
  const request = pendingRequest;
  pendingRequest = null;

  if (!request) {
    return;
  }

  if (response?.error) {
    request.reject(
      new Error(response.error_description || response.error || 'Google sign-in failed.'),
    );
    return;
  }

  request.resolve(response);
}

function handleTokenError(error) {
  const request = pendingRequest;
  pendingRequest = null;

  if (!request) {
    return;
  }

  request.reject(
    new Error(
      error?.type === 'popup_closed'
        ? 'Google sign-in was closed.'
        : error?.message || 'Google sign-in could not start.',
    ),
  );
}

export async function prepareGoogleAuth() {
  const config = await loadConfig();
  const clientId = String(config?.googleClientId ?? '').trim();

  if (!clientId) {
    return {
      ready: false,
      reason: 'not-configured',
      message: 'Google login is not configured on this server.',
    };
  }

  try {
    await loadGis();

    if (!window.google?.accounts?.oauth2) {
      throw new Error('Google sign-in is unavailable in this browser.');
    }

    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'openid email profile',
      callback: handleTokenResponse,
      error_callback: handleTokenError,
    });

    return { ready: true, clientId };
  } catch (error) {
    return {
      ready: false,
      reason: 'load-failed',
      message: error.message || 'Google sign-in could not be prepared.',
    };
  }
}

export function startGoogleLogin() {
  if (!tokenClient) {
    return Promise.reject(new Error('Google sign-in is not ready.'));
  }

  if (pendingRequest) {
    return Promise.reject(new Error('Google sign-in is already open.'));
  }

  const token = new Promise((resolve, reject) => {
    pendingRequest = { resolve, reject };

    try {
      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (error) {
      pendingRequest = null;
      reject(error);
    }
  });

  return token.then(async (response) => {
    if (!response?.access_token) {
      throw new Error('Google did not return a sign-in token.');
    }

    const profileResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${response.access_token}` },
    });

    try {
      window.google?.accounts?.oauth2?.revoke?.(response.access_token, () => {});
    } catch {
      // Revoking is a privacy nicety; the profile is already loaded.
    }

    if (!profileResponse.ok) {
      throw new Error('Your Google profile could not be loaded.');
    }

    const profile = await profileResponse.json();

    if (!profile?.sub) {
      throw new Error('Google did not return an account ID.');
    }

    return {
      sub: String(profile.sub),
      name: String(profile.name || ''),
      email: String(profile.email || ''),
      picture: String(profile.picture || ''),
    };
  });
}

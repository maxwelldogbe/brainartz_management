import { paths } from 'src/routes/paths';

import axios, { endpoints, setUnauthorizedHandler } from 'src/utils/axios';

import { STORAGE_KEY, REFRESH_STORAGE_KEY } from './constant';

// ----------------------------------------------------------------------

export function jwtDecode(token) {
  try {
    if (!token) return null;

    const parts = token.split('.');
    if (parts.length < 2) {
      throw new Error('Invalid token!');
    }

    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(base64));

    return decoded;
  } catch (error) {
    console.error('Error decoding token:', error);
    throw error;
  }
}

// ----------------------------------------------------------------------

export function isValidToken(accessToken) {
  if (!accessToken) {
    return false;
  }

  try {
    const decoded = jwtDecode(accessToken);

    if (!decoded || !('exp' in decoded)) {
      return false;
    }

    const currentTime = Date.now() / 1000;

    return decoded.exp > currentTime;
  } catch (error) {
    console.error('Error during token validation:', error);
    return false;
  }
}

// ----------------------------------------------------------------------

// Keep the session alive: renew the access token shortly before it expires using
// the refresh token, instead of signing the user out. Only when renewal fails
// (refresh token expired or revoked) is the user sent back to sign in.

const RENEW_BEFORE_MS = 60 * 1000;
let renewTimer = null;
let renewing = null;

function clearStoredSession() {
  sessionStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(REFRESH_STORAGE_KEY);
  delete axios.defaults.headers.common.Authorization;
}

function scheduleRenewal(accessToken) {
  clearTimeout(renewTimer);
  const decoded = jwtDecode(accessToken);
  if (!decoded || !('exp' in decoded)) {
    throw new Error('Invalid access token!');
  }
  const delay = Math.max(decoded.exp * 1000 - Date.now() - RENEW_BEFORE_MS, 5 * 1000);
  renewTimer = setTimeout(() => {
    refreshAccessToken().catch(() => {});
  }, delay);
}

function goToSignIn() {
  if (!window.location.pathname.startsWith(paths.auth.jwt.signIn)) {
    const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `${paths.auth.jwt.signIn}?returnTo=${returnTo}`;
  }
}

/**
 * Exchange the refresh token for a new access token. Concurrent callers share one request.
 * Resolves to the new access token; on failure clears the session and redirects to sign in.
 */
export function refreshAccessToken() {
  if (renewing) return renewing;
  const refresh = sessionStorage.getItem(REFRESH_STORAGE_KEY);
  if (!refresh) {
    clearStoredSession();
    goToSignIn();
    return Promise.reject(new Error('Session expired'));
  }
  renewing = axios
    .post(endpoints.auth.refresh, { refresh }, { skipAuthRefresh: true })
    .then(async (res) => {
      await setSession(res.data.access, res.data.refresh);
      return res.data.access;
    })
    .catch((error) => {
      clearTimeout(renewTimer);
      clearStoredSession();
      goToSignIn();
      throw error;
    })
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

// After the laptop sleeps or the tab sits in the background, timers can fire late:
// renew as soon as the page is visible again if the token is close to expiring.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    const token = sessionStorage.getItem(STORAGE_KEY);
    if (document.visibilityState !== 'visible' || !token) return;
    try {
      const { exp } = jwtDecode(token);
      if (exp * 1000 - Date.now() < RENEW_BEFORE_MS) refreshAccessToken().catch(() => {});
    } catch {
      // ignore malformed token; the next request will sort it out
    }
  });
}

// A request rejected with 401 (expired token) renews the session once and is retried.
setUnauthorizedHandler(refreshAccessToken);

// ----------------------------------------------------------------------

export async function setSession(accessToken, refreshToken) {
  try {
    if (accessToken) {
      sessionStorage.setItem(STORAGE_KEY, accessToken);
      if (refreshToken) {
        sessionStorage.setItem(REFRESH_STORAGE_KEY, refreshToken);
      }

      axios.defaults.headers.common.Authorization = `Bearer ${accessToken}`;

      scheduleRenewal(accessToken);
    } else {
      clearTimeout(renewTimer);
      clearStoredSession();
    }
  } catch (error) {
    console.error('Error during set session:', error);
    throw error;
  }
}

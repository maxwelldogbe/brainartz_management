import axios, { endpoints } from 'src/utils/axios';

import { setSession } from './utils';
import { REFRESH_STORAGE_KEY } from './constant';

const getErrorMessage = (error, fallbackMessage) => {
  if (typeof error === 'string') return error;

  if (error?.non_field_errors?.length) return error.non_field_errors[0];
  if (error?.detail) return error.detail;

  if (error && typeof error === 'object') {
    const firstFieldErrors = Object.values(error).find((value) => Array.isArray(value) && value.length);
    if (firstFieldErrors) return firstFieldErrors[0];
  }

  return fallbackMessage;
};

/** **************************************
 * Sign in
 *************************************** */
export const signInWithPassword = async ({ email, password }) => {
  try {
    const params = { email, password };

    const res = await axios.post(endpoints.auth.signIn, params);

    const { access, refresh } = res.data;

    if (!access) {
      throw new Error('Access token not found in response');
    }

    await setSession(access, refresh);
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Unable to sign in'));
  }
};

/** **************************************
 * Sign up (from an invitation)
 *************************************** */

/** Check an invitation before showing the form. Resolves to { email, phone, expires_at }. */
export const checkInvitation = async (invitationToken) => {
  try {
    const res = await axios.get(`${endpoints.auth.inviteRegister}${invitationToken}/`, { skipAuthRefresh: true });
    return res.data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Unable to check this invitation'));
  }
};

/**
 * Create the worker account and sign in. On a validation error the thrown Error carries
 * `fields`: the server's message per field (first_name, username, email, password, re_password).
 */
export const signUp = async ({ invitationToken, firstName, lastName, username, email, password, confirmPassword }) => {
  const params = {
    first_name: firstName,
    last_name: lastName,
    username,
    email,
    password,
    re_password: confirmPassword,
  };

  let res;
  try {
    res = await axios.post(`${endpoints.auth.inviteRegister}${invitationToken}/`, params, { skipAuthRefresh: true });
  } catch (error) {
    const err = new Error(getErrorMessage(error, 'Unable to complete registration'));
    if (error && typeof error === 'object' && !error.detail) {
      err.fields = Object.fromEntries(
        Object.entries(error)
          .filter(([, value]) => Array.isArray(value) && value.length)
          .map(([key, value]) => [key, value[0]])
      );
    }
    throw err;
  }

  const { access, refresh } = res.data;
  if (!access) {
    throw new Error('Access token not found in response');
  }
  await setSession(access, refresh);
};

/** **************************************
 * Sign out
 *************************************** */
export const signOut = async () => {
  try {
    sessionStorage.removeItem(REFRESH_STORAGE_KEY);
    await setSession(null);
  } catch (error) {
    console.error('Error during sign out:', error);
    throw error;
  }
};

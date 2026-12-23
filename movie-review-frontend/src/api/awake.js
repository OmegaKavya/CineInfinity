import { api, looksAsleep, wakeBackend } from './client';

/**
 * A read that starts a sleeping server, waits for it, and asks once more.
 *
 * The first visitor after a quiet spell otherwise got an error for a server
 * that was merely starting. For reads only: a write that timed out may have
 * been stored, so it is not sent twice.
 */
export async function getAwake(path, config) {
  try {
    return await api.get(path, config);
  } catch (error) {
    if (!looksAsleep(error) || !(await wakeBackend())) throw error;
    return api.get(path, { ...config, timeout: 45000 });
  }
}

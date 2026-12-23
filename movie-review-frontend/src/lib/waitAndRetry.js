/** Seconds as a visitor would say them. */
export function waitText(seconds) {
  if (seconds <= 90) return `about ${Math.max(1, Math.round(seconds))} seconds`;
  if (seconds <= 90 * 60) return `about ${Math.round(seconds / 60)} minutes`;
  return `about ${Math.round(seconds / 3600)} hours`;
}

// AniList's limit covers one minute, so a wait of that length is worth sitting
// out. A longer one is another limit, and the visitor is told instead.
const LONGEST_WAIT_SECONDS = 75;
const MOST_WAITS = 3;

/**
 * Run a load made of many requests, and when a rate limit stops it, wait as
 * long as asked and run it again. What had already loaded is remembered by the
 * caller's own cache, so each run starts where the last one stopped.
 *
 * @param {() => Promise<T>} load
 * @param {{onWait?: (seconds:number) => void, stillWanted?: () => boolean}} [caller]
 *   onWait hears the length of each wait, and 0 when it is over
 * @template T
 */
export async function withWaits(load, { onWait, stillWanted = () => true } = {}) {
  for (let waits = 0; ; waits += 1) {
    try {
      return await load();
    } catch (error) {
      const seconds = error?.rateLimited && error.waitSeconds;
      if (!seconds || seconds > LONGEST_WAIT_SECONDS || waits === MOST_WAITS || !stillWanted()) throw error;
      onWait?.(seconds);
      await new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });
      if (!stillWanted()) throw error;
      onWait?.(0);
    }
  }
}

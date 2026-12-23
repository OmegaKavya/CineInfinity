import { useCallback, useEffect, useState } from 'react';
import { api, authHeaders, readableError } from '../api/client';
import { getAwake } from '../api/awake';
import { useAuth } from '../context/AuthContext';

/**
 * The signed-in user's saved titles.
 *
 * Loads once per sign-in and keeps the set in memory, so a poster can ask
 * "am I saved?" without a request per card. Signing out empties it rather
 * than leaving the previous account's list on screen.
 */
export function useWatchlist() {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  // The last save or removal that failed, so that it is reported beside the
  // film it was for and nowhere else.
  const [failure, setFailure] = useState({ movieId: null, message: '' });
  // Which ids have a request in flight, so a card can show its own pending
  // state without every other card going grey.
  const [pending, setPending] = useState(() => new Set());

  useEffect(() => {
    // Emptied before the next account's list arrives, not when it does: if
    // that load fails, the last account's films must not be left on screen.
    setItems([]);
    setError('');
    setFailure({ movieId: null, message: '' });
    if (!user) return undefined;

    let current = true;
    setLoading(true);

    (async () => {
      try {
        const { data } = await getAwake('/watchlist', await authHeaders(user));
        if (current) setItems(data.items || []);
      } catch (err) {
        if (current) setError(readableError(err, 'Could not load your watchlist.'));
      } finally {
        if (current) setLoading(false);
      }
    })();

    return () => {
      current = false;
    };
  }, [user, attempt]);

  const has = useCallback(
    (movieId) => items.some((item) => item.movieId === movieId),
    [items]
  );

  const markPending = (movieId, on) =>
    setPending((current) => {
      const next = new Set(current);
      if (on) next.add(movieId);
      else next.delete(movieId);
      return next;
    });

  /**
   * Save or unsave, chosen from what is currently stored.
   *
   * The list updates only after the server confirms. An optimistic toggle
   * would show a title as saved when the write had failed, and the next
   * reload would silently drop it.
   */
  const toggle = useCallback(
    async (film) => {
      if (!user || !film?.movieId) return false;
      const saved = items.some((item) => item.movieId === film.movieId);

      markPending(film.movieId, true);
      setFailure({ movieId: null, message: '' });
      try {
        if (saved) {
          await api.delete(
            `/watchlist/${encodeURIComponent(film.movieId)}`,
            await authHeaders(user)
          );
          setItems((current) => current.filter((item) => item.movieId !== film.movieId));
        } else {
          const { data } = await api.post('/watchlist', film, await authHeaders(user));
          // The server answers without an item when the film was already
          // saved, which this list may not know if it failed to load.
          setItems((current) => [
            data.item || film,
            ...current.filter((item) => item.movieId !== film.movieId),
          ]);
        }
        return true;
      } catch (err) {
        // Removed already, in another tab: what was asked for is true.
        if (saved && err?.response?.status === 404) {
          setItems((current) => current.filter((item) => item.movieId !== film.movieId));
          return true;
        }
        setFailure({
          movieId: film.movieId,
          message: readableError(err, 'Could not update your watchlist.'),
        });
        return false;
      } finally {
        markPending(film.movieId, false);
      }
    },
    [user, items]
  );

  return {
    items,
    loading,
    error,
    retry: () => setAttempt((n) => n + 1),
    failureFor: (movieId) => (failure.movieId === movieId ? failure.message : ''),
    has,
    toggle,
    isPending: (movieId) => pending.has(movieId),
    count: items.length,
  };
}

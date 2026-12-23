import { useEffect, useState } from 'react';
import { readableError } from '../api/client';
import { nextRows } from '../lib/nextRows';

const PAGE_SIZE = 20;
const EMPTY = { items: [], total: 0, hasMore: false, loading: false, loadingMore: false, error: '' };

/**
 * A long list of reviews, loaded a page at a time.
 *
 * What is returned always belongs to `key`: the last search's results, or the
 * last account's reviews, are never shown while the next ones load or in place
 * of ones that failed to.
 *
 * @param {*} key what the list is of; nothing is asked for while it is falsy
 * @param {(params:{page:number, limit:number}) => Promise<{data:object}>} ask
 * @param {string} failed what to say when the reason has no words of its own
 */
export function useReviewPages(key, ask, failed) {
  const [state, setState] = useState({ key: null, ...EMPTY });

  /** Change the list, unless it has become a list of something else since. */
  const update = (change) => setState((s) => (s.key === key ? { ...s, ...change(s) } : s));

  useEffect(() => {
    setState({ key, ...EMPTY, loading: Boolean(key) });
    if (!key) return undefined;

    let current = true;
    ask({ page: 1, limit: PAGE_SIZE })
      .then(({ data }) => {
        if (!current) return;
        update(() => ({
          items: data.items || [],
          total: data.total || 0,
          hasMore: Boolean(data.hasMore),
          loading: false,
        }));
      })
      .catch((err) => {
        if (current) update(() => ({ loading: false, error: readableError(err, failed) }));
      });

    return () => {
      current = false;
    };
    // `ask` is a new function on every render and always asks about `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const loadMore = async () => {
    update(() => ({ loadingMore: true, error: '' }));
    try {
      const { rows, hasMore, total } = await nextRows(state.items, PAGE_SIZE, async (page) =>
        (await ask({ page, limit: PAGE_SIZE })).data
      );
      update((s) => ({
        items: [...s.items, ...rows],
        total: total ?? s.total,
        hasMore: Boolean(hasMore),
        loadingMore: false,
      }));
    } catch (err) {
      update(() => ({ loadingMore: false, error: readableError(err, failed) }));
    }
  };

  // For the one render between a new key and the effect that resets the state.
  const shown = state.key === key ? state : { ...EMPTY, loading: Boolean(key) };
  return { ...shown, loadMore };
}

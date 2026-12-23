import { useCallback, useEffect, useState } from 'react';
import { api, authHeaders, readableError } from '../api/client';
import { getAwake } from '../api/awake';
import { nextRows } from '../lib/nextRows';
import { useAuth } from '../context/AuthContext';

/**
 * Reviews for one film: load, add, edit, delete.
 *
 * Extracted from App.js, where review state and handlers were interleaved
 * with search and theme state in a single component.
 *
 * Three behaviours changed in the move.
 *
 * Reviews now load whenever the film changes. Previously they were fetched
 * only inside `fetchMovie`, so opening a film by clicking an autocomplete
 * suggestion - which went through a different code path - showed the
 * previous film's reviews until something else triggered a reload.
 *
 * Failures no longer leave the list in a half-updated state. Each mutation
 * applies to local state only after the server has confirmed it.
 *
 * And a stale film's reviews cannot land after you have moved on, via the
 * same cancellation guard used in the search hook.
 */
const PAGE_SIZE = 10;
const LONGEST_COMMENT = 2000;
const NOTHING = { total: 0, average: null, hasMore: false };

/** What is wrong with a draft, in words, or '' when the server would take it. */
function problemWith({ rating, comment }) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
    return 'Give a rating that is a whole number from 1 to 10.';
  }
  const { length } = comment.trim();
  if (!length) return 'Write something before posting.';
  if (length > LONGEST_COMMENT) {
    return `A review can be up to ${LONGEST_COMMENT.toLocaleString('en')} characters. This one is ${length.toLocaleString('en')}.`;
  }
  return '';
}

export function useReviews(movieId, film) {
  const { user } = useAuth();
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  // Kept apart from the other errors: a list that did not load is not an
  // empty one, and can be asked for again.
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  // The film's average and how many reviews exist in total, which the server
  // now computes over every row rather than over the page in hand.
  const [summary, setSummary] = useState(NOTHING);

  const path = movieId ? `/reviews/${encodeURIComponent(movieId)}` : null;

  useEffect(() => {
    setLoadError('');
    if (!path) {
      setReviews([]);
      setSummary(NOTHING);
      return undefined;
    }

    let current = true;
    setLoading(true);

    getAwake(path, { params: { page: 1, limit: PAGE_SIZE } })
      .then(({ data }) => {
        if (!current) return;
        setReviews(data.items || []);
        setSummary({
          total: data.total || 0,
          average: data.average ?? null,
          hasMore: Boolean(data.hasMore),
        });
      })
      .catch((err) => {
        if (current) setLoadError(readableError(err, 'Could not load reviews.'));
      })
      .finally(() => {
        if (current) setLoading(false);
      });

    return () => {
      current = false;
    };
  }, [path, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  /**
   * Bring the count and the average up to date after a change.
   *
   * Only the server can say what the average is, since it covers rows that are
   * not loaded here. If it cannot be asked, no average is better than the one
   * from before the change.
   */
  const refreshSummary = useCallback(async () => {
    if (loadError) {
      reload();
      return;
    }
    try {
      const { data } = await api.get(path, { params: { page: 1, limit: 1 } });
      setSummary((s) => ({ ...s, total: data.total ?? s.total, average: data.average ?? null }));
    } catch {
      setSummary((s) => ({ ...s, average: null }));
    }
  }, [path, loadError, reload]);

  /** Append the next page, guarded against a second press while one is in flight. */
  const loadMore = useCallback(async () => {
    if (!path || loadingMore || !summary.hasMore) return;
    setLoadingMore(true);
    try {
      const { rows, hasMore, total } = await nextRows(reviews, PAGE_SIZE, async (page) =>
        (await api.get(path, { params: { page, limit: PAGE_SIZE } })).data
      );
      setReviews((current) => [...current, ...rows]);
      setSummary((s) => ({ ...s, hasMore: Boolean(hasMore), total: total ?? s.total }));
      setError('');
    } catch (err) {
      setError(readableError(err, 'Could not load more reviews.'));
    } finally {
      setLoadingMore(false);
    }
  }, [path, loadingMore, summary.hasMore, reviews]);

  /**
   * Post a review.
   *
   * @returns {Promise<true|false|object>} true once stored, false when it was
   *   not, or the review this person already wrote here, which is what the
   *   server answers a second one with
   */
  const add = useCallback(
    async ({ rating, comment }) => {
      const problem = problemWith({ rating, comment });
      if (problem) {
        setError(problem);
        return false;
      }
      try {
        const { data } = await api.post(
          '/reviews',
          {
            movieId,
            rating,
            comment,
            // For a server that stores what it is sent. A newer one looks the
            // film up itself.
            title: film?.Title,
            year: film?.Year,
            poster: film?.Poster && film.Poster !== 'N/A' ? film.Poster : undefined,
          },
          await authHeaders(user)
        );
        setReviews((current) => [data.review, ...current]);
        setSummary((s) => ({ ...s, total: s.total + 1 }));
        setError('');
        refreshSummary();
        return true;
      } catch (err) {
        const { code, review } = err?.response?.data || {};
        if (code === 'ALREADY_REVIEWED' && review) {
          setReviews((current) => [review, ...current.filter((r) => r._id !== review._id)]);
          setError('You have already reviewed this film. Save to replace what you wrote then.');
          refreshSummary();
          return review;
        }
        setError(readableError(err, 'Could not post that review.'));
        return false;
      }
    },
    [movieId, user, film, refreshSummary]
  );

  const edit = useCallback(
    async (reviewId, { rating, comment }) => {
      const problem = problemWith({ rating, comment });
      if (problem) {
        setError(problem);
        return false;
      }
      try {
        const { data } = await api.put(
          `/reviews/${reviewId}`,
          { rating, comment },
          await authHeaders(user)
        );
        setReviews((current) =>
          current.map((review) => (review._id === reviewId ? data.review : review))
        );
        setError('');
        refreshSummary();
        return true;
      } catch (err) {
        setError(readableError(err, 'Could not save that change.'));
        return false;
      }
    },
    [user, refreshSummary]
  );

  const remove = useCallback(
    async (reviewId) => {
      try {
        await api.delete(`/reviews/${reviewId}`, await authHeaders(user));
      } catch (err) {
        // Not there means already deleted, in another tab or by an earlier
        // press whose reply was lost.
        if (err?.response?.status !== 404) {
          setError(readableError(err, 'Could not delete that review.'));
          return false;
        }
      }
      setReviews((current) => current.filter((review) => review._id !== reviewId));
      setSummary((s) => ({ ...s, total: Math.max(0, s.total - 1) }));
      setError('');
      refreshSummary();
      return true;
    },
    [user, refreshSummary]
  );

  /** Whether the signed-in user wrote this review, for showing edit controls. */
  const isMine = useCallback(
    (review) => Boolean(user) && review?.userId === user.uid,
    [user]
  );

  return {
    reviews, loading, loadingMore, error, loadError, reload, add, edit, remove, isMine, loadMore,
    total: summary.total,
    average: summary.average,
    hasMore: summary.hasMore,
    clearError: () => setError(''),
  };
}

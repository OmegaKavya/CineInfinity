import { useCallback, useRef, useState } from 'react';
import { api, readableError } from '../api/client';
import { useDebounce } from './useDebounce';

const notInDatabase = (title) => `Could not find "${title}" in the review database.`;

/**
 * Whether a failed id lookup leaves the title and year as a fair guess. A
 * server without the route answers 404 with an HTML page rather than JSON.
 */
function mayGuessByTitle(error) {
  if (error?.response?.status !== 404) return false;
  const { data } = error.response;
  return data?.code === 'NO_IMDB_ID' || typeof data === 'string';
}

/**
 * Search, autocomplete and keyboard navigation for the movie search box.
 *
 * Pulled out of App.js, where it was five pieces of useState and four
 * handlers tangled together with review editing and dark mode.
 *
 * Besides the move, two behaviours changed.
 *
 * Responses are now matched against the query that asked for them. The old
 * code set `suggestions` from whatever came back last, so a slow response for
 * "bat" could overwrite a fast one for "batman" and leave the list showing
 * results for something the user had already finished typing. A sequence
 * number discards anything that is not the newest request.
 *
 * And the selected-suggestion index resets when the list changes. It was kept
 * across updates, so pressing Enter could open whatever film now happened to
 * sit at the remembered position.
 */
export function useMovieSearch() {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [movie, setMovie] = useState(null);
  const [error, setError] = useState('');
  const [searching, setSearching] = useState(false);
  // Why the autocomplete list is empty when the request itself failed, as
  // opposed to a query that simply matched nothing.
  const [suggestionsError, setSuggestionsError] = useState('');

  // Monotonic request counter: only the most recent response may apply.
  const requestId = useRef(0);

  const fetchSuggestions = useCallback(async (text) => {
    const trimmed = text.trim();
    if (!trimmed) {
      requestId.current += 1;
      setSuggestions([]);
      setSuggestionsError('');
      setShowSuggestions(false);
      return;
    }

    const id = ++requestId.current;
    try {
      const { data } = await api.get('/movies/omdb/search', {
        params: { query: trimmed },
      });
      if (id !== requestId.current) return; // a newer query has overtaken this

      const results = (data?.Search || []).map((item) => ({
        imdbID: item.imdbID,
        title: item.Title,
        year: item.Year,
        // OMDb sends these on every search hit. The list used to drop them
        // and render a bare line of text, which gives no way to tell two
        // films with the same name apart.
        poster: item.Poster && item.Poster !== 'N/A' ? item.Poster : null,
        type: item.Type,
      }));
      setSuggestions(results);
      setSuggestionsError('');
      setShowSuggestions(results.length > 0);
      setActiveIndex(-1);
    } catch (err) {
      if (id !== requestId.current) return;
      setSuggestions([]);
      setActiveIndex(-1);
      // The server answers 404 when OMDb has no match, which is an empty
      // list. Any other failure is shown, so a dead search does not look
      // the same as a title that does not exist.
      if (err?.response?.status === 404) {
        setSuggestionsError('');
        setShowSuggestions(false);
      } else {
        setSuggestionsError(readableError(err, 'Suggestions are unavailable right now.'));
        setShowSuggestions(true);
      }
    }
  }, []);

  const [debouncedFetch, cancelFetch] = useDebounce(fetchSuggestions, 300);

  // Clearing the debounce timer does not reach a request already sent, so its
  // number is retired too: a late result or failure must not reopen the list
  // after the visitor has moved on.
  const dropSuggestions = useCallback(() => {
    cancelFetch();
    requestId.current += 1;
    setShowSuggestions(false);
  }, [cancelFetch]);

  const openMovie = useCallback(
    async (imdbID) => {
      dropSuggestions();
      setSearching(true);
      try {
        const { data } = await api.get('/movies/omdb/details', {
          params: { imdbID },
        });
        setMovie(data);
        setError('');
      } catch (err) {
        setError(readableError(err, 'Could not load that film.'));
      } finally {
        setSearching(false);
        setQuery('');
        setSuggestions([]);
        setSuggestionsError('');
        setShowSuggestions(false);
        setActiveIndex(-1);
      }
    },
    [dropSuggestions]
  );

  const searchByTitle = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setError('Type a film title first.');
      return;
    }
    dropSuggestions();
    setSearching(true);
    try {
      const { data } = await api.get(`/movies/omdb/${encodeURIComponent(trimmed)}`);
      if (data?.Title) {
        setMovie(data);
        setError('');
      } else {
        setMovie(null);
        setError('No film by that name. Try a different spelling.');
      }
    } catch (err) {
      setMovie(null);
      setError(readableError(err, 'The search failed.'));
    } finally {
      setSearching(false);
      setQuery('');
      setSuggestions([]);
      setSuggestionsError('');
      setShowSuggestions(false);
      setActiveIndex(-1);
    }
  }, [query, dropSuggestions]);

  /**
   * Open a film given its title, and its year where the catalogue knows it.
   *
   * The catalogue rows come from TMDb, but reviews are keyed by IMDb id, so
   * selecting a poster has to resolve the title through OMDb first.
   *
   * The year is not optional decoration. Titles are reused: OMDb answers
   * "The Lion King" with the 1994 film (tt0110357) and "Aladdin" with the
   * 1992 one, so clicking either 2019 poster opened the wrong film and any
   * review written there was filed against the wrong IMDb id. TMDb gives us
   * the year on every card; passing it through is the whole fix.
   */
  const openMovieByTitle = useCallback(
    async (title, year) => {
      if (!title) return;
      dropSuggestions();
      setSearching(true);
      try {
        const { data } = await api.get(`/movies/omdb/${encodeURIComponent(title)}`, {
          params: year ? { year } : undefined,
        });
        if (data?.Title) {
          setMovie(data);
          setError('');
        } else {
          setError(`Could not find "${title}" in the review database.`);
        }
      } catch (err) {
        setError(readableError(err, `Could not open "${title}".`));
      } finally {
        setSearching(false);
      }
    },
    [dropSuggestions]
  );

  /**
   * Resolve a catalogue card to its IMDb id without opening it.
   *
   * A TMDb card knows a title, a year and TMDb's own id; reviews are keyed
   * by IMDb id. With routing, the caller needs the id to navigate to an
   * address rather than needing the film placed into this hook's state, so
   * this returns the film instead of storing it.
   *
   * TMDb's id is tried first because it names one film exactly. The title and
   * year are a guess, used only when the server answers that TMDb has no IMDb
   * id for the film, when the server has no such route (a frontend deployed
   * ahead of it), or when the card has no TMDb id. Any other failure is shown
   * as an error: a guess after a timeout or a rate limit can open a different
   * film, and a review would be filed under it.
   */
  const resolveByTitle = useCallback(
    async (title, year, tmdbId) => {
      if (!title) return null;
      dropSuggestions();
      setSearching(true);
      try {
        if (tmdbId) {
          try {
            const { data } = await api.get(`/movies/resolve/tmdb/${encodeURIComponent(tmdbId)}`);
            if (data?.imdbID) {
              setError('');
              return data;
            }
            setError(notInDatabase(title));
            return null;
          } catch (err) {
            if (err?.response?.data?.code === 'NOT_IN_OMDB') {
              setError(notInDatabase(title));
              return null;
            }
            if (!mayGuessByTitle(err)) throw err;
          }
        }
        const { data } = await api.get(`/movies/omdb/${encodeURIComponent(title)}`, {
          params: year ? { year } : undefined,
        });
        if (data?.Title) {
          setError('');
          return data;
        }
        setError(notInDatabase(title));
        return null;
      } catch (err) {
        setError(readableError(err, `Could not open "${title}".`));
        return null;
      } finally {
        setSearching(false);
      }
    },
    [dropSuggestions]
  );

  const onQueryChange = useCallback(
    (text) => {
      setQuery(text);
      debouncedFetch(text);
    },
    [debouncedFetch]
  );

  /** Arrow keys move through suggestions; Enter opens; Escape dismisses. */
  const onKeyDown = useCallback(
    (event) => {
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          setActiveIndex((i) => Math.min(i + 1, suggestions.length - 1));
          break;
        case 'ArrowUp':
          event.preventDefault();
          setActiveIndex((i) => Math.max(i - 1, -1));
          break;
        case 'Enter':
          event.preventDefault();
          if (activeIndex >= 0 && suggestions[activeIndex]) {
            openMovie(suggestions[activeIndex].imdbID);
          } else {
            searchByTitle();
          }
          break;
        case 'Escape':
          setShowSuggestions(false);
          setActiveIndex(-1);
          break;
        default:
          break;
      }
    },
    [activeIndex, suggestions, openMovie, searchByTitle]
  );

  return {
    query,
    suggestions,
    suggestionsError,
    showSuggestions,
    activeIndex,
    movie,
    error,
    searching,
    onQueryChange,
    onKeyDown,
    openMovie,
    openMovieByTitle,
    resolveByTitle,
    searchByTitle,
    setShowSuggestions,
    clearError: () => setError(''),
  };
}

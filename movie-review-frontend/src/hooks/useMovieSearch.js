import { useCallback, useEffect, useRef, useState } from 'react';
import { api, readableError } from '../api/client';
import { getAwake } from '../api/awake';
import { useDebounce } from './useDebounce';

const notInDatabase = (title) => `Could not find "${title}" in the review database.`;

const NO_SUCH_TITLE = 'No film by that name. Try a different spelling.';

// A choice of film takes the visitor to a page, and the search boxes and the
// catalogue each make choices. One count across all of them lets the latest
// win whichever answers first.
let latestChoice = 0;

// Each search instance draws its notice in the same spot, so only one of them
// may hold a message: this clears whichever does.
let clearShownNotice = null;

/** Overtake every pending choice: the visitor has gone somewhere else. */
export function retireChoices() {
  latestChoice += 1;
}

/**
 * Whether a failed id lookup leaves the title and year as a fair guess. A
 * server without the route answers 404 with an HTML page rather than JSON.
 */
function mayGuessByTitle(error) {
  if (error?.response?.status !== 404) return false;
  const { data } = error.response;
  return data?.code === 'NO_IMDB_ID' || typeof data === 'string';
}

// Words the server's title address reserves for its other lookups, so a film
// of that name is found through the search instead.
const RESERVED = /^(search|details)$/i;

/** The film with this title, as `{ data }` holding at least Title and imdbID. */
async function lookUpTitle(title, year) {
  if (!RESERVED.test(title)) {
    return api.get(`/movies/omdb/${encodeURIComponent(title)}`, {
      params: year ? { year } : undefined,
    });
  }
  const { data } = await api.get('/movies/omdb/search', { params: { query: title } });
  const same = (data?.Search || []).filter(
    (film) => film.Title.toLowerCase() === title.toLowerCase()
  );
  return { data: year ? same.find((film) => film.Year.startsWith(year)) : same[0] };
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
export function useMovieSearch({ onFound } = {}) {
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
  // The newest choice made through this instance, which owns its busy state.
  const lookupId = useRef(0);
  useEffect(() => () => { lookupId.current += 1; }, []);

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

  /** Put a message in the notice, taking it from any other instance. */
  const report = useCallback((message) => {
    clearShownNotice?.();
    setError(message);
    clearShownNotice = () => setError('');
  }, []);

  const startChoice = useCallback(() => {
    clearShownNotice?.();
    const own = ++lookupId.current;
    const choice = ++latestChoice;
    const newestHere = () => own === lookupId.current;
    return { newestHere, wins: () => newestHere() && choice === latestChoice };
  }, []);

  /** Load one film by id, for the page that shows it. */
  const openMovie = useCallback(async (imdbID) => {
    setSearching(true);
    setError('');
    try {
      const { data } = await getAwake('/movies/omdb/details', {
        params: { imdbID },
      });
      setMovie(data);
      setError('');
    } catch (err) {
      setError(readableError(err, 'Could not load that film.'));
    } finally {
      setSearching(false);
    }
  }, []);

  const clearBox = useCallback(() => {
    setQuery('');
    setSuggestions([]);
    setSuggestionsError('');
    setShowSuggestions(false);
    setActiveIndex(-1);
  }, []);

  /** A picked suggestion already names its film, so nothing is fetched here. */
  const selectSuggestion = useCallback(
    (imdbID) => {
      dropSuggestions();
      startChoice();
      clearBox();
      setSearching(false);
      setError('');
      onFound?.(imdbID);
    },
    [dropSuggestions, startChoice, clearBox, onFound]
  );

  const searchByTitle = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      report('Type a film title first.');
      return;
    }
    dropSuggestions();
    const lookup = startChoice();
    setSuggestions([]);
    setSuggestionsError('');
    setActiveIndex(-1);
    setSearching(true);
    try {
      const { data } = await lookUpTitle(trimmed);
      if (!lookup.wins()) return;
      clearBox();
      if (data?.imdbID) {
        setError('');
        onFound?.(data.imdbID);
      } else {
        report(NO_SUCH_TITLE);
      }
    } catch (err) {
      if (!lookup.wins()) return;
      clearBox();
      report(
        err?.response?.status === 404 ? NO_SUCH_TITLE : readableError(err, 'The search failed.')
      );
    } finally {
      if (lookup.newestHere()) setSearching(false);
    }
  }, [query, dropSuggestions, startChoice, clearBox, report, onFound]);

  /**
   * Resolve a catalogue card to its IMDb id without opening it.
   *
   * A TMDb card knows a title, a year and TMDb's own id; reviews are keyed
   * by IMDb id. With routing, the caller needs the id to navigate to an
   * address rather than needing the film placed into this hook's state, so
   * this returns the film instead of storing it.
   *
   * The year matters: titles are reused, and OMDb asked for "The Lion King"
   * alone answers with the 1994 film.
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
      const lookup = startChoice();
      // An overtaken lookup neither returns a film nor reports on one.
      const found = (film) => {
        if (!lookup.wins()) return null;
        setError('');
        return film;
      };
      const fail = (message) => {
        if (lookup.wins()) report(message);
        return null;
      };
      setSearching(true);
      try {
        if (tmdbId) {
          try {
            const { data } = await api.get(`/movies/resolve/tmdb/${encodeURIComponent(tmdbId)}`);
            return data?.imdbID ? found(data) : fail(notInDatabase(title));
          } catch (err) {
            if (err?.response?.data?.code === 'NOT_IN_OMDB') return fail(notInDatabase(title));
            if (!mayGuessByTitle(err)) throw err;
            if (!lookup.wins()) return null;
          }
        }
        const { data } = await lookUpTitle(title, year);
        return data?.Title ? found(data) : fail(notInDatabase(title));
      } catch (err) {
        return fail(
          err?.response?.status === 404
            ? notInDatabase(title)
            : readableError(err, `Could not open "${title}".`)
        );
      } finally {
        if (lookup.newestHere()) setSearching(false);
      }
    },
    [dropSuggestions, startChoice, report]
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
      // While composing, these keys belong to the input method. Safari reports
      // the key that ends a composition only through keyCode 229.
      if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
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
            selectSuggestion(suggestions[activeIndex].imdbID);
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
    [activeIndex, suggestions, selectSuggestion, searchByTitle]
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
    selectSuggestion,
    resolveByTitle,
    searchByTitle,
    setShowSuggestions,
    clearError: () => setError(''),
  };
}

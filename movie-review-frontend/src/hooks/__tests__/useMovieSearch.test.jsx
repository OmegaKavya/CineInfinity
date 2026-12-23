// @vitest-environment happy-dom
//
// The search hook holds the subtlest logic in the app: a debounce that has to
// actually cancel, a sequence guard so a slow response cannot overwrite a
// newer one, and a selection index that must not survive the list changing
// underneath it. All three were bugs once.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../api/client', () => ({
  api,
  readableError: (err, fallback) => err?.response?.data?.error || fallback,
}));

const { useMovieSearch } = await import('../useMovieSearch');

const hit = (id, title, year) => ({
  imdbID: id,
  Title: title,
  Year: year,
  Poster: 'https://example.test/p.jpg',
  Type: 'movie',
});

/** A promise this test controls the timing of. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.get.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('a film whose title the server reserves', () => {
  it('is found through the search, by its exact name and year', async () => {
    api.get.mockResolvedValue({ data: { Search: [
      hit('tt0000001', 'Searching', '2018'), hit('tt0000002', 'Search', '2014'), hit('tt0000003', 'Search', '2020'),
    ] } });
    const onFound = vi.fn();
    const { result } = renderHook(() => useMovieSearch({ onFound }));
    act(() => result.current.onQueryChange('Search'));
    await act(async () => { await result.current.searchByTitle(); });
    expect(onFound).toHaveBeenCalledWith('tt0000002');

    let film;
    await act(async () => { film = await result.current.resolveByTitle('Search', '2020'); });
    expect(film.imdbID).toBe('tt0000003');
    expect(api.get.mock.calls.every(([url]) => url === '/movies/omdb/search')).toBe(true);
  });
});

describe('Enter while an input method is composing', () => {
  it('belongs to the input method', () => {
    const { result } = renderHook(() => useMovieSearch());
    act(() => result.current.onQueryChange('dune'));
    const press = (extra) => act(() => result.current.onKeyDown({ key: 'Enter', preventDefault() {}, ...extra }));
    press({ nativeEvent: { isComposing: true } });
    press({ keyCode: 229 });
    expect(api.get).not.toHaveBeenCalled();
  });
});

describe('suggestions', () => {
  it('waits for a pause before asking the API', async () => {
    api.get.mockResolvedValue({ data: { Search: [hit('tt1', 'Batman', '1989')] } });
    const { result } = renderHook(() => useMovieSearch());

    act(() => {
      'batman'.split('').forEach((_, i) => result.current.onQueryChange('batman'.slice(0, i + 1)));
    });

    // Six keystrokes, nothing sent yet.
    expect(api.get).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(350); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(api.get.mock.calls[0][1].params.query).toBe('batman');
  });

  it('keeps the poster and year the list needs to tell films apart', async () => {
    api.get.mockResolvedValue({ data: { Search: [hit('tt1', 'Dune', '2021')] } });
    const { result } = renderHook(() => useMovieSearch());

    act(() => result.current.onQueryChange('dune'));
    await act(async () => { vi.advanceTimersByTime(350); });

    await waitFor(() => expect(result.current.suggestions).toHaveLength(1));
    expect(result.current.suggestions[0]).toMatchObject({
      imdbID: 'tt1',
      title: 'Dune',
      year: '2021',
      poster: 'https://example.test/p.jpg',
    });
  });

  it('drops a poster OMDb reports as N/A rather than rendering a broken image', async () => {
    api.get.mockResolvedValue({
      data: { Search: [{ ...hit('tt1', 'Obscure', '1970'), Poster: 'N/A' }] },
    });
    const { result } = renderHook(() => useMovieSearch());

    act(() => result.current.onQueryChange('obscure'));
    await act(async () => { vi.advanceTimersByTime(350); });

    await waitFor(() => expect(result.current.suggestions).toHaveLength(1));
    expect(result.current.suggestions[0].poster).toBeNull();
  });

  it('clears the list when the box is emptied, without asking the API', async () => {
    const { result } = renderHook(() => useMovieSearch());
    act(() => result.current.onQueryChange('   '));
    await act(async () => { vi.advanceTimersByTime(350); });
    expect(api.get).not.toHaveBeenCalled();
    expect(result.current.showSuggestions).toBe(false);
  });

  it('ignores a slow response for a query that has been overtaken', async () => {
    // The original bug: a response for "bat" arriving after one for "batman"
    // replaced the newer list, so the box showed results for something the
    // user had finished typing.
    const slow = deferred();
    const fast = deferred();
    api.get
      .mockImplementationOnce(() => slow.promise)
      .mockImplementationOnce(() => fast.promise);

    const { result } = renderHook(() => useMovieSearch());

    act(() => result.current.onQueryChange('bat'));
    await act(async () => { vi.advanceTimersByTime(350); });

    act(() => result.current.onQueryChange('batman'));
    await act(async () => { vi.advanceTimersByTime(350); });

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));

    // Newer resolves first, then the stale one arrives late.
    await act(async () => {
      fast.resolve({ data: { Search: [hit('tt2', 'Batman', '1989')] } });
      slow.resolve({ data: { Search: [hit('tt9', 'Bat Thumb', '2001')] } });
    });

    expect(result.current.suggestions.map((s) => s.title)).toEqual(['Batman']);
  });
});

describe('suggestion failures', () => {
  const failure = (status, error) => Object.assign(new Error('request failed'), {
    response: { status, data: { error } },
  });

  async function type(result, text) {
    act(() => result.current.onQueryChange(text));
    await act(async () => { vi.advanceTimersByTime(350); });
  }

  it('shows why the list is empty when the request fails', async () => {
    api.get.mockRejectedValue(failure(502, 'Upstream down'));
    const { result } = renderHook(() => useMovieSearch());

    await type(result, 'dune');

    await waitFor(() => expect(result.current.suggestionsError).toBe('Upstream down'));
    expect(result.current.suggestions).toEqual([]);
    expect(result.current.showSuggestions).toBe(true);
  });

  it('treats a 404 as a query that matched nothing, not as a failure', async () => {
    api.get.mockRejectedValue(failure(404, 'No movies found'));
    const { result } = renderHook(() => useMovieSearch());

    await type(result, 'zzzzqq');

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(result.current.suggestionsError).toBe('');
    expect(result.current.showSuggestions).toBe(false);
  });

  it('drops the message once a later query succeeds', async () => {
    api.get.mockRejectedValueOnce(failure(502, 'Upstream down'));
    const { result } = renderHook(() => useMovieSearch());
    await type(result, 'dun');
    await waitFor(() => expect(result.current.suggestionsError).not.toBe(''));

    api.get.mockResolvedValueOnce({ data: { Search: [hit('tt1', 'Dune', '2021')] } });
    await type(result, 'dune');

    await waitFor(() => expect(result.current.suggestions).toHaveLength(1));
    expect(result.current.suggestionsError).toBe('');
  });

  it('does not let a failure from an overtaken query replace a newer list', async () => {
    const slow = deferred();
    api.get
      .mockImplementationOnce(() => slow.promise)
      .mockResolvedValueOnce({ data: { Search: [hit('tt2', 'Batman', '1989')] } });
    const { result } = renderHook(() => useMovieSearch());

    await type(result, 'bat');
    await type(result, 'batman');
    await waitFor(() => expect(result.current.suggestions).toHaveLength(1));

    await act(async () => { slow.reject(failure(502, 'Upstream down')); });
    expect(result.current.suggestionsError).toBe('');
    expect(result.current.suggestions).toHaveLength(1);
  });
});

describe('keyboard', () => {
  async function withSuggestions() {
    api.get.mockResolvedValue({
      data: { Search: [hit('tt1', 'One', '2001'), hit('tt2', 'Two', '2002')] },
    });
    const view = renderHook(() => useMovieSearch());
    act(() => view.result.current.onQueryChange('t'));
    await act(async () => { vi.advanceTimersByTime(350); });
    await waitFor(() => expect(view.result.current.suggestions).toHaveLength(2));
    return view;
  }

  const press = (key) => ({ key, preventDefault: vi.fn() });

  it('moves down and stops at the last suggestion', async () => {
    const { result } = await withSuggestions();
    act(() => result.current.onKeyDown(press('ArrowDown')));
    expect(result.current.activeIndex).toBe(0);
    act(() => result.current.onKeyDown(press('ArrowDown')));
    act(() => result.current.onKeyDown(press('ArrowDown')));
    expect(result.current.activeIndex).toBe(1);
  });

  it('moves back up to nothing selected', async () => {
    const { result } = await withSuggestions();
    act(() => result.current.onKeyDown(press('ArrowDown')));
    act(() => result.current.onKeyDown(press('ArrowUp')));
    act(() => result.current.onKeyDown(press('ArrowUp')));
    expect(result.current.activeIndex).toBe(-1);
  });

  it('dismisses the list on Escape', async () => {
    const { result } = await withSuggestions();
    act(() => result.current.onKeyDown(press('Escape')));
    expect(result.current.showSuggestions).toBe(false);
    expect(result.current.activeIndex).toBe(-1);
  });

  it('forgets the highlighted row when the list changes', async () => {
    // Enter used to open whatever film now sat at the remembered position.
    const { result } = await withSuggestions();
    act(() => result.current.onKeyDown(press('ArrowDown')));
    expect(result.current.activeIndex).toBe(0);

    api.get.mockResolvedValue({ data: { Search: [hit('tt3', 'Three', '2003')] } });
    act(() => result.current.onQueryChange('th'));
    await act(async () => { vi.advanceTimersByTime(350); });

    await waitFor(() => expect(result.current.suggestions).toHaveLength(1));
    expect(result.current.activeIndex).toBe(-1);
  });
});

describe('resolving a catalogue card', () => {
  it('omits the year when the catalogue did not supply one', async () => {
    api.get.mockResolvedValue({ data: { Title: 'Tenet' } });
    const { result } = renderHook(() => useMovieSearch());

    await act(async () => { await result.current.resolveByTitle('Tenet'); });
    expect(api.get.mock.calls[0][1].params).toBeUndefined();
  });

  it('says so when a title matches nothing', async () => {
    api.get.mockResolvedValue({ data: { Response: 'False' } });
    const { result } = renderHook(() => useMovieSearch());

    let film;
    await act(async () => { film = await result.current.resolveByTitle('Nonexistent Film'); });
    expect(film).toBeNull();
    expect(result.current.error).toMatch(/could not find/i);
  });

  it('uses the TMDb id when there is one, and never asks by title', async () => {
    api.get.mockResolvedValue({ data: { Title: 'Twin', imdbID: 'tt1000001' } });
    const { result } = renderHook(() => useMovieSearch());

    let film;
    await act(async () => { film = await result.current.resolveByTitle('Twin', '2019', 1001); });

    expect(film.imdbID).toBe('tt1000001');
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get.mock.calls[0][0]).toBe('/movies/resolve/tmdb/1001');
  });

  const refusal = (status, data) =>
    Object.assign(new Error('request failed'), { response: { status, data } });

  it('falls back to the title and year when TMDb has no IMDb id', async () => {
    api.get
      .mockRejectedValueOnce(refusal(404, { code: 'NO_IMDB_ID' }))
      .mockResolvedValueOnce({ data: { Title: 'Tenet', imdbID: 'tt6723592' } });
    const { result } = renderHook(() => useMovieSearch());

    let film;
    await act(async () => { film = await result.current.resolveByTitle('Tenet', '2020', 577922); });

    expect(film.imdbID).toBe('tt6723592');
    expect(api.get.mock.calls[1][0]).toBe('/movies/omdb/Tenet');
    expect(api.get.mock.calls[1][1].params).toEqual({ year: '2020' });
  });

  it('falls back when the server does not have the route yet', async () => {
    api.get
      .mockRejectedValueOnce(refusal(404, '<pre>Cannot GET /api/movies/resolve/tmdb/1</pre>'))
      .mockResolvedValueOnce({ data: { Title: 'Tenet', imdbID: 'tt6723592' } });
    const { result } = renderHook(() => useMovieSearch());

    let film;
    await act(async () => { film = await result.current.resolveByTitle('Tenet', '2020', 1); });

    expect(film.imdbID).toBe('tt6723592');
  });

  it('shows an error instead of guessing when the id lookup fails', async () => {
    const failures = [
      Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }),
      refusal(429, { error: 'Too many requests' }),
      refusal(502, { error: 'Upstream down', code: 'UPSTREAM_UNAVAILABLE' }),
    ];
    for (const failure of failures) {
      api.get.mockReset();
      api.get.mockRejectedValueOnce(failure)
        .mockResolvedValue({ data: { Title: 'Another', imdbID: 'tt0000001' } });
      const { result, unmount } = renderHook(() => useMovieSearch());

      let film;
      await act(async () => { film = await result.current.resolveByTitle('Twin', '2019', 1001); });

      expect(film).toBeNull();
      expect(api.get).toHaveBeenCalledTimes(1);
      expect(result.current.error).not.toBe('');
      unmount();
    }
  });

  it('says not found, without guessing, when OMDb lacks the exact film', async () => {
    api.get.mockRejectedValueOnce(refusal(404, { code: 'NOT_IN_OMDB' }))
      .mockResolvedValue({ data: { Title: 'Another', imdbID: 'tt0000001' } });
    const { result } = renderHook(() => useMovieSearch());

    let film;
    await act(async () => { film = await result.current.resolveByTitle('Twin', '2019', 1001); });

    expect(film).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(result.current.error).toMatch(/could not find "Twin"/i);
  });

  it('goes straight to the title when the card has no TMDb id', async () => {
    api.get.mockResolvedValue({ data: { Title: 'Tenet', imdbID: 'tt6723592' } });
    const { result } = renderHook(() => useMovieSearch());

    await act(async () => { await result.current.resolveByTitle('Tenet', '2020'); });

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get.mock.calls[0][0]).toBe('/movies/omdb/Tenet');
  });
});

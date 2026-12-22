// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/client', () => ({ api, readableError: (err, fallback) => fallback }));

const { default: SearchBar } = await import('../SearchBar');
const { useMovieSearch } = await import('../../hooks/useMovieSearch');

const base = {
  query: 'dune',
  suggestions: [],
  suggestionsError: '',
  showSuggestions: false,
  activeIndex: -1,
  onQueryChange: vi.fn(),
  onKeyDown: vi.fn(),
  openMovie: vi.fn(),
  setShowSuggestions: vi.fn(),
};

describe('SearchBar', () => {
  it('says so when suggestions could not be loaded', () => {
    render(
      <SearchBar
        search={{ ...base, showSuggestions: true, suggestionsError: 'The server is not answering.' }}
      />
    );
    fireEvent.focus(screen.getByRole('combobox'));
    expect(screen.getByRole('status')).toHaveTextContent('The server is not answering.');
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows nothing extra when a query simply matched nothing', () => {
    render(<SearchBar search={{ ...base, showSuggestions: false }} />);
    fireEvent.focus(screen.getByRole('combobox'));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('prefers the results over an old error message', () => {
    render(
      <SearchBar
        search={{
          ...base,
          showSuggestions: true,
          suggestionsError: 'stale',
          suggestions: [{ imdbID: 'tt1', title: 'Dune', year: '2021', poster: null, type: 'movie' }],
        }}
      />
    );
    fireEvent.focus(screen.getByRole('combobox'));
    expect(screen.getByRole('option')).toHaveTextContent('Dune');
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('SearchBar with a slow request', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.get.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  let search;
  function Harness() {
    search = useMovieSearch();
    return <SearchBar search={search} />;
  }

  const wait = (ms) => act(async () => { vi.advanceTimersByTime(ms); });

  /** Type a query whose request is still in flight, and return how to fail it. */
  async function typeAndHold() {
    let fail;
    api.get.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    render(<Harness />);
    const box = screen.getByRole('combobox');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'dune' } });
    await wait(350);
    const failIt = () => act(async () => { fail(new Error('down')); });
    return { box, failIt };
  }

  it('does not open an error box after the visitor has left the field', async () => {
    const { box, failIt } = await typeAndHold();
    fireEvent.blur(box);
    await wait(200);
    await failIt();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not open an error box after a film was opened meanwhile', async () => {
    const opens = [
      () => search.openMovie('tt0000001'),
      () => search.openMovieByTitle('Dune'),
      () => search.resolveByTitle('Dune'),
      () => search.searchByTitle(),
    ];
    for (const open of opens) {
      api.get.mockReset();
      const { failIt } = await typeAndHold();
      api.get.mockResolvedValue({ data: { Title: 'Dune', imdbID: 'tt0000001' } });
      await act(async () => { await open(); });
      await failIt();
      expect(screen.queryByRole('status')).toBeNull();
      cleanup();
    }
  });

  it('forgets an old error once a title search has run', async () => {
    const { box, failIt } = await typeAndHold();
    await failIt();
    expect(screen.getByRole('status')).toBeInTheDocument();

    api.get.mockResolvedValue({ data: { Title: 'Dune' } });
    await act(async () => { await search.searchByTitle(); });
    fireEvent.blur(box);
    await wait(200);
    fireEvent.focus(box);

    expect(screen.queryByRole('status')).toBeNull();
  });

  it('still opens a suggestion that is clicked as the field loses focus', async () => {
    api.get.mockResolvedValue({ data: { Search: [{ imdbID: 'tt0000001', Title: 'Dune', Year: '2021' }] } });
    render(<Harness />);
    const box = screen.getByRole('combobox');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'dune' } });
    await wait(350);

    api.get.mockResolvedValue({ data: { Title: 'Dune', imdbID: 'tt0000001' } });
    const option = screen.getByRole('option');
    await act(async () => {
      fireEvent.mouseDown(option);
      fireEvent.blur(box);
    });

    expect(api.get).toHaveBeenLastCalledWith('/movies/omdb/details', { params: { imdbID: 'tt0000001' } });
  });
});

// @vitest-environment happy-dom
//
// The real App routes with the API stubbed: a search started in either box has
// to end on the film's own page.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock('../api/client', () => ({
  api,
  readableError: (err, fallback) => fallback,
  authHeaders: vi.fn(),
  looksAsleep: () => false,
  wakeBackend: vi.fn(),
  visitorError: (message) => new Error(message),
}));
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: null, loading: false, signIn: vi.fn(), signOut: vi.fn() }),
}));

const { default: App } = await import('../App');
const { ThemeProvider } = await import('../context/ThemeContext');
const { WatchlistProvider } = await import('../context/WatchlistContext');

const FILMS = {
  tt0000001: { Title: 'Dune', Year: '2021', imdbID: 'tt0000001' },
  tt0000002: { Title: 'Heat', Year: '1995', imdbID: 'tt0000002' },
};
const byTitle = (title) => Object.values(FILMS).find((f) => f.Title.toLowerCase() === title.toLowerCase());
const notFound = () => Promise.reject(Object.assign(new Error('404'), { response: { status: 404, data: {} } }));

function respond(url, config) {
  if (url === '/movies/omdb/search') {
    const film = byTitle(config.params.query);
    return film ? Promise.resolve({ data: { Search: [{ ...film, Poster: 'N/A', Type: 'movie' }] } }) : notFound();
  }
  if (url === '/movies/omdb/details') return Promise.resolve({ data: FILMS[config.params.imdbID] });
  if (url.startsWith('/movies/omdb/')) {
    const film = byTitle(decodeURIComponent(url.split('/').pop()));
    return film ? Promise.resolve({ data: film }) : notFound();
  }
  return Promise.resolve({ data: { items: [], results: [] } });
}

beforeEach(() => {
  api.get.mockReset().mockImplementation(respond);
  api.post.mockReset().mockResolvedValue({
    data: { data: { Page: { pageInfo: { currentPage: 1, lastPage: 1 }, media: [] } } },
  });
});

let path;
function Probe() {
  path = useLocation().pathname;
  return null;
}

function open(at = '/') {
  render(
    <MemoryRouter initialEntries={[at]}>
      <ThemeProvider>
        <WatchlistProvider>
          <App />
          <Probe />
        </WatchlistProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

const box = (id) => document.getElementById(id);

function type(id, text) {
  fireEvent.focus(box(id));
  fireEvent.change(box(id), { target: { value: text } });
}

const filmHeading = (title) => screen.findByRole('heading', { level: 2, name: new RegExp(title) });
const detailsCalls = () => api.get.mock.calls.filter(([url]) => url === '/movies/omdb/details');

const BARS = ['navbar-search', 'hero-search'];

/** Run one way of choosing a film from each search box, on a fresh app. */
async function fromEachBar(choose) {
  for (const id of BARS) {
    api.get.mockClear();
    open();
    await choose(id);
    await filmHeading('Dune');
    expect(path).toBe('/film/tt0000001');
    // The film page fetches the film once, and nothing else asks for it.
    expect(detailsCalls().length).toBeLessThanOrEqual(1);
    cleanup();
  }
}

describe('searching opens the film page', () => {
  it('by clicking a suggestion', async () => {
    await fromEachBar(async (id) => {
      type(id, 'Dune');
      fireEvent.mouseDown(await screen.findByRole('option'));
    });
  });

  it('by arrow and Enter on a suggestion', async () => {
    await fromEachBar(async (id) => {
      type(id, 'Dune');
      await screen.findByRole('option');
      fireEvent.keyDown(box(id), { key: 'ArrowDown' });
      fireEvent.keyDown(box(id), { key: 'Enter' });
    });
  });

  it('by Enter on a typed title', async () => {
    await fromEachBar(async (id) => {
      type(id, 'Dune');
      fireEvent.keyDown(box(id), { key: 'Enter' });
    });
  });

  it('by the Find button', async () => {
    open();
    type('hero-search', 'Dune');
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    await filmHeading('Dune');
    expect(path).toBe('/film/tt0000001');
  });

  it('loads the new film when searching from another film page', async () => {
    open('/film/tt0000002');
    await filmHeading('Heat');
    type('navbar-search', 'Dune');
    fireEvent.mouseDown(await screen.findByRole('option'));
    await filmHeading('Dune');
    expect(screen.queryByRole('heading', { level: 2, name: /Heat/ })).toBeNull();
    expect(detailsCalls().map(([, c]) => c.params.imdbID)).toEqual(['tt0000002', 'tt0000001']);
  });

  it('ignores a slow film that answers after the visitor has moved to another', async () => {
    let finishSlow;
    api.get.mockImplementation((url, config) =>
      url === '/movies/omdb/details' && config.params.imdbID === 'tt0000002'
        ? new Promise((resolve) => { finishSlow = resolve; })
        : respond(url, config)
    );
    open('/film/tt0000002');
    type('navbar-search', 'Dune');
    fireEvent.mouseDown(await screen.findByRole('option'));
    await filmHeading('Dune');

    await act(async () => { finishSlow({ data: FILMS.tt0000002 }); });
    expect(screen.getByRole('heading', { level: 2, name: /Dune/ })).toBeInTheDocument();
  });

  it('does not take the visitor to an earlier title that answers late', async () => {
    let finishSlow;
    api.get.mockImplementation((url, config) =>
      url === '/movies/omdb/Heat'
        ? new Promise((resolve) => { finishSlow = resolve; })
        : respond(url, config)
    );
    open('/how');
    type('navbar-search', 'Heat');
    fireEvent.keyDown(box('navbar-search'), { key: 'Enter' });
    type('navbar-search', 'Dune');
    fireEvent.keyDown(box('navbar-search'), { key: 'Enter' });
    await filmHeading('Dune');

    await act(async () => { finishSlow({ data: FILMS.tt0000002 }); });
    expect(path).toBe('/film/tt0000001');
  });
});

describe('a failed search from the navbar', () => {
  it('says so on whatever page the visitor is on, until dismissed', async () => {
    for (const at of ['/', '/search', '/how', '/you', '/film/tt0000002', '/nowhere']) {
      open(at);
      type('navbar-search', 'No Such Film');
      fireEvent.keyDown(box('navbar-search'), { key: 'Enter' });
      const notice = (await screen.findByText('The search failed.')).closest('[role="alert"]');
      expect(path).toBe(at);
      fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByText('The search failed.')).toBeNull();
      cleanup();
    }
  });
});

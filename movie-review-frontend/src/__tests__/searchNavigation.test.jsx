// @vitest-environment happy-dom
//
// The real App routes with the API stubbed: a search started in either box has
// to end on the film's own page.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => {
  vi.stubEnv('VITE_API_BASE_URL', 'http://api.invalid');
  return { get: vi.fn(), post: vi.fn() };
});

// Only the network is replaced. The error messages are the client's own.
vi.mock('../api/client', async (importOriginal) => ({ ...(await importOriginal()), api }));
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
  if (url === '/movies/discover/hollywood') {
    return Promise.resolve({ data: { results: [{ id: 1002, title: 'Heat', year: '1995' }] } });
  }
  if (url === '/movies/resolve/tmdb/1002') return Promise.resolve({ data: FILMS.tt0000002 });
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

const NO_MATCH = 'No film by that name. Try a different spelling.';
// The catalogue's sort menus have options too, so look inside the listbox.
const suggestion = async () => within(await screen.findByRole('listbox')).getByRole('option');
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
      fireEvent.mouseDown(await suggestion());
    });
  });

  it('by arrow and Enter on a suggestion', async () => {
    await fromEachBar(async (id) => {
      type(id, 'Dune');
      await suggestion();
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
    fireEvent.mouseDown(await suggestion());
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
    fireEvent.mouseDown(await suggestion());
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
      const notice = (await screen.findByText(NO_MATCH)).closest('[role="alert"]');
      expect(path).toBe(at);
      fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByText(NO_MATCH)).toBeNull();
      cleanup();
    }
  });
});

/** Make the next request for `url` wait until the returned function is called. */
function hold(url) {
  const waiting = [];
  const before = api.get.getMockImplementation();
  api.get.mockImplementation((asked, config) =>
    asked === url && !waiting.length
      ? new Promise((resolve, reject) => {
          waiting.push(() => before(asked, config).then(resolve, reject));
        })
      : before(asked, config)
  );
  return () => act(async () => { waiting[0](); });
}

const card = () => screen.findByRole('button', { name: /Heat/ });
const enter = (id, title) => {
  type(id, title);
  fireEvent.keyDown(box(id), { key: 'Enter' });
};

describe('the latest choice wins', () => {
  it('leaves the visitor on a page opened while a title search was pending', async () => {
    const answer = hold('/movies/omdb/Heat');
    open('/how');
    enter('navbar-search', 'Heat');
    fireEvent.click(screen.getByRole('link', { name: 'Reviews' }));
    await answer();
    expect(path).toBe('/search');
  });

  it('drops a catalogue card that answers after the visitor has left the page', async () => {
    const answer = hold('/movies/resolve/tmdb/1002');
    open('/');
    fireEvent.click(await card());
    fireEvent.click(screen.getByRole('link', { name: 'How' }));
    await answer();
    expect(path).toBe('/how');
  });

  it('holds across the card, the hero and the navbar, in either order', async () => {
    const choices = {
      card: ['/movies/resolve/tmdb/1002', async () => fireEvent.click(await card()), '/film/tt0000002'],
      hero: ['/movies/omdb/Dune', () => enter('hero-search', 'Dune'), '/film/tt0000001'],
      navbar: ['/movies/omdb/Dune', () => enter('navbar-search', 'Dune'), '/film/tt0000001'],
    };
    const orders = [['card', 'hero'], ['hero', 'card'], ['card', 'navbar'], ['navbar', 'card']];
    for (const [first, second] of orders) {
      api.get.mockImplementation(respond);
      const answerFirst = hold(choices[first][0]);
      const answerSecond = hold(choices[second][0]);
      open('/');
      await choices[first][1]();
      await choices[second][1]();

      // The overtaken one answers while the other is still pending.
      await answerFirst();
      expect(path, `${first} then ${second}`).toBe('/');
      await answerSecond();
      expect(path, `${first} then ${second}`).toBe(choices[second][2]);
      cleanup();
    }
  });
});

describe('a title that is not there', () => {
  it('is named as such for a catalogue card', async () => {
    api.get.mockImplementation((url, config) =>
      url.startsWith('/movies/omdb/') || url.startsWith('/movies/resolve/')
        ? notFound()
        : respond(url, config)
    );
    open('/');
    fireEvent.click(await card());
    expect(await screen.findByText('Could not find "Heat" in the review database.')).toBeInTheDocument();
  });
});

describe('a film page that failed to load', () => {
  const failOnce = () => {
    let failed = false;
    api.get.mockImplementation((url, config) => {
      if (url === '/movies/omdb/details' && !failed) {
        failed = true;
        return Promise.reject(new Error('down'));
      }
      return respond(url, config);
    });
  };

  it('loads on retry', async () => {
    failOnce();
    open('/film/tt0000001');
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await filmHeading('Dune');
  });

  it('loads when the same film is chosen again', async () => {
    failOnce();
    open('/film/tt0000001');
    await screen.findByText('Back to browsing');
    type('navbar-search', 'Dune');
    fireEvent.mouseDown(await suggestion());
    await filmHeading('Dune');
  });
});

describe('the search notice', () => {
  const notices = () => document.querySelectorAll('.search-notice');

  it('does not follow the visitor to another page', async () => {
    const leave = {
      'by a link': () => fireEvent.click(screen.getByRole('link', { name: 'Reviews' })),
      'by opening a film': () => enter('hero-search', 'Dune'),
    };
    for (const [way, go] of Object.entries(leave)) {
      open('/');
      enter('navbar-search', 'No Such Film');
      await screen.findByText(NO_MATCH);
      go();
      await vi.waitFor(() => expect(path, way).not.toBe('/'));
      expect(notices(), way).toHaveLength(0);
      cleanup();
    }
  });

  it('is only ever one, for the latest choice', async () => {
    api.get.mockImplementation((url, config) =>
      url.startsWith('/movies/omdb/') || url.startsWith('/movies/resolve/')
        ? notFound()
        : respond(url, config)
    );
    const card404 = 'Could not find "Heat" in the review database.';
    const fail = {
      navbar: [() => enter('navbar-search', 'No Such Film'), NO_MATCH],
      card: [async () => fireEvent.click(await card()), card404],
    };
    for (const [first, second] of [['navbar', 'card'], ['card', 'navbar']]) {
      open('/');
      await fail[first][0]();
      await screen.findByText(fail[first][1]);
      await fail[second][0]();
      await screen.findByText(fail[second][1]);
      expect(notices(), `${first} then ${second}`).toHaveLength(1);

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(notices()).toHaveLength(0);
      cleanup();
    }
  });
});

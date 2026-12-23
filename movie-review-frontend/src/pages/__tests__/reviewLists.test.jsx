// @vitest-environment happy-dom
//
// The two pages that list reviews from many films: a search through them, and
// the signed-in visitor's own.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn() }));
const auth = vi.hoisted(() => ({ user: null }));
vi.mock('../../api/client', () => ({
  api,
  authHeaders: async (user) => ({ headers: { Authorization: user.uid } }),
  readableError: (_err, fallback) => fallback,
  looksAsleep: () => false,
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: auth.user, signIn: vi.fn() }) }));
vi.mock('../../context/WatchlistContext', () => ({
  useWatchlistContext: () => ({ items: [], loading: false, error: '' }),
}));
vi.mock('../../components/Signal', () => ({ default: () => null }));

const { default: SearchPage } = await import('../SearchPage');
const { default: YouPage } = await import('../YouPage');

const written = (comment, count = 1) => Array.from({ length: count }, (_, i) => ({
  _id: `${comment}${i}`, movieId: 'tt1', title: 'Heat', username: 'Someone', rating: 8, comment: `${comment} ${i}`,
}));
const page = (rows, { page: n, limit }) => ({ data: {
  items: rows.slice((n - 1) * limit, n * limit), total: rows.length, hasMore: n * limit < rows.length,
} });

beforeEach(() => {
  api.get.mockReset();
  auth.user = null;
});

const search = async (text) => {
  await userEvent.clear(screen.getByRole('searchbox'));
  await userEvent.type(screen.getByRole('searchbox'), `${text}{enter}`);
};

describe('searching reviews', () => {
  it('shows the results of the last search, even when an earlier one answers after it', async () => {
    let answerSlow;
    api.get.mockImplementation((_path, { params }) => (params.q === 'slow'
      ? new Promise((resolve) => { answerSlow = () => resolve(page(written('slow'), params)); })
      : Promise.resolve(page(written('fast'), params))));
    render(<MemoryRouter><SearchPage /></MemoryRouter>);

    await search('slow');
    await search('fast');
    expect(await screen.findByText('fast 0')).toBeInTheDocument();
    answerSlow();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(screen.queryByText('slow 0')).toBeNull();
  });

  it('does not say nothing was found when the search failed', async () => {
    api.get.mockRejectedValue(new Error('down'));
    render(<MemoryRouter initialEntries={['/?q=ending']}><SearchPage /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Search failed.');
    expect(screen.queryByText(/Nothing mentions/)).toBeNull();
  });

  it('can reach every result', async () => {
    api.get.mockImplementation(async (_path, { params }) => page(written('hit', 25), params));
    render(<MemoryRouter initialEntries={['/?q=hit']}><SearchPage /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: 'Show more (5 left)' }));
    expect(await screen.findByText('hit 24')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
  });
});

describe('the signed-in page', () => {
  it('asks for a sign-in, and for nothing from the server, when signed out', () => {
    render(<MemoryRouter><YouPage /></MemoryRouter>);
    expect(screen.getByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("never shows one account's reviews to the next", async () => {
    auth.user = { uid: 'a' };
    api.get.mockImplementation(async (_path, { params }) => page(written('mine'), params));
    const { rerender } = render(<MemoryRouter><YouPage /></MemoryRouter>);
    expect(await screen.findByText('mine 0')).toBeInTheDocument();

    auth.user = { uid: 'b' };
    api.get.mockRejectedValue(new Error('down'));
    rerender(<MemoryRouter><YouPage /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.queryByText('mine 0')).toBeNull();
  });
});

// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
const auth = vi.hoisted(() => ({ user: null }));
vi.mock('../../api/client', () => ({
  api,
  authHeaders: async (user) => ({ headers: { Authorization: user.uid } }),
  readableError: (_err, fallback) => fallback,
  looksAsleep: () => false,
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: auth.user }) }));

const { useWatchlist } = await import('../useWatchlist');

const film = { movieId: 'tt1', title: 'Heat' };
const other = { movieId: 'tt2', title: 'Dune' };

beforeEach(() => {
  auth.user = { uid: 'a' };
  Object.values(api).forEach((call) => call.mockReset());
  api.get.mockResolvedValue({ data: { items: [film] } });
});

const loaded = async () => {
  const view = renderHook(() => useWatchlist());
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
};

describe('useWatchlist', () => {
  it('leaves nothing of one account on screen for the next, or after signing out', async () => {
    const { result, rerender } = await loaded();
    expect(result.current.has('tt1')).toBe(true);

    api.get.mockRejectedValue(new Error('down'));
    auth.user = { uid: 'b' };
    rerender();
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.items).toEqual([]);

    auth.user = null;
    rerender();
    expect(result.current.items).toEqual([]);
    expect(result.current.error).toBe('');
  });

  it('says that the list did not load, and loads it on retry', async () => {
    api.get.mockRejectedValueOnce(new Error('down'));
    const { result } = await loaded();
    expect(result.current.error).toBe('Could not load your watchlist.');

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.items).toEqual([film]));
    expect(result.current.error).toBe('');
  });

  it('saves a film, and takes a saved one off again', async () => {
    api.post.mockResolvedValue({ data: { item: other } });
    api.delete.mockResolvedValue({});
    const { result } = await loaded();

    await act(() => result.current.toggle(other));
    expect(result.current.has('tt2')).toBe(true);
    await act(() => result.current.toggle(film));
    expect(api.delete.mock.calls[0][0]).toBe('/watchlist/tt1');
    expect(result.current.has('tt1')).toBe(false);
  });

  it('reports a failed save for the film it was for, and does not show it as saved', async () => {
    api.post.mockRejectedValue(new Error('down'));
    const { result } = await loaded();

    await act(() => result.current.toggle(other));
    expect(result.current.has('tt2')).toBe(false);
    expect(result.current.failureFor('tt2')).toBe('Could not update your watchlist.');
    expect(result.current.failureFor('tt1')).toBe('');
  });
});

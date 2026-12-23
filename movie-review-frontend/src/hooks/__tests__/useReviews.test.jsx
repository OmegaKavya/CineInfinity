// @vitest-environment happy-dom
//
// The hook itself, with the HTTP client mocked rather than the hook. The
// component tests above mock useReviews, so without this the logic that
// actually decides what is stored, what is rolled back and what the user is
// told is never executed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const auth = vi.hoisted(() => ({ user: { uid: 'me' } }));

vi.mock('../../api/client', () => ({
  api,
  authHeaders: vi.fn(async (user) => {
    if (!user) throw new Error('You must be signed in to do that.');
    return { headers: { Authorization: 'Bearer test-token' } };
  }),
  readableError: (err, fallback) => err?.response?.data?.error || fallback,
  looksAsleep: () => false,
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: auth.user }),
}));

const { useReviews } = await import('../useReviews');

const existing = {
  _id: 'r1',
  movieId: 'tt1',
  userId: 'me',
  username: 'Kavya',
  rating: 7,
  comment: 'Held up.',
};

beforeEach(() => {
  auth.user = { uid: 'me' };
  api.get
    .mockReset()
    .mockResolvedValue({ data: { items: [existing], total: 1, average: 8, hasMore: false } });
  api.post.mockReset();
  api.put.mockReset();
  api.delete.mockReset();
});
afterEach(cleanup);

describe('loading', () => {
  it('fetches the reviews for the film it was given', async () => {
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(api.get).toHaveBeenCalledWith('/reviews/tt1', {
      params: { page: 1, limit: 10 },
    });
    expect(result.current.reviews).toHaveLength(1);
  });

  it('encodes an id rather than pasting it into the path raw', async () => {
    renderHook(() => useReviews('tt1/../admin'));
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(api.get.mock.calls[0][0]).toBe('/reviews/tt1%2F..%2Fadmin');
  });

  it('asks for nothing when there is no film', () => {
    renderHook(() => useReviews(undefined));
    expect(api.get).not.toHaveBeenCalled();
  });

  it('survives a response with no items', async () => {
    api.get.mockResolvedValue({ data: { oops: true } });
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.reviews).toEqual([]);
  });

  it('reports a failed load without throwing', async () => {
    api.get.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loadError).toBeTruthy());
    expect(result.current.reviews).toEqual([]);
  });
});

describe('adding', () => {
  it('refuses an empty comment before troubling the server', async () => {
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let returned;
    await act(async () => {
      returned = await result.current.add({ rating: 8, comment: '   ' });
    });

    expect(returned).toBe(false);
    expect(api.post).not.toHaveBeenCalled();
    expect(result.current.error).toBeTruthy();
  });

  it('sends the film id with the review and prepends the result', async () => {
    const created = { ...existing, _id: 'r2', comment: 'New one.' };
    api.post.mockResolvedValue({ data: { review: created } });

    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.add({ rating: 9, comment: 'New one.' });
    });

    const [path, body, config] = api.post.mock.calls[0];
    expect(path).toBe('/reviews');
    expect(body).toMatchObject({ movieId: 'tt1', rating: 9, comment: 'New one.' });
    expect(config.headers.Authorization).toBe('Bearer test-token');
    expect(result.current.reviews[0]._id).toBe('r2');
  });

  it('leaves the list untouched when the server refuses', async () => {
    api.post.mockRejectedValue({ response: { data: { error: 'Invalid review' } } });

    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let returned;
    await act(async () => {
      returned = await result.current.add({ rating: 9, comment: 'New one.' });
    });

    expect(returned).toBe(false);
    expect(result.current.reviews).toHaveLength(1);
    expect(result.current.error).toBe('Invalid review');
  });

  it('does not post when signed out', async () => {
    auth.user = null;
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.add({ rating: 9, comment: 'New one.' });
    });

    expect(api.post).not.toHaveBeenCalled();
    expect(result.current.error).toBeTruthy();
  });
});

describe('editing and removing', () => {
  it('replaces only the edited review', async () => {
    api.put.mockResolvedValue({ data: { review: { ...existing, rating: 10 } } });

    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.edit('r1', { rating: 10, comment: 'Held up.' });
    });

    expect(result.current.reviews[0].rating).toBe(10);
    expect(result.current.reviews).toHaveLength(1);
  });

  it('keeps the old value when an edit fails', async () => {
    api.put.mockRejectedValue(new Error('nope'));

    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.edit('r1', { rating: 10, comment: 'x' });
    });

    expect(result.current.reviews[0].rating).toBe(7);
    expect(result.current.error).toBeTruthy();
  });

  it('removes a review only after the server confirms', async () => {
    api.delete.mockResolvedValue({});

    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.remove('r1');
    });

    expect(result.current.reviews).toHaveLength(0);
  });

  it('keeps the review when the delete fails', async () => {
    api.delete.mockRejectedValue(new Error('nope'));

    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.remove('r1');
    });

    expect(result.current.reviews).toHaveLength(1);
    expect(result.current.error).toBeTruthy();
  });
});

describe('the count and the average', () => {
  const change = async (act_) => {
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await act_(result.current); });
    return result;
  };
  const summary = ({ current }) => ({ total: current.total, average: current.average });

  it('follow every kind of change, as the server counts them', async () => {
    api.post.mockResolvedValue({ data: { review: { ...existing, _id: 'r2' } } });
    api.put.mockResolvedValue({ data: { review: { ...existing, rating: 2 } } });
    api.delete.mockResolvedValue({});
    for (const [act_, total, average] of [
      [(r) => r.add({ rating: 9, comment: 'x' }), 2, 8.5],
      [(r) => r.edit('r1', { rating: 2, comment: 'x' }), 1, 2],
      [(r) => r.remove('r1'), 0, null],
    ]) {
      api.get.mockReset()
        .mockResolvedValueOnce({ data: { items: [existing], total: 1, average: 7, hasMore: false } })
        .mockResolvedValue({ data: { items: [], total, average } });
      expect(summary(await change(act_))).toEqual({ total, average });
      cleanup();
    }
  });

  it('show no average rather than an old one when the server cannot be asked', async () => {
    api.delete.mockResolvedValue({});
    api.get.mockReset()
      .mockResolvedValueOnce({ data: { items: [existing], total: 3, average: 7, hasMore: false } })
      .mockRejectedValue(new Error('network'));
    expect(summary(await change((r) => r.remove('r1')))).toEqual({ total: 2, average: null });
  });
});

describe('what the server would refuse', () => {
  it('is explained before it is sent', async () => {
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    for (const [draft, message] of [
      [{ rating: 11, comment: 'x' }, /whole number from 1 to 10/],
      [{ rating: 7.5, comment: 'x' }, /whole number from 1 to 10/],
      [{ rating: 7, comment: 'x'.repeat(2001) }, /up to 2,000 characters. This one is 2,001/],
    ]) {
      await act(async () => { expect(await result.current.add(draft)).toBe(false); });
      expect(result.current.error).toMatch(message);
      await act(async () => { expect(await result.current.edit('r1', draft)).toBe(false); });
      expect(result.current.error).toMatch(message);
    }
    expect(api.post).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('hands back the review already written when a second one is refused', async () => {
    const earlier = { ...existing, _id: 'r0', comment: 'From page nine.' };
    api.post.mockRejectedValue({ response: { status: 409, data: { code: 'ALREADY_REVIEWED', review: earlier } } });
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let returned;
    await act(async () => { returned = await result.current.add({ rating: 9, comment: 'x' }); });
    expect(returned).toEqual(earlier);
    expect(result.current.reviews.map((r) => r._id)).toEqual(['r0', 'r1']);
  });
});

describe('ownership', () => {
  it('matches on the stored userId, not the display name', async () => {
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.isMine(existing)).toBe(true);
    expect(result.current.isMine({ ...existing, userId: 'someone-else' })).toBe(false);
  });

  it('claims nothing when signed out', async () => {
    auth.user = null;
    const { result } = renderHook(() => useReviews('tt1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isMine(existing)).toBe(false);
  });
});

// @vitest-environment happy-dom
//
// The watch-order panel when AniList, or our server in front of it, fails.
// Each case here once rendered as a confident, complete-looking answer.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.stubEnv('VITE_API_BASE_URL', 'http://api.test/api');

const fetchEntry = vi.hoisted(() => vi.fn());
vi.mock('../../api/anilist', () => ({ fetchEntry, prefetchEntries: async () => {} }));
vi.mock('../SimilarAnime', () => ({ default: () => null }));

const { default: WatchOrder } = await import('../WatchOrder');

const FRANCHISE = {
  1: { id: 1, title: 'First', format: 'TV', startDate: { year: 2009 },
       relations: [{ id: 2, relationType: 'SEQUEL', type: 'ANIME' }] },
  2: { id: 2, title: 'Second', format: 'TV', startDate: { year: 2011 },
       relations: [{ id: 1, relationType: 'PREQUEL', type: 'ANIME' }] },
};
const loads = async (id) => FRANCHISE[id];

const open = () => render(<WatchOrder anime={{ id: 1, title: 'First' }} onClose={() => {}} />);

beforeEach(() => fetchEntry.mockReset());

describe('WatchOrder', () => {
  it('reports a franchise that did not load at all, and recovers on Try again', async () => {
    fetchEntry.mockResolvedValue(null);
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load this franchise/);
    expect(screen.queryByText(/order agree/)).not.toBeInTheDocument();

    fetchEntry.mockImplementation(loads);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Second')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('goes on by itself after a rate limit, and says that it will', async () => {
    fetchEntry.mockImplementation(loads);
    fetchEntry.mockRejectedValueOnce(Object.assign(new Error(), { rateLimited: true, waitSeconds: 0.05 }));
    open();

    expect(await screen.findByText(/will load by itself/)).toBeInTheDocument();
    expect(await screen.findByText('Second')).toBeInTheDocument();
    expect(screen.queryByText(/will load by itself/)).not.toBeInTheDocument();
  });

  it('says when an entry failed partway, instead of showing the rest as complete', async () => {
    fetchEntry.mockImplementation(async (id) => (id === 2 ? null : FRANCHISE[id]));
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(/1 entry could not be loaded/);
    expect(screen.queryByText(/order agree/)).not.toBeInTheDocument();

    fetchEntry.mockImplementation(loads);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Second')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not show the text of an internal failure', async () => {
    // Malformed data makes the traversal itself throw a TypeError.
    fetchEntry.mockResolvedValue({ ...FRANCHISE[1], relations: 5 });
    open();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not work out the order.');
    expect(alert).not.toHaveTextContent(/not iterable/);
  });

  it('colours the arrow of a prequel released after the series it precedes', async () => {
    const late = {
      1: { id: 1, title: 'Series', format: 'TV', startDate: { year: 2009 },
           relations: [{ id: 2, relationType: 'PREQUEL', type: 'ANIME' }] },
      2: { id: 2, title: 'Prequel', format: 'TV', startDate: { year: 2016 },
           relations: [{ id: 1, relationType: 'SEQUEL', type: 'ANIME' }] },
    };
    fetchEntry.mockImplementation(async (id) => late[id]);
    const { container } = open();

    await userEvent.click(await screen.findByRole('tab', { name: 'Graph' }));
    await screen.findByRole('img', { name: /Dependency graph/ });
    expect(container.querySelectorAll('.fgraph__edge')).toHaveLength(1);
    expect(container.querySelectorAll('.fgraph__edge.is-backwards')).toHaveLength(1);
  });

  it('keeps the order on screen when the page around it renders again', async () => {
    fetchEntry.mockImplementation(loads);
    const panel = () => <WatchOrder anime={{ id: 1, title: '' }} onClose={() => {}} />;
    const { rerender } = render(panel());
    await screen.findByText('Second');
    fetchEntry.mockClear();

    // The route hands over a new object each time the app renders.
    rerender(panel());

    expect(screen.getByText('Second')).toBeInTheDocument();
    expect(fetchEntry).not.toHaveBeenCalled();
  });

  const lateFranchise = {
    1: { id: 1, title: 'Series', format: 'TV', startDate: { year: 2009 },
         relations: [{ id: 2, relationType: 'PREQUEL', type: 'ANIME' }] },
    2: { id: 2, title: 'Prequel', format: 'TV', startDate: { year: 2016 },
         relations: [{ id: 1, relationType: 'SEQUEL', type: 'ANIME' }] },
  };

  it('says where release order would start instead, and when each entry came out', async () => {
    fetchEntry.mockImplementation(async (id) => lateFranchise[id]);
    open();

    expect(await screen.findByText(/release order would start you on/))
      .toHaveTextContent('Of these, release order would start you on Series and story order on Prequel.');
    const rows = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows[0]).toContain('released 2nd of the 2 listed here');
    expect(rows[1]).toContain('released 1st');
  });

  it('adds no release notes when the two orders agree or part is missing', async () => {
    for (const fetch of [loads, async (id) => (id === 2 ? null : lateFranchise[id])]) {
      fetchEntry.mockImplementation(fetch);
      const { unmount } = open();
      await screen.findByRole('list');
      await screen.findByRole('tab', { name: 'Graph' });
      await vi.waitFor(() => expect(screen.queryByRole('list', { busy: true })).toBeNull());
      expect(screen.queryByText(/released \d/)).toBeNull();
      expect(screen.queryByText(/release order would start/)).toBeNull();
      unmount();
    }
  });

  it('names the series in the tab title', async () => {
    fetchEntry.mockImplementation(loads);
    const { unmount } = open();

    await vi.waitFor(() => expect(document.title).toBe('First watch order - CineInfinity'));
    unmount();
    expect(document.title).toBe('CineInfinity');
  });

  const entry = (id, title, startDate, relations = []) => ({
    id, title, format: 'TV', startDate,
    relations: relations.map(([relationType, to]) => ({ id: to, relationType, type: 'ANIME' })),
  });
  const show = async (franchise, seed = 1) => {
    fetchEntry.mockImplementation(async (id) => franchise[id]);
    const view = render(<WatchOrder anime={{ id: seed, title: 'Seed' }} onClose={() => {}} />);
    await vi.waitFor(() => expect(screen.queryByRole('list', { busy: true })).toBeNull());
    await screen.findByRole('list');
    return view;
  };
  const releaseNotes = () => ({
    contrast: screen.queryByText(/release order would start/)?.textContent ?? null,
    ordinals: screen.getAllByRole('listitem')
      .filter((row) => /released \d/.test(row.textContent))
      .map((row) => row.querySelector('strong').textContent),
  });

  it('claims no release places when the depth cap left a prequel out', async () => {
    // A chain of six, each entry a later prequel of the one before it.
    const chain = Object.fromEntries([1, 2, 3, 4, 5, 6].map((id) => [id, entry(
      id, `Part ${id}`, { year: 2000 + id, month: 1 },
      id < 6 ? [['PREQUEL', id + 1]] : []
    )]));
    await show(chain);

    expect(screen.getByText(/edge of what was traced/)).toBeInTheDocument();
    expect(releaseNotes()).toEqual({ contrast: null, ordinals: [] });
  });

  it('claims no release places when the relations contradict each other', async () => {
    await show({
      1: entry(1, 'Series', { year: 2009, month: 1 }, [['PREQUEL', 2], ['SIDE_STORY', 3]]),
      2: entry(2, 'Prequel', { year: 2016, month: 1 }, [['SEQUEL', 1]]),
      3: entry(3, 'Left', { year: 2017, month: 1 }, [['PREQUEL', 4]]),
      4: entry(4, 'Right', { year: 2018, month: 1 }, [['PREQUEL', 3]]),
    });

    expect(screen.getByText(/contradicts itself/)).toBeInTheDocument();
    expect(releaseNotes()).toEqual({ contrast: null, ordinals: [] });
  });

  it('says the same from either side of a pair that shares a release date', async () => {
    const date = { year: 2016, month: 1 };
    const pair = {
      1: entry(1, 'Sequel', date, [['PREQUEL', 2]]),
      2: entry(2, 'Prequel', date, [['SEQUEL', 1]]),
    };
    const seen = [];
    for (const seed of [1, 2]) {
      const { unmount } = await show(pair, seed);
      const notes = {
        ...releaseNotes(),
        agree: Boolean(screen.queryByText(/order agree/)),
      };
      await userEvent.click(screen.getByRole('tab', { name: 'Release order' }));
      const released = screen.getAllByRole('listitem')
        .map((row) => row.querySelector('strong').textContent);
      seen.push({ ...notes, released });
      unmount();
    }

    expect(seen[0]).toEqual(seen[1]);
    expect(seen[0]).toMatchObject({ contrast: null, ordinals: [], agree: false });
  });

  it('does not take a year without a month, or no year, as an order', async () => {
    for (const unknown of [{ year: 2009 }, { year: null }]) {
      const { unmount } = await show({
        1: entry(1, 'Series', { year: 2009, month: 7 }, [['PREQUEL', 2]]),
        2: entry(2, 'Prequel', unknown, [['SEQUEL', 1]]),
      });
      expect(releaseNotes()).toEqual({ contrast: null, ordinals: [] });
      unmount();
    }
  });

  it('numbers only the entries whose release place is settled', async () => {
    const tied = { year: 2016, month: 1 };
    await show({
      1: entry(1, 'Series', { year: 2009, month: 7 }, [['PREQUEL', 2]]),
      2: entry(2, 'Prequel', tied, [['SEQUEL', 1], ['SIDE_STORY', 3]]),
      3: entry(3, 'Side', tied),
    });

    const { contrast, ordinals } = releaseNotes();
    expect(contrast).toMatch(/start you on Series/);
    expect(ordinals).toEqual(['Series']);
  });

  // Part 1 is followed by five sequels, one more than the trace reaches, and
  // preceded by a prequel made later, so the two orders differ.
  const longRun = () => Object.fromEntries([
    ...[1, 2, 3, 4, 5, 6].map((id) => [id, entry(
      id, `Part ${id}`, { year: 2000 + id, month: 1 },
      [
        ...(id === 1 ? [['PREQUEL', 7]] : []),
        ...(id < 5 ? [['SEQUEL', id + 1]] : []),
        ...(id === 5 ? [['SIDE_STORY', 6]] : []),
      ]
    )]),
    [7, entry(7, 'Zero', { year: 2020, month: 1 }, [['SEQUEL', 1]])],
  ]);

  it('keeps places among the listed entries, and says when some were left out', async () => {
    await show(longRun());

    expect(screen.getByText(/past the trace limit/)).toBeInTheDocument();
    expect(releaseNotes().contrast).toMatch(/Of these/);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('released 6th of the 6 listed here');
  });

  const announced = (startDate, status) => ({
    1: entry(1, 'Series', { year: 2009, month: 7 }, [['PREQUEL', 2], ['SEQUEL', 3]]),
    2: entry(2, 'Prequel', { year: 2016, month: 1 }, [['SEQUEL', 1]]),
    3: { ...entry(3, 'Next', startDate, [['PREQUEL', 1]]), status },
  });

  it('places an announced entry after everything released, dated or not', async () => {
    for (const date of [{ year: null }, { year: 2009 }]) {
      const { unmount } = await show(announced(date, 'NOT_YET_RELEASED'));

      expect(releaseNotes().contrast).toMatch(/start you on Series/);
      expect(releaseNotes().ordinals).toEqual(['Prequel', 'Series']);
      expect(screen.getAllByRole('listitem')[2]).toHaveTextContent('not yet released');
      expect(screen.queryByText(/past the trace limit/)).toBeNull();
      unmount();
    }
  });

  it('says so when story order starts on something not out yet', async () => {
    await show({
      1: entry(1, 'Series', { year: 2009, month: 7 }, [['PREQUEL', 2]]),
      2: { ...entry(2, 'Film', { year: 2030 }, [['SEQUEL', 1]]), status: 'NOT_YET_RELEASED' },
    });

    expect(releaseNotes().contrast).toMatch(/story order on Film, which is not out yet\./);
  });

  it('still claims nothing when an entry that is out has no date', async () => {
    await show(announced({ year: null }, 'FINISHED'));

    expect(releaseNotes()).toEqual({ contrast: null, ordinals: [] });
    expect(screen.queryByText(/not yet released/)).toBeNull();
  });

  it('can say the orders agree when the only undated entry is still to come', async () => {
    await show({
      1: entry(1, 'Series', { year: 2009, month: 7 }, [['SEQUEL', 2]]),
      2: { ...entry(2, 'Next', { year: null }, [['PREQUEL', 1]]), status: 'NOT_YET_RELEASED' },
    });

    expect(screen.getByText('In this list, release order and story order agree.'))
      .toBeInTheDocument();
  });

  it('explains an entry on request, and says when the named entry is hidden', async () => {
    await show({
      1: entry(1, 'Series', { year: 2009, month: 1 }, [['SIDE_STORY', 2]]),
      2: entry(2, 'Extra', { year: 2010, month: 1 }, [['SEQUEL', 3]]),
      3: entry(3, 'Finale', { year: 2011, month: 1 }),
    });
    const why = screen.getByRole('button', { name: 'Why is this here? Finale' });
    expect(why).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(why);
    const reason = document.getElementById(why.getAttribute('aria-controls'));
    expect(reason).toBeVisible();
    expect(reason).toHaveTextContent('Sequel to Extra on AniList, so it comes after it.');
    expect(reason).not.toHaveTextContent('not shown in this view');

    await userEvent.click(screen.getByRole('tab', { name: 'Essential only' }));
    expect(document.getElementById('why-3')).toHaveTextContent('That entry is not shown in this view.');

    await userEvent.click(screen.getByRole('tab', { name: 'Release order' }));
    expect(screen.queryByRole('button', { name: /Why is this here/ })).toBeNull();
  });
});

// @vitest-environment node
//
// This file tests pure functions with no DOM involvement. Left on the
// project's default jsdom environment it took over ten minutes to start;
// under node it finishes in about two seconds. Component tests keep jsdom
// via the config - only the pure-logic suites opt out.

import { describe, it, expect } from 'vitest';
import {
  classify,
  collectFranchise,
  placementReasons,
  storyOrder,
  watchOrders,
} from './franchiseGraph';
import { drawableFranchise } from './graphLayout';

/**
 * A miniature franchise with the property that makes this feature necessary:
 * the prequel aired three years after the entry it precedes. Watching these
 * in release order tells the story backwards, which is exactly the trap a
 * newcomer falls into.
 *
 * Modelled on Monogatari, where Bakemonogatari (2009) is preceded by
 * Nekomonogatari Kuro (2012).
 */
const FIXTURE = {
  1: {
    id: 1,
    title: 'Bakemonogatari',
    type: 'ANIME',
    format: 'TV',
    episodes: 15,
    startDate: { year: 2009, month: 7 },
    relations: [
      { id: 2, relationType: 'PREQUEL', type: 'ANIME' },
      { id: 3, relationType: 'SEQUEL', type: 'ANIME' },
      { id: 4, relationType: 'SIDE_STORY', type: 'ANIME' },
      { id: 5, relationType: 'ADAPTATION', type: 'MANGA' },
      { id: 6, relationType: 'ALTERNATIVE', type: 'ANIME' },
      { id: 9, relationType: 'CHARACTER', type: 'ANIME' },
    ],
  },
  2: {
    id: 2,
    title: 'Nekomonogatari Kuro',
    type: 'ANIME',
    format: 'TV',
    episodes: 4,
    startDate: { year: 2012, month: 12 },
    relations: [{ id: 1, relationType: 'SEQUEL', type: 'ANIME' }],
  },
  3: {
    id: 3,
    title: 'Nisemonogatari',
    type: 'ANIME',
    format: 'TV',
    episodes: 11,
    startDate: { year: 2012, month: 1 },
    relations: [{ id: 1, relationType: 'PREQUEL', type: 'ANIME' }],
  },
  4: {
    id: 4,
    title: 'Koyomimonogatari',
    type: 'ANIME',
    format: 'ONA',
    episodes: 12,
    startDate: { year: 2016, month: 1 },
    relations: [{ id: 1, relationType: 'PARENT', type: 'ANIME' }],
  },
  5: { id: 5, title: 'Bakemonogatari (novel)', type: 'MANGA', format: 'NOVEL' },
  6: {
    id: 6,
    title: 'Bakemonogatari Recap',
    type: 'ANIME',
    format: 'SPECIAL',
    episodes: 1,
    startDate: { year: 2010, month: 1 },
    relations: [],
  },
  9: {
    id: 9,
    title: 'Unrelated Crossover Film',
    type: 'ANIME',
    format: 'MOVIE',
    startDate: { year: 2020, month: 1 },
    relations: [],
  },
};

const fetchEntry = async (id) => FIXTURE[id] || null;

describe('classify', () => {
  it('treats a recap as a recap, however it is related', () => {
    expect(classify(FIXTURE[6], 'ALTERNATIVE')).toBe('recap');
  });

  it('treats a side story as a side entry', () => {
    expect(classify(FIXTURE[4], 'SIDE_STORY')).toBe('side');
  });

  it('treats a main TV entry as main', () => {
    expect(classify(FIXTURE[1], undefined)).toBe('main');
  });

  it('treats promotional formats as promos', () => {
    expect(classify({ title: 'OP Theme', format: 'MUSIC' })).toBe('promo');
  });
});

describe('collectFranchise', () => {
  it('collects the anime entries reachable through franchise relations', async () => {
    const { entries } = await collectFranchise(1, fetchEntry);
    expect([...entries.keys()].sort()).toEqual([1, 2, 3, 4, 6]);
  });

  it('does not follow adaptations into manga or novels', async () => {
    const { entries } = await collectFranchise(1, fetchEntry);
    expect(entries.has(5)).toBe(false);
  });

  it('does not follow CHARACTER edges out of the franchise', async () => {
    // One shared character should not drag an unrelated crossover film in.
    const { entries } = await collectFranchise(1, fetchEntry);
    expect(entries.has(9)).toBe(false);
  });

  it('respects the entry cap', async () => {
    const { entries } = await collectFranchise(1, fetchEntry, { maxEntries: 2 });
    expect(entries.size).toBeLessThanOrEqual(2);
  });

  it('reports an entry that failed to load instead of quietly ending there', async () => {
    // Bakemonogatari's sequel failing used to cut the franchise short at
    // that point, and the shorter result carried no sign of it.
    const graph = await collectFranchise(1, (id) => (id === 3 ? null : fetchEntry(id)));
    expect(graph.entries.has(3)).toBe(false);
    expect(graph.failed).toEqual([3]);
    expect(watchOrders(graph, 1).failed).toEqual([3]);
  });

  it('reports no failures when every entry loads', async () => {
    expect((await collectFranchise(1, fetchEntry)).failed).toEqual([]);
  });
});

describe('storyOrder', () => {
  it('puts the prequel first even though it aired three years later', async () => {
    const graph = await collectFranchise(1, fetchEntry);
    const { order } = storyOrder(graph);

    const neko = order.indexOf(2); // 2012, but first chronologically
    const bake = order.indexOf(1); // 2009
    const nise = order.indexOf(3); // 2012, after Bakemonogatari

    expect(neko).toBeLessThan(bake);
    expect(bake).toBeLessThan(nise);
  });

  it('reports nothing as cyclic for a well-formed franchise', async () => {
    const graph = await collectFranchise(1, fetchEntry);
    expect(storyOrder(graph).cycles).toEqual([]);
  });

  it('survives contradictory relation data instead of looping', () => {
    // Each entry claims the other is its prequel, which happens in real data.
    const entries = new Map([
      [1, { id: 1, title: 'A', startDate: { year: 2001 } }],
      [2, { id: 2, title: 'B', startDate: { year: 2002 } }],
    ]);
    const edges = [
      { from: 1, to: 2, type: 'PREQUEL' },
      { from: 2, to: 1, type: 'PREQUEL' },
    ];

    const { order, cycles } = storyOrder({ entries, edges });
    expect(order).toHaveLength(2);
    expect(cycles).toHaveLength(2); // surfaced, not silently mis-ordered
  });
});

describe('watchOrders', () => {
  it('lists announced entries last, by the dates they carry rather than by id', () => {
    const entry = (id, status, year) => [id, { id, title: `T${id}`, format: 'TV', status, startDate: { year }, relations: [] }];
    const entries = new Map([
      entry(1, 'NOT_YET_RELEASED', null), entry(2, 'NOT_YET_RELEASED', 2028),
      entry(3, 'NOT_YET_RELEASED', 2027), entry(4, 'FINISHED', null), entry(5, 'FINISHED', 2030),
    ]);
    const { release } = watchOrders({ entries, edges: [], failed: [], cut: [] }, 5);
    expect(release.map((e) => e.id)).toEqual([5, 4, 3, 2, 1]);
  });

  it('gives release order that differs from story order', async () => {
    const graph = await collectFranchise(1, fetchEntry);
    const { release, story } = watchOrders(graph, 1);

    expect(release.map((e) => e.id)).not.toEqual(story.map((e) => e.id));
    expect(release[0].id).toBe(1); // 2009 aired first
    expect(story[0].id).toBe(2); // but the prequel comes first in the story
  });

  it('strips recaps and side entries from the essential path', async () => {
    const graph = await collectFranchise(1, fetchEntry);
    const { essential } = watchOrders(graph, 1);

    const kinds = new Set(essential.map((e) => e.kind));
    expect(kinds).toEqual(new Set(['main']));
    expect(essential.some((e) => e.id === 6)).toBe(false); // the recap
    expect(essential.some((e) => e.id === 4)).toBe(false); // the side story
  });

  it('keeps every entry in the full story order', async () => {
    const graph = await collectFranchise(1, fetchEntry);
    const { story } = watchOrders(graph, 1);
    expect(story).toHaveLength(5);
  });
});

describe('placementReasons', () => {
  const entry = (id, title, year, relations = [], extra = {}) => ({
    id, title, format: 'TV', startDate: { year, month: 1 },
    relations: relations.map(([relationType, to, name]) =>
      ({ id: to, relationType, type: 'ANIME', title: name })),
    ...extra,
  });
  const reasons = async (entries, seed = 1) => {
    const all = Object.fromEntries(entries.map((e) => [e.id, e]));
    const graph = await collectFranchise(seed, async (id) => all[id]);
    const found = placementReasons(graph, watchOrders(graph, seed));
    return Object.fromEntries([...found].map(([id, reason]) => [all[id].title, reason.text]));
  };

  it('names the prequel or sequel link that holds an entry in place', async () => {
    // Each link is stated from one end only: by the later entry for the first,
    // by the earlier entry for the second.
    expect(await reasons([
      entry(1, 'Middle', 2009, [['PREQUEL', 2], ['SEQUEL', 3]]),
      entry(2, 'Early', 2016),
      entry(3, 'Late', 2012),
    ])).toEqual({
      Early: 'Prequel to Middle on AniList, so it comes before it.',
      Middle: 'Sequel to Early on AniList, so it comes after it.',
      Late: 'Sequel to Middle on AniList, so it comes after it.',
    });
  });

  it('says plainly when no link places an entry, and what does', async () => {
    const found = await reasons([
      entry(1, 'Series', 2009, [['SIDE_STORY', 2], ['ALTERNATIVE', 3], ['SUMMARY', 4], ['SEQUEL', 6], ['ALTERNATIVE', 5]]),
      entry(2, 'Side', 2010),
      entry(3, 'Other', 2011),
      entry(4, 'Digest', 2012),
      entry(5, 'Film', null, [], { status: 'NOT_YET_RELEASED' }),
      entry(6, 'Next', 2013),
    ]);

    expect(found.Other).toBe(
      'No prequel or sequel link to another entry listed here places it. It is placed by release date among the entries that could come next.');
    expect(found.Side).toBe(
      'AniList lists it as a side story of Series, which does not set its position. ' +
      'As a side story it sorts behind main entries, then by release date.');
    expect(found.Digest).toBe(
      'No prequel or sequel link to another entry listed here places it. ' +
      'As a recap it sorts behind main entries, then by release date.');
    expect(found.Film).toBe(
      'No prequel or sequel link to another entry listed here places it. ' +
      'It is not out yet, so release date puts it late.');
  });

  it('names a prequel that is not listed instead of claiming a date placed it', async () => {
    const chain = [1, 2, 3, 4, 5].map((id) => entry(
      id, `Part ${id}`, 2000 + id,
      [['PREQUEL', id + 1, `Part ${id + 1}`]]
    ));
    const found = await reasons([...chain, entry(6, 'Part 6', 2006)]);

    expect(found['Part 5']).toBe(
      'Prequel to Part 4 on AniList, so it comes before it. ' +
      'AniList also lists a prequel, Part 6, that is not listed here.');

    const alone = await reasons([
      entry(1, 'Series', 2009, [['SIDE_STORY', 2]]),
      entry(2, 'Spin', 2010, [['PREQUEL', 3]]),
    ]);
    expect(alone.Spin).toContain('AniList says its prequel is not listed here, so its place is approximate.');
  });

  it('calls the place a guess where the links contradict each other', async () => {
    const found = await reasons([
      entry(1, 'Left', 2009, [['PREQUEL', 2]]),
      entry(2, 'Right', 2010, [['PREQUEL', 1]]),
    ]);

    expect(found.Left).toBe(
      'Links on AniList contradict each other here or just before, so its place is a guess.');
  });

  it('agrees with every arrow the graph draws', async () => {
    const graph = await collectFranchise(1, fetchEntry);
    const orders = watchOrders(graph, 1);
    const found = placementReasons(graph, orders);
    const { drawn } = drawableFranchise(graph, orders);
    const arrows = drawn.edges.filter((e) => e.type !== 'SIDE_STORY');
    expect(arrows.length).toBeGreaterThan(0);

    for (const node of drawn.nodes) {
      const into = arrows.filter((e) => e.to === node.id).map((e) => e.from);
      const from = arrows.filter((e) => e.from === node.id).map((e) => e.to);
      const { text, other } = found.get(node.id);
      if (into.length) {
        expect(text).toMatch(/^Sequel to /);
        expect(into).toContain(other);
      } else if (from.length) {
        expect(text).toMatch(/^Prequel to /);
        expect(from).toContain(other);
      }
    }
  });
});

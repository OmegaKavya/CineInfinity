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

/** A small franchise with every kind of link, format, status and gap, from a seed number. */
function generate(run) {
  let state = run + 1;
  const random = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];

  const size = 2 + Math.floor(random() * 6);
  const all = {};
  for (let id = 1; id <= size; id += 1) {
    all[id] = {
      id,
      title: random() < 0.15 ? `Part ${id} Recap` : `Part ${id}`,
      format: pick(['TV', 'TV', 'TV', 'MOVIE', 'SPECIAL', 'MUSIC']),
      episodes: pick([1, 12]),
      status: pick(['FINISHED', 'FINISHED', 'FINISHED', 'NOT_YET_RELEASED', 'CANCELLED']),
      startDate: { year: pick([2001, 2002, 2003, null]), month: pick([1, 6, undefined]) },
      relations: [],
    };
  }
  const link = (from, relationType, to) => all[from].relations.push({ id: to, relationType, type: 'ANIME' });
  for (let id = 2; id <= size; id += 1) {
    const other = 1 + Math.floor(random() * (id - 1));
    const [from, to] = random() < 0.5 ? [id, other] : [other, id];
    link(from, pick(['SEQUEL', 'PREQUEL', 'SIDE_STORY', 'SPIN_OFF', 'SUMMARY', 'ALTERNATIVE', 'ALTERNATIVE']), to);
  }
  // Sometimes a prequel that cannot be fetched.
  if (random() < 0.3) link(1 + Math.floor(random() * size), 'PREQUEL', 99);
  return { all, seed: 1 + Math.floor(random() * size) };
}

const KIND_WORDS = { 'main entries': 'main', 'side stories': 'side', recaps: 'recap', promos: 'promo' };

/**
 * Every claim about order in the reasons, checked against the story order
 * itself. Two entries were ready at the same time if neither was placed before
 * all the prequels of the other had been.
 */
function claimsOf(graph, orders, reasons) {
  const place = new Map(orders.story.map((e, i) => [e.id, i]));
  const readyAt = new Map(orders.story.map((e) => [e.id, 0]));
  for (const { from, to, type } of graph.edges) {
    if (type !== 'PREQUEL' && type !== 'SEQUEL') continue;
    const [first, then] = type === 'PREQUEL' ? [to, from] : [from, to];
    readyAt.set(then, Math.max(readyAt.get(then), place.get(first) + 1));
  }
  const stuck = new Set(orders.cycles);
  const together = (a, b) => a !== b && !stuck.has(a) && !stuck.has(b) &&
    readyAt.get(a) <= place.get(b) && readyAt.get(b) <= place.get(a);
  const missing = new Set(orders.incomplete);
  const out = (e) => e.status !== 'NOT_YET_RELEASED' && !(e.status === 'CANCELLED' && !e.startDate.year);
  const date = (e) => e.startDate.year * 100 + (e.startDate.month || 0);

  const claims = [];
  for (const entry of orders.story) {
    const { id } = entry;
    let { text, other } = reasons.get(id);
    const at = place.get(id);
    const claim = (kind, held) => claims.push([`${kind}: ${entry.title}: ${reasons.get(id).text}`, held]);
    const all = (kind, rivals) => claim(kind, rivals.every((r) => !together(id, r.id) || place.get(r.id) < at));
    const peers = orders.story.filter((e) => e.kind === entry.kind && !missing.has(e.id));
    const take = (pattern, check) => {
      const found = text.match(pattern);
      if (found) {
        check(found);
        text = text.replace(found[0], '');
      }
    };

    take(/Sequel to .*? on AniList, so it comes after it\./, () => claim('after', place.get(other) < at));
    take(/Prequel to .*? on AniList, so it comes before it\./, () => claim('before', place.get(other) > at));
    take(/As a [a-z ]+? it sorts behind (.*?) ready at the same time\./, ([, list]) => {
      const kinds = list.split(/, | and /).map((words) => KIND_WORDS[words]);
      all('behind kinds', orders.story.filter((e) => kinds.includes(e.kind)));
    });
    take(/so it sorts behind other .*? with nothing missing, and its place is approximate\./,
      () => all('behind nothing missing', peers));
    take(/so it sorts behind (dated, )?released .*? ready at the same time\./, ([, dated]) =>
      all('behind released', peers.filter((e) => out(e) && (!dated || e.startDate.year))));
    take(/Among .*? ready at the same time, it goes by release date\./, () => claim('by date', peers
      .filter((r) => together(id, r.id) && out(r) && r.startDate.year && date(r) !== date(entry))
      .every((r) => (date(r) < date(entry)) === (place.get(r.id) < at))));

    // Nothing else may speak of order without being checked above.
    const unchecked = text.replace(/neither before nor after/, '').match(/behind|before|after|by release date/);
    if (unchecked) claim('unchecked', false);
  }
  return claims;
}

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
      'No prequel or sequel link to another entry listed here places it. ' +
      'Among main entries ready at the same time, it goes by release date.');
    // The link to the opened series is what ranks it, so it cannot be said to do nothing.
    expect(found.Side).toBe(
      'AniList lists it as a side story of Series. That link puts it neither before nor after Series, ' +
      'but it does rank it as a side story. ' +
      'As a side story it sorts behind main entries ready at the same time. ' +
      'Among side stories ready at the same time, it goes by release date.');
    expect(found.Digest).toContain(
      'As a recap it sorts behind main entries and side stories ready at the same time.');
    expect(found.Film).toBe(
      'No prequel or sequel link to another entry listed here places it. ' +
      'It is not out yet, so it sorts behind released main entries ready at the same time.');
  });

  it('says an undated cancelled entry was cancelled, and what a promo sorts behind', async () => {
    const found = await reasons([
      entry(1, 'Series', 2009, [['ALTERNATIVE', 2], ['ALTERNATIVE', 3]]),
      entry(2, 'Dropped', null, [], { status: 'CANCELLED' }),
      entry(3, 'Clip', 2010, [], { format: 'MUSIC' }),
    ]);

    expect(found.Dropped).toContain('It was cancelled, so it sorts behind released main entries');
    expect(found.Dropped).not.toContain('not out yet');
    expect(found.Clip).toContain(
      'As a promo it sorts behind main entries, side stories and recaps ready at the same time.');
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
    expect(alone.Spin).toContain(
      'Its prequel is not listed here, so it sorts behind other side stories with nothing missing, ' +
      'and its place is approximate.');
  });

  it('calls the place a guess where the links contradict each other', async () => {
    const found = await reasons([
      entry(1, 'Left', 2009, [['PREQUEL', 2]]),
      entry(2, 'Right', 2010, [['PREQUEL', 1]]),
    ]);

    expect(found.Left).toBe(
      'Links on AniList contradict each other here or just before, so its place is a guess.');
  });

  it('makes no claim about order that the order does not bear out', async () => {
    const seen = new Set();
    for (let run = 0; run < 3000; run += 1) {
      const { all, seed } = generate(run);
      const graph = await collectFranchise(seed, async (id) => all[id]);
      const orders = watchOrders(graph, seed);
      for (const [claim, held] of claimsOf(graph, orders, placementReasons(graph, orders))) {
        expect(held, `franchise ${run}: ${claim}`).toBe(true);
        seen.add(claim.split(':')[0]);
      }
      // What the graph draws as an arrow has to hold too.
      const place = new Map(orders.story.map((e, i) => [e.id, i]));
      for (const edge of drawableFranchise(graph, orders).drawn.edges.filter((e) => e.ordering)) {
        if (orders.cycles.includes(edge.from) || orders.cycles.includes(edge.to)) continue;
        expect(place.get(edge.from), `franchise ${run}: arrow ${edge.type}`).toBeLessThan(place.get(edge.to));
      }
    }
    // Every kind of claim was actually made.
    expect([...seen].sort()).toEqual(
      ['after', 'before', 'behind kinds', 'behind nothing missing', 'behind released', 'by date']);
  });

  it('agrees with every line the graph draws, arrow or not', async () => {
    // Extra is a side story of the sequel, yet older, so the list has it first.
    const all = Object.fromEntries([
      entry(1, 'Series', 2009, [['SEQUEL', 2]]),
      entry(2, 'Sequel', 2012, [['SIDE_STORY', 3]]),
      entry(3, 'Extra', 2010),
    ].map((e) => [e.id, e]));
    const graph = await collectFranchise(1, async (id) => all[id]);
    const orders = watchOrders(graph, 1);
    const found = placementReasons(graph, orders);
    const { drawn } = drawableFranchise(graph, orders);
    const place = new Map(orders.story.map((e, i) => [e.id, i]));

    expect(drawn.edges.map((e) => [e.type, e.ordering])).toEqual([['SEQUEL', true], ['SIDE_STORY', false]]);
    expect(place.get(3)).toBeLessThan(place.get(2));
    for (const edge of drawn.edges) {
      const { text } = found.get(edge.to);
      if (edge.ordering) {
        expect(place.get(edge.from)).toBeLessThan(place.get(edge.to));
        expect(text).toMatch(/^Sequel to /);
      } else {
        expect(text).toContain('puts it neither before nor after Sequel');
      }
    }
  });
});

import { describe, it, expect } from 'vitest';
import { depths, layout, dependencyEdge, drawableFranchise, releaseLabel, entryLabel, releasedLater } from './graphLayout';

describe('depth', () => {
  it('places a root at zero and each dependant after it', () => {
    const d = depths([1, 2, 3], [{ from: 1, to: 2 }, { from: 2, to: 3 }]);
    expect([d.get(1), d.get(2), d.get(3)]).toEqual([0, 1, 2]);
  });

  it('uses the longest path, not the shortest', () => {
    // 3 is reachable from 1 directly and via 2. Drawn at the shortest depth
    // it would sit beside 2, and the 2 -> 3 edge would run backwards.
    const d = depths([1, 2, 3], [
      { from: 1, to: 2 }, { from: 2, to: 3 }, { from: 1, to: 3 },
    ]);
    expect(d.get(3)).toBe(2);
  });

  it('returns rather than overflowing the stack on a cycle', () => {
    const d = depths([1, 2], [{ from: 1, to: 2 }, { from: 2, to: 1 }]);
    expect(Number.isFinite(d.get(1))).toBe(true);
    expect(Number.isFinite(d.get(2))).toBe(true);
  });

  it('ignores edges pointing outside the node set', () => {
    const d = depths([1], [{ from: 99, to: 1 }]);
    expect(d.get(1)).toBe(0);
  });
});

describe('layout', () => {
  const nodes = [{ id: 1 }, { id: 2 }, { id: 3 }];

  it('gives every node a column and a row', () => {
    const out = layout(nodes, [{ from: 1, to: 2 }, { from: 2, to: 3 }]);
    expect(out.nodes).toHaveLength(3);
    expect(out.columns).toBe(3);
    out.nodes.forEach((n) => {
      expect(Number.isFinite(n.column)).toBe(true);
      expect(Number.isFinite(n.offset)).toBe(true);
    });
  });

  it('stacks nodes that share a column without overlapping', () => {
    const out = layout(nodes, [{ from: 1, to: 2 }, { from: 1, to: 3 }]);
    const second = out.nodes.filter((n) => n.column === 1);
    expect(second).toHaveLength(2);
    expect(second[0].offset).not.toBe(second[1].offset);
  });

  it('centres a short column against the tallest one', () => {
    const out = layout([{ id: 1 }, { id: 2 }, { id: 3 }], [
      { from: 1, to: 2 }, { from: 1, to: 3 },
    ]);
    // One node in column 0, two in column 1: the single node sits between
    // them rather than level with the first.
    expect(out.nodes.find((n) => n.id === 1).offset).toBe(0.5);
  });

  it('resolves each edge to the nodes it joins', () => {
    const out = layout(nodes, [{ from: 1, to: 2, type: 'SEQUEL' }]);
    expect(out.edges[0].source.id).toBe(1);
    expect(out.edges[0].target.id).toBe(2);
  });

  it('drops an edge whose endpoint was never collected', () => {
    // The traversal caps entries, so edges can point at nodes that were
    // never fetched. Drawing one would throw on a missing position.
    const out = layout(nodes, [{ from: 1, to: 404 }]);
    expect(out.edges).toHaveLength(0);
  });
});


describe('dependencyEdge', () => {
  it('turns a prequel round so it points from what comes first', () => {
    expect(dependencyEdge({ from: 2, to: 1, type: 'PREQUEL' })).toEqual({ from: 1, to: 2, type: 'PREQUEL' });
  });
  it('keeps sequels and side stories as given and drops other relations', () => {
    expect(dependencyEdge({ from: 1, to: 2, type: 'SEQUEL' })).toEqual({ from: 1, to: 2, type: 'SEQUEL' });
    expect(dependencyEdge({ from: 1, to: 3, type: 'SIDE_STORY' }).to).toBe(3);
    expect(dependencyEdge({ from: 1, to: 4, type: 'ALTERNATIVE' })).toBeNull();
  });
});

describe('drawableFranchise', () => {
  const entries = [{ id: 1, title: 'A' }, { id: 2, title: 'B' }, { id: 3, title: 'Recap' }];
  const graph = {
    edges: [
      { from: 2, to: 1, type: 'PREQUEL' },
      { from: 1, to: 2, type: 'SEQUEL' },
      { from: 1, to: 3, type: 'SUMMARY' },
    ],
  };

  it('draws the essential entries, with every arrow pointing forwards', () => {
    const { drawn, keep } = drawableFranchise(graph, { essential: entries.slice(0, 2), story: entries });
    expect([...keep].sort()).toEqual([1, 2]);
    const column = new Map(drawn.nodes.map((n) => [n.id, n.column]));
    expect(column.get(1)).toBeLessThan(column.get(2));
  });

  it('falls back to the full story order when nothing is essential', () => {
    const { keep } = drawableFranchise(graph, { essential: [], story: entries });
    expect(keep.size).toBe(3);
  });

  it('draws a link stated from both ends as one arrow', () => {
    // The fixture's 1 -> 2 link is listed as 1's SEQUEL and as 2's PREQUEL.
    const { drawn } = drawableFranchise(graph, { essential: entries.slice(0, 2), story: entries });
    expect(drawn.edges.map((e) => `${e.from}->${e.to}`)).toEqual(['1->2']);
  });

  it('gives a link the same type whichever end the traversal met first', () => {
    // Seeded from the other end, the traversal lists the SEQUEL before the
    // PREQUEL, and the merged arrow used to take whichever came first.
    const orders = { essential: entries.slice(0, 2), story: entries };
    const reversed = { edges: [...graph.edges].reverse() };
    const types = (g) => drawableFranchise(g, orders).drawn.edges.map((e) => e.type);
    expect(types(reversed)).toEqual(types(graph));
  });

  it('marks only a prequel released after the entry it precedes', () => {
    const marked = (spine) => drawableFranchise(graph, { essential: spine, story: spine }).drawn.edges[0].backwards;
    expect(marked([{ id: 1, startDate: { year: 2016 } }, { id: 2, startDate: { year: 2009 } }])).toBe(true);
    expect(marked([{ id: 1, startDate: { year: 2009 } }, { id: 2, startDate: { year: 2012 } }])).toBe(false);
    expect(marked(entries.slice(0, 2))).toBe(false);
  });

  it('does not mark a link into or out of an undated entry', () => {
    // AniList sends an unannounced entry as { year: null }, not without a
    // date, and 2020 > null is true.
    const marked = (spine) => drawableFranchise(graph, { essential: spine, story: spine }).drawn.edges[0].backwards;
    expect(marked([{ id: 1, startDate: { year: 2020, month: 4 } }, { id: 2, startDate: { year: null, month: null } }])).toBe(false);
    expect(marked([{ id: 1, startDate: { year: null, month: null } }, { id: 2, startDate: { year: 2020, month: 4 } }])).toBe(false);
  });

  it('marks a prequel released later in the same year, by month', () => {
    const marked = (spine) => drawableFranchise(graph, { essential: spine, story: spine }).drawn.edges[0].backwards;
    expect(marked([{ id: 1, startDate: { year: 2020, month: 11 } }, { id: 2, startDate: { year: 2020, month: 2 } }])).toBe(true);
    expect(marked([{ id: 1, startDate: { year: 2020, month: 2 } }, { id: 2, startDate: { year: 2020, month: 11 } }])).toBe(false);
    // Within one year an unknown month cannot be ordered, so it is not marked.
    expect(marked([{ id: 1, startDate: { year: 2020, month: 11 } }, { id: 2, startDate: { year: 2020, month: null } }])).toBe(false);
  });
});

describe('entries that are not out', () => {
  const due = (id, year, status = 'NOT_YET_RELEASED') => ({ id, title: `T${id}`, status, startDate: { year } });

  it('compares two announced entries by the dates they carry', () => {
    expect(releasedLater(due(1, 2028), due(2, 2027))).toBe(true);
    expect(releasedLater(due(2, 2027), due(1, 2028))).toBe(false);
    expect(releasedLater(due(1, null), due(2, 2027))).toBe(false);
  });

  it('puts an undated cancelled entry after what came out, but trusts a dated one', () => {
    const out = { id: 3, title: 'T3', status: 'FINISHED', startDate: { year: 2015 } };
    expect(releasedLater(due(1, null, 'CANCELLED'), out)).toBe(true);
    expect(releasedLater(due(1, 2010, 'CANCELLED'), out)).toBe(false);
  });

  it('says so on the node, which is what explains a marked arrow', () => {
    const cases = [
      [due(1, 2027), 'due 2027'],
      [due(1, null), 'not yet released'],
      [due(1, null, 'CANCELLED'), 'cancelled'],
      [due(1, 2010, 'CANCELLED'), '2010'],
      [due(1, 2010, null), '2010'],
    ];
    for (const [entry, label] of cases) expect(entryLabel(entry)).toBe(label);
  });
});

describe('release label', () => {
  it('prints the month only when it is known, and says when the year is not', () => {
    const cases = [
      [{ year: 2020, month: 11 }, 'Nov 2020'],
      [{ year: 2020, month: 1 }, 'Jan 2020'],
      [{ year: 2020, month: null }, '2020'],
      [{ year: 2020 }, '2020'],
      [{ year: null, month: 4 }, 'year unknown'],
      [undefined, 'year unknown'],
    ];
    for (const [date, label] of cases) expect(releaseLabel(date)).toBe(label);
  });
});

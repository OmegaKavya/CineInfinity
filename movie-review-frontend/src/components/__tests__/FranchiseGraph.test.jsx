// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import FranchiseGraph from '../FranchiseGraph';
import { drawableFranchise } from '../../lib/graphLayout';

describe('FranchiseGraph', () => {
  it('tells apart two entries from one year when the arrow is marked by month', () => {
    // A prequel released later in the same year: the arrow is coloured, so
    // the nodes must show the months that explain it.
    const entries = [
      { id: 1, title: 'Series', kind: 'main', startDate: { year: 2020, month: 2 } },
      { id: 2, title: 'Prequel', kind: 'main', startDate: { year: 2020, month: 11 } },
    ];
    const graph = {
      edges: [
        { from: 1, to: 2, type: 'PREQUEL' },
        { from: 2, to: 1, type: 'SEQUEL' },
      ],
    };
    const { drawn } = drawableFranchise(graph, { essential: entries, story: entries });
    const { container } = render(<FranchiseGraph drawn={drawn} />);

    expect(container.querySelectorAll('.fgraph__edge.is-backwards')).toHaveLength(1);
    const labels = [...container.querySelectorAll('.fgraph__node-year')].map((n) => n.textContent);
    expect(labels.sort()).toEqual(['Feb 2020', 'Nov 2020']);
  });
});

describe('FranchiseGraph titles', () => {
  it('keeps the part that tells two entries of a series apart', () => {
    const titles = ['Kizumonogatari Part 1: Tekketsu', 'Kizumonogatari Part 2: Nekketsu'];
    const nodes = titles.map((title, column) => ({
      id: column + 1, title, column, offset: 0, kind: 'main', startDate: { year: 2016 },
    }));
    const { container } = render(
      <FranchiseGraph drawn={{ nodes, edges: [], columns: 2, rows: 1 }} />
    );
    const labels = [...container.querySelectorAll('.fgraph__node')].map((g) =>
      [...g.querySelectorAll('.fgraph__node-title')].map((t) => t.textContent).join(' ')
    );
    expect(labels).toEqual(titles);
  });
});

describe('FranchiseGraph side stories', () => {
  it('gives an arrowhead only to a line that sets an order', () => {
    const entries = [1, 2, 3].map((id) => ({ id, title: `T${id}`, kind: 'main', startDate: { year: 2000 + id } }));
    const graph = { edges: [
      { from: 1, to: 2, type: 'SEQUEL' },
      { from: 2, to: 3, type: 'SIDE_STORY' },
    ] };
    const { drawn } = drawableFranchise(graph, { essential: entries, story: entries });
    const { container } = render(<FranchiseGraph drawn={drawn} />);

    const arrowed = (selector) => container.querySelector(`${selector} path`).getAttribute('marker-end');
    expect(arrowed('.fgraph__edge.is-sequel')).toBe('url(#arrow)');
    expect(arrowed('.fgraph__edge.is-side_story')).toBeNull();
  });
});

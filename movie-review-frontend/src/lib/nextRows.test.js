// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { nextRows } from './nextRows';

const row = (n) => ({ _id: `r${n}` });
const range = (from, to) => Array.from({ length: to - from }, (_, i) => row(from + i));

/** A server holding `rows`, three to a page. */
const serving = (rows) => async (page) => ({
  items: rows.slice((page - 1) * 3, page * 3),
  total: rows.length,
  hasMore: page * 3 < rows.length,
});

async function readAll(held, rows) {
  let all = held;
  for (let more = true; more;) {
    const next = await nextRows(all, 3, serving(rows));
    all = [...all, ...next.rows];
    more = next.hasMore;
  }
  return all.map((r) => r._id);
}

describe('nextRows', () => {
  it('reaches every row, once, after some of the loaded ones were deleted', async () => {
    // Rows 0 to 5 were loaded, then 0 to 3 deleted here and on the server.
    expect(await readAll(range(4, 6), range(4, 11))).toEqual(range(4, 11).map((r) => r._id));
  });

  it('passes over a page of rows already held, when newer ones have pushed them down', async () => {
    // Rows 4 to 9 were loaded, then four newer ones arrived above them.
    const { rows } = await nextRows(range(4, 10), 3, serving(range(0, 13)));
    expect(rows).toEqual([row(10), row(11)]);
  });
});

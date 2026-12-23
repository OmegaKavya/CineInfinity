/**
 * The rows that follow the ones already loaded, from a source that serves
 * numbered pages.
 *
 * The page is worked out from how many rows are held rather than counted up,
 * because deleting a row moves every later one up a place and a counter would
 * skip some. Rows already held are dropped, and a page of nothing else is
 * passed over, which happens when other people have added rows since.
 *
 * @param {{_id:string}[]} held
 * @param {number} pageSize
 * @param {(page:number) => Promise<{items?:object[], hasMore?:boolean, total?:number}>} ask
 */
export async function nextRows(held, pageSize, ask) {
  const seen = new Set(held.map((row) => row._id));
  let page = Math.floor(held.length / pageSize) + 1;
  for (;;) {
    const data = await ask(page);
    const rows = (data.items || []).filter((row) => !seen.has(row._id));
    if (rows.length || !data.hasMore) return { ...data, rows };
    page += 1;
  }
}

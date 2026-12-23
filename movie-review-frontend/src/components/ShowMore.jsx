/** The button under a list of reviews that goes on past what is loaded. */
export default function ShowMore({ list }) {
  if (!list.hasMore) return null;
  return (
    <button type="button" className="reviews-more" onClick={list.loadMore} disabled={list.loadingMore}>
      {list.loadingMore ? 'Loading…' : `Show more (${list.total - list.items.length} left)`}
    </button>
  );
}

import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import ShowMore from '../components/ShowMore';
import { getAwake } from '../api/awake';
import { useReviewPages } from '../hooks/useReviewPages';

/**
 * Search across what people wrote, rather than across film titles.
 *
 * The title search in the navbar asks OMDb. This asks the database, which is
 * the only thing here that can answer "who mentioned the ending" or "what did
 * people say about the score".
 */
export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') || '';
  const [draft, setDraft] = useState(query);
  const wanted = query.trim().length >= 2 ? query : '';
  const found = useReviewPages(
    wanted,
    (page) => getAwake('/reviews/search', { params: { q: wanted, ...page } }),
    'Search failed.'
  );

  useEffect(() => setDraft(query), [query]);

  return (
    <section className="search-page">
      <h2>Search reviews</h2>
      <p className="signal__status">
        Looks inside what people wrote, not just film titles.
      </p>

      <form
        className="search-page__form"
        onSubmit={(event) => {
          event.preventDefault();
          setParams(draft.trim() ? { q: draft.trim() } : {});
        }}
      >
        <input
          type="search"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="practical effects, the ending, the score…"
          aria-label="Search reviews"
        />
        <button type="submit">Search</button>
      </form>

      {found.loading && <p className="signal__status">Searching…</p>}
      {found.error && <p className="error-text" role="alert">{found.error}</p>}

      {wanted && !found.loading && !(found.error && !found.items.length) && (
        <p className="signal__status">
          {found.total === 0
            ? `Nothing mentions "${query}" yet.`
            : `${found.total} review${found.total === 1 ? '' : 's'} mention "${query}".`}
        </p>
      )}

      <ul className="search-page__results">
        {found.items.map((review) => (
          <li key={review._id}>
            <Link to={`/film/${review.movieId}`} className="search-page__film">
              {review.title || review.movieId}
            </Link>
            <span className="search-page__meta">
              {review.username} rated it {review.rating}/10
            </span>
            <p>{review.comment}</p>
          </li>
        ))}
      </ul>
      <ShowMore list={found} />
    </section>
  );
}

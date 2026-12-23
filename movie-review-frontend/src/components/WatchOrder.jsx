import { useEffect, useState } from 'react';
import { fetchEntry, prefetchEntries } from '../api/anilist';
import { readableError, visitorError } from '../api/client';
import { collectFranchise, positionReasons, unreleased, watchOrders } from '../lib/franchiseGraph';
import { drawableFranchise, notOut, releasedLater } from '../lib/graphLayout';
import { onTabKeys } from '../lib/tabKeys';
import { waitText, withWaits } from '../lib/waitAndRetry';
import FranchiseGraph from './FranchiseGraph';
import PosterImage from './PosterImage';
import SimilarAnime from './SimilarAnime';

const VIEWS = [
  { id: 'story', label: 'Story order', hint: 'Chronological. What most people mean by watch order.' },
  { id: 'essential', label: 'Essential only', hint: 'Story order with recaps, shorts and side stories removed.' },
  { id: 'release', label: 'Release order', hint: 'What aired when. Often tells the story out of sequence.' },
  { id: 'graph', label: 'Graph', hint: 'Why the order is what it is: each arrow runs from an entry to one that needs it first. A dashed line with no arrowhead joins a side story to its series and sets no order, whichever column it is drawn in. Select an entry to open its franchise.' },
];

const ORDINAL_RULES = new Intl.PluralRules('en', { type: 'ordinal' });
const SUFFIX = { one: 'st', two: 'nd', few: 'rd', other: 'th' };
const ordinal = (n) => `${n}${SUFFIX[ORDINAL_RULES.select(n)]}`;

const KIND_LABEL = { main: null, side: 'side story', recap: 'recap', promo: 'promo' };

/**
 * Where to start, and what order to continue in.
 *
 * The panel exists because release order and story order genuinely disagree:
 * Bakemonogatari aired in 2009 and its prequel in 2012, so anyone watching as
 * released meets the ending first. Showing both side by side makes the
 * problem visible rather than asking the viewer to trust one list.
 */
export default function WatchOrder({ anime, onClose, onSelect }) {
  const [view, setView] = useState('story');
  const [orders, setOrders] = useState(null);
  // The laid-out graph, kept beside the orders so the Graph tab is drawn from
  // the same traversal as the lists rather than a second one.
  const [drawing, setDrawing] = useState(null);
  const [reasons, setReasons] = useState(null);
  // Entries whose "why is this here" is open.
  const [explained, setExplained] = useState(() => new Set());
  const [loading, setLoading] = useState(false);
  // Seconds until a load stopped by a rate limit goes on.
  const [waiting, setWaiting] = useState(0);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  // The route builds a new `anime` object on every render of the app, so the
  // franchise is keyed on the id: typing in the navbar must not retrace it.
  const animeId = anime?.id;

  useEffect(() => {
    if (animeId === undefined) return undefined;

    let current = true;
    setLoading(true);
    setWaiting(0);
    setError('');
    setOrders(null);
    setDrawing(null);
    setExplained(new Set());

    withWaits(() => collectFranchise(animeId, fetchEntry, { prefetch: prefetchEntries }), {
      onWait: (seconds) => current && setWaiting(seconds),
      stillWanted: () => current,
    })
      .then((graph) => {
        if (!current) return;
        // Nothing came back, not even the entry asked for: that is a failed
        // request, not a franchise. Treated as data, an empty traversal used
        // to render as "release order and story order agree".
        if (!graph.entries.size) {
          throw visitorError('Could not load this franchise from AniList right now. The server may be starting up; try again in a minute.');
        }
        const resolved = watchOrders(graph, animeId);
        setOrders(resolved);
        setReasons(positionReasons(graph, resolved));
        setDrawing(drawableFranchise(graph, resolved).drawn);
      })
      .catch((err) => {
        if (current) setError(readableError(err, 'Could not work out the order.'));
      })
      .finally(() => {
        if (!current) return;
        setLoading(false);
        setWaiting(0);
      });

    return () => {
      current = false;
    };
  }, [animeId, attempt]);

  // A shared or bookmarked order is told apart from the rest of the site.
  const namedSeries =
    anime?.title || orders?.release.find((entry) => entry.id === animeId)?.title || '';
  useEffect(() => {
    if (!namedSeries) return undefined;
    document.title = `${namedSeries} watch order - CineInfinity`;
    return () => {
      document.title = 'CineInfinity';
    };
  }, [namedSeries]);

  const toggleReason = (id) => setExplained((open) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  if (!anime) return null;

  const list = view === 'graph' ? [] : orders?.[view] || [];

  // A franchise opened from ?anime=<id> arrives with no title, so take it
  // from the entry the resolver found rather than leaving the heading blank.
  const seedEntry =
    orders?.release?.find((entry) => entry.id === anime.id) || null;
  const franchiseIds = orders ? orders.release.map((entry) => entry.id) : [];

  const differs =
    orders &&
    orders.release.map((e) => e.id).join() !== orders.story.map((e) => e.id).join();

  // A release place is stated among the listed entries, and only when the
  // entry is known to be out before or after every other one of them. Without
  // a prequel, a failed entry or a broken cycle, the list itself is in doubt.
  const complete =
    orders &&
    !orders.failed.length && !orders.incomplete.length && !orders.cycles.length;
  const releasePlace = new Map();
  if (complete) {
    orders.release.forEach((entry, i) => {
      const settled = !unreleased(entry) && orders.release.every(
        (other) =>
          other.id === entry.id ||
          releasedLater(entry, other) ||
          releasedLater(other, entry)
      );
      if (settled) releasePlace.set(entry.id, i);
    });
  }
  const showReleasePlace = view === 'story' && differs;
  const contrast =
    showReleasePlace &&
    releasePlace.has(orders.release[0].id) &&
    releasedLater(orders.story[0], orders.release[0]);
  // One announced entry has a known place, last. Two have no order yet.
  const agrees =
    complete && !differs && orders.story.length > 1 &&
    orders.story.filter(unreleased).length <= 1 &&
    orders.story.every((entry) => unreleased(entry) || releasePlace.has(entry.id));

  return (
    <section className="watch-order">
      <header className="watch-order__header">
        <div>
          <h3>{namedSeries ? `Watch order: ${namedSeries}` : 'Watch order'}</h3>
          <p className="watch-order__sub">
            Built from how AniList relates these entries to each other.
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close watch order">×</button>
      </header>

      <div className="watch-order__tabs" role="tablist" onKeyDown={onTabKeys}>
        {VIEWS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={view === option.id}
            tabIndex={view === option.id ? 0 : -1}
            className={view === option.id ? 'active' : ''}
            onClick={() => setView(option.id)}
            title={option.hint}
          >
            {option.label}
          </button>
        ))}
      </div>

      <p className="watch-order__hint">{VIEWS.find((v) => v.id === view).hint}</p>

      {loading && waiting > 0 && (
        <p className="watch-order__note" role="status">
          This is a long franchise, and AniList answers only so many requests a
          minute. The rest will load by itself in {waitText(waiting)}.
        </p>
      )}

      {loading && (
        // Rows shaped like the real ones, so the panel holds its size while
        // the franchise is traced instead of collapsing to one line of text.
        <ol className="watch-order__list" aria-busy="true" aria-label="Tracing the franchise">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="watch-order__item watch-order__item--placeholder">
              <span className="watch-order__index">{i + 1}</span>
              <span className="watch-order__cover watch-order__cover--placeholder" />
              <span className="watch-order__body">
                <span className="placeholder-line" style={{ width: `${55 + ((i * 13) % 30)}%` }} />
                <span className="placeholder-line placeholder-line--short" />
              </span>
            </li>
          ))}
        </ol>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}{' '}
          <button type="button" className="catalogue__reset" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}

      {orders && orders.failed.length > 0 && (
        // A failed entry ends the traversal along that branch, so everything
        // past it is missing too. Shown as a full order, that read as the
        // whole franchise.
        <p className="watch-order__note watch-order__note--warn" role="alert">
          {orders.failed.length} entr{orders.failed.length === 1 ? 'y' : 'ies'} could not be loaded
          from AniList, so this order is missing part of the franchise.{' '}
          <button type="button" className="catalogue__reset" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}

      {agrees && (
        <p className="watch-order__note">
          In this list, release order and story order agree.
        </p>
      )}

      {orders && orders.incomplete.length > 0 && (
        // The traversal stops at a depth and entry cap, so a large franchise
        // always has entries whose predecessors were never fetched. Their
        // position is a guess, and saying so is better than implying
        // certainty the data does not support.
        <p className="watch-order__note">
          {orders.incomplete.length} entr{orders.incomplete.length === 1 ? 'y sits' : 'ies sit'} at
          the edge of what was traced, so {orders.incomplete.length === 1 ? 'its' : 'their'} exact
          position is approximate.
        </p>
      )}

      {orders && orders.cycles.length > 0 && (
        // Said out loud rather than hidden: relation data contains errors, and
        // a confidently wrong ordering is worse than an uncertain one.
        <p className="watch-order__note watch-order__note--warn">
          {orders.cycles.length} entr{orders.cycles.length === 1 ? 'y' : 'ies'} could not be
          placed confidently, because the relation data contradicts itself there, so treat their
          position as a guess.
        </p>
      )}

      {orders && orders.cut.length > 0 && (
        <p className="watch-order__note">
          Some related entries are past the trace limit and are not listed here.
        </p>
      )}

      {contrast && (
        <p className="watch-order__contrast">
          Of these, release order would start you on <strong>{orders.release[0].title}</strong> and
          story order on <strong>{orders.story[0].title}</strong>
          {{ cancelled: ', which was cancelled', 'not yet released': ', which is not out yet' }[notOut(orders.story[0])]}.
        </p>
      )}

      {!loading && !error && view === 'graph' && drawing && (
        <FranchiseGraph drawn={drawing} onSelect={onSelect} />
      )}

      {!loading && !error && view !== 'graph' && (
        <ol className="watch-order__list">
          {list.map((entry, index) => (
            <li key={entry.id} className={`watch-order__item watch-order__item--${entry.kind}`}>
              <span className="watch-order__index">{index + 1}</span>
              <PosterImage src={entry.cover} loading="lazy" className="watch-order__cover" />
              <span className="watch-order__body">
                <strong>{entry.title}</strong>
                <small>
                  {entry.format}
                  {entry.episodes ? ` · ${entry.episodes} ep` : ''}
                  {entry.startDate?.year ? ` · ${entry.startDate.year}` : ''}
                  {notOut(entry) ? ` · ${notOut(entry)}` : ''}
                  {KIND_LABEL[entry.kind] ? ` · ${KIND_LABEL[entry.kind]}` : ''}
                  {showReleasePlace && releasePlace.has(entry.id) && releasePlace.get(entry.id) !== index
                    ? ` · released ${ordinal(releasePlace.get(entry.id) + 1)} of the ${orders.release.length} listed here`
                    : ''}
                </small>
                {/* Release order is by date alone, so there is no link to name. */}
                {view !== 'release' && reasons?.has(entry.id) && (
                  <>
                    <button
                      type="button"
                      className="watch-order__why"
                      aria-expanded={explained.has(entry.id)}
                      aria-controls={`why-${entry.id}`}
                      // Which row, for someone moving between the buttons alone.
                      aria-label={`Why is this here? ${entry.title}`}
                      onClick={() => toggleReason(entry.id)}
                    >
                      Why is this here?
                    </button>
                    <span
                      id={`why-${entry.id}`}
                      className="watch-order__reason"
                      hidden={!explained.has(entry.id)}
                    >
                      {reasons.get(entry.id).text}
                      {reasons.get(entry.id).other !== undefined &&
                        !list.some((other) => other.id === reasons.get(entry.id).other) &&
                        ' That entry is not shown in this view.'}
                    </span>
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}

      {orders && view === 'essential' && list.length < orders.story.length && (
        <p className="watch-order__note">
          {orders.story.length - list.length} entries hidden: recaps, promos and side stories.
        </p>
      )}

      {seedEntry && (
        <SimilarAnime
          seed={seedEntry}
          excludeIds={franchiseIds}
          onSelect={onSelect}
        />
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { fetchEntry, prefetchEntries, searchAnime } from '../api/anilist';
import { readableError, visitorError } from '../api/client';
import { collectFranchise, watchOrders } from '../lib/franchiseGraph';
import { drawableFranchise } from '../lib/graphLayout';
import { waitText, withWaits } from '../lib/waitAndRetry';
import FranchiseGraph from '../components/FranchiseGraph';
import './HowPage.css';

/**
 * How the resolver works, drawn from live data.
 *
 * This page exists because the claim "it sorts by dependency, not by date"
 * is easy to make and easy to fake. Here the graph is fetched, laid out and
 * drawn in front of you: nodes in columns by dependency depth, edges typed
 * by relation, and the release year printed on each one. When a 2016 entry
 * sits in the first column and a 2009 entry in the second, the edge points
 * forwards while the years run backwards, and that contradiction is the
 * argument. Nothing here is a mockup.
 */

const PRESETS = [
  { label: 'Monogatari', query: 'Bakemonogatari', note: 'the hard case: a prequel seven years late' },
  { label: 'Fate', query: 'Fate/Zero', note: 'a prequel written after the route it precedes' },
  { label: 'Haruhi', query: 'The Melancholy of Haruhi Suzumiya', note: 'broadcast deliberately out of order' },
];

const EDGE_LABEL = {
  PREQUEL: 'prequel',
  SEQUEL: 'sequel',
  SIDE_STORY: 'side story',
  PARENT: 'parent',
  ALTERNATIVE: 'alternative',
};

export default function HowPage() {
  const [active, setActive] = useState(PRESETS[0]);
  // Bumped to load the same preset again. Selecting the active preset set
  // state to the value it already held, so after a failure nothing reran.
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ status: 'loading' });

  const choose = (preset) => {
    setActive(preset);
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    // Switching preset mid-load left the first load running, and whichever
    // finished last was drawn under the other preset's button.
    let current = true;
    setState({ status: 'loading' });

    withWaits(async () => {
      const matches = await searchAnime(active.query, 1);
      if (!matches.length) throw visitorError('Nothing matched that title.');

      const seed = matches[0];
      const graph = await collectFranchise(seed.id, fetchEntry, {
        maxEntries: 18,
        prefetch: prefetchEntries,
      });
      // Not even the seed loaded: a failed request, which used to be drawn
      // as an empty graph and called ready.
      if (!graph.entries.size) {
        throw visitorError('Could not load this franchise from AniList right now.');
      }
      const orders = watchOrders(graph, seed.id);

      const { spine, keep, drawn } = drawableFranchise(graph, orders);

      if (!current) return;
      setState({
        status: 'ready',
        seed,
        drawn,
        release: orders.release.filter((e) => keep.has(e.id)),
        story: spine,
        cycles: orders.cycles?.length || 0,
        hidden: orders.story.length - spine.length,
        fetched: graph.entries.size,
        failed: orders.failed.length,
      });
    }, {
      onWait: (waiting) => current && setState({ status: 'loading', waiting }),
      stillWanted: () => current,
    }).catch((error) => {
      if (current) setState({ status: 'error', message: readableError(error, 'Could not load this franchise.') });
    });

    return () => {
      current = false;
    };
  }, [active, attempt]);

  useEffect(() => {
    document.title = 'How the resolver works - CineInfinity';
    return () => { document.title = 'CineInfinity'; };
  }, []);

  return (
    <article className="how">
      <header className="how__header">
        <p className="how__eyebrow">How it works</p>
        <h1>Release order is an ordering. It is just the wrong one.</h1>
        <p className="how__lede">
          A franchise is a directed graph: each entry names the ones it
          follows. Sorting by date ignores those edges, which is why a prequel
          made years later lands at the end. The fix is a topological sort,
          and everything below is run live against AniList so you can check it
          rather than take my word for it.
        </p>
      </header>

      <nav className="how__picks" aria-label="Choose a franchise">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={preset.label === active.label ? 'is-active' : ''}
            onClick={() => choose(preset)}
          >
            <b>{preset.label}</b>
            <span>{preset.note}</span>
          </button>
        ))}
      </nav>

      {state.status === 'loading' && (
        <p className="how__status" role="status">
          {state.waiting
            ? `AniList answers only so many requests a minute. This goes on by itself in ${waitText(state.waiting)}.`
            : 'Walking the relation graph…'}
        </p>
      )}

      {state.status === 'error' && (
        <p className="error-text" role="alert">
          {state.message} The resolver depends on a live API; this is what a
          failure looks like rather than a placeholder.{' '}
          <button type="button" className="catalogue__reset" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}

      {state.status === 'ready' && (
        <>
          <section className="how__step">
            <h2><span>1</span> The graph, as fetched</h2>
            <p>
              Each arrow runs from an entry to one that needs it first, and
              columns follow the arrows. A dashed line with no arrowhead is a
              side story: it sets no order, and its column is only where it is
              drawn. Watch the dates. Where they run backwards against an
              arrow, release order and story order disagree, and that is the
              case this resolver exists for.
            </p>
            <FranchiseGraph drawn={state.drawn} />
            <p className="how__caption">
              {state.drawn.nodes.length} entries on the spine, {state.drawn.edges.length}{' '}
              edges, {state.fetched} fetched before the cap.
              {state.hidden > 0 && ` ${state.hidden} recaps and shorts are classified and left out.`}
              {state.cycles > 0 &&
                ` ${state.cycles} ${state.cycles === 1 ? 'entry sits' : 'entries sit'} in a cycle in AniList's relation data, so ${state.cycles === 1 ? 'it is' : 'they are'} placed last and that part of the order is a guess.`}
              {state.failed > 0 &&
                ` ${state.failed} failed to load, so part of the franchise is missing; choose it again to retry.`}
            </p>
          </section>

          <section className="how__step">
            <h2><span>2</span> The two orderings</h2>
            <p>
              The same entries, sorted two ways. A line marks an entry that
              moves, and how far.
            </p>
            <Compare release={state.release} story={state.story} />
          </section>

          <section className="how__step how__step--notes">
            <h2><span>3</span> Where it is imperfect</h2>
            <ul>
              <li>
                The traversal is capped at 18 entries here and 60 in the app.
                A franchise larger than that is truncated, not resolved, and
                the count above says which happened.
              </li>
              <li>
                Relation edges are AniList's. Where an entry is mislabelled
                upstream the order inherits that, and no amount of sorting
                fixes a wrong edge.
              </li>
              <li>
                Cycles exist in real data. They are detected rather than hung
                on: the entries caught in one are placed last and flagged, but
                their position is a judgement call, not a correct answer.
              </li>
              <li>
                Story order is one opinion. Some franchises have a defensible
                release-order argument, and this page does not pretend
                otherwise.
              </li>
            </ul>
          </section>
        </>
      )}
    </article>
  );
}

function Compare({ release, story }) {
  const storyIndex = new Map(story.map((e, i) => [e.id, i]));

  return (
    <ol className="how__compare">
      {release.map((entry, i) => {
        const to = storyIndex.get(entry.id);
        const moved = to !== undefined && to !== i;
        return (
          <li key={entry.id} className={moved ? 'is-moved' : ''}>
            <span className="how__from">{i + 1}</span>
            <span className="how__title">{entry.title}</span>
            <span className="how__year">{entry.startDate?.year || ''}</span>
            <span className="how__to">
              {moved ? (
                <>
                  {to + 1}
                  <i>{to < i ? `up ${i - to}` : `down ${to - i}`}</i>
                </>
              ) : (
                <em>same</em>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

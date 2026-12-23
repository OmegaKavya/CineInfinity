/**
 * Resolving the order to watch an anime franchise in.
 *
 * The problem
 * -----------
 * Anime franchises are not released in the order they are meant to be
 * watched. Bakemonogatari aired in 2009; its prequel, Nekomonogatari Kuro,
 * aired in 2012. Fate, Gundam and Monogatari are notorious enough that
 * "<franchise> watch order" is a standing search query, usually answered by a
 * forum post somebody wrote years ago.
 *
 * Underneath, this is a graph problem. AniList publishes typed relation edges
 * between entries - PREQUEL, SEQUEL, SIDE_STORY, SPIN_OFF and so on. The
 * prequel/sequel edges form a directed acyclic graph whose topological order
 * *is* the chronological story order. Everything else is either a branch off
 * that spine or not story content at all.
 *
 * This module is deliberately pure: it takes entries and edges that someone
 * else fetched and returns orderings. That keeps the interesting logic
 * testable without a network, which is the part worth testing.
 *
 * Three orderings are produced, because there is no single right answer:
 *
 *   release    what aired when. Simple, and how most people accidentally
 *              watch things. Included for comparison.
 *   story      chronological order of the narrative, from the prequel/sequel
 *              DAG. What someone usually means by "watch order".
 *   essential  story order with recaps, compilations and promotional shorts
 *              removed. The shortest path through the actual plot.
 */

/**
 * Relation types worth following when walking outward from a seed entry.
 *
 * CHARACTER and OTHER are deliberately excluded. They link works that merely
 * share a character or a studio, and following them walks out of the
 * franchise entirely - one hop from a long-running series can reach a
 * crossover film and from there most of the medium.
 */
const TRAVERSABLE = new Set([
  'PREQUEL',
  'SEQUEL',
  'SIDE_STORY',
  'PARENT',
  'SPIN_OFF',
  'ALTERNATIVE',
  'SUMMARY',
]);

/** Only these edges order the story. The rest describe branches. */
export const SPINE = new Set(['PREQUEL', 'SEQUEL']);

const RECAP_PATTERN = /\b(recap|digest|compilation|summary|重|総集編)\b/i;
const PROMO_FORMATS = new Set(['MUSIC', 'PV', 'CM']);

/**
 * The kinds, in the order the sort takes them among entries ready at the same
 * time, with the words that explain each.
 */
const KINDS = [
  { id: 'main', name: 'main entry', plural: 'main entries' },
  { id: 'side', name: 'side story', plural: 'side stories' },
  { id: 'recap', name: 'recap', plural: 'recaps' },
  { id: 'promo', name: 'promo', plural: 'promos' },
];
const kindRank = (kind) => KINDS.findIndex((k) => k.id === kind);

/** Relations from the opened series that say what kind of entry this is. */
const KIND_BY_RELATION = {
  SIDE_STORY: { kind: 'side', as: 'side story' },
  SPIN_OFF: { kind: 'side', as: 'spin-off' },
  SUMMARY: { kind: 'recap', as: 'summary' },
};

/**
 * The kind of an entry, and `via`, the relation to the opened series when that
 * is what decided it.
 */
function classification(entry, relationToSeed) {
  const format = entry.format || '';
  const title = entry.title || '';

  if (PROMO_FORMATS.has(format)) return { kind: 'promo' };
  if (RECAP_PATTERN.test(title)) return { kind: 'recap' };

  // A SPECIAL with a single episode is usually an OVA bundled with a disc
  // release: watchable, rarely required. Treated as a side entry rather than
  // excluded, because some of them are genuinely good.
  if (format === 'SPECIAL' && (entry.episodes || 0) <= 1) return { kind: 'side' };

  const stated = KIND_BY_RELATION[relationToSeed];
  return stated ? { kind: stated.kind, via: relationToSeed } : { kind: 'main' };
}

/**
 * What kind of thing is this entry, for the purpose of a watch order?
 *
 * @returns {'main'|'side'|'recap'|'promo'}
 */
export function classify(entry, relationToSeed) {
  return classification(entry, relationToSeed).kind;
}

/**
 * Walk the relation graph outward from a seed, collecting the franchise.
 *
 * Breadth-first with a depth cap, because relation graphs are not reliably
 * tight: a long-running franchise can reach a surprising distance through
 * ALTERNATIVE edges, and without a bound the traversal keeps going.
 *
 * `fetchEntry` is injected rather than imported so this stays testable with a
 * plain object as the data source.
 *
 * @param {number} seedId
 * @param {(id:number) => Promise<object>} fetchEntry
 * @param {{maxDepth?:number, maxEntries?:number, prefetch?:(ids:number[]) => Promise<void>}} [options]
 *   prefetch hears the ids of each level before they are fetched one by one,
 *   so that a source able to load several at once can
 */
export async function collectFranchise(seedId, fetchEntry, options = {}) {
  const { maxDepth = 4, maxEntries = 60, prefetch } = options;

  const entries = new Map(); // id -> entry
  const edges = []; // { from, to, type }
  // Entries a relation named but the fetch did not return. When these were
  // skipped silently, a failure partway through cut the franchise short at
  // that entry and the rest was presented as the whole thing.
  const failed = [];
  const seen = new Set([seedId]);
  let frontier = [{ id: seedId, depth: 0 }];

  while (frontier.length && entries.size < maxEntries) {
    const next = [];
    await prefetch?.(frontier.slice(0, maxEntries - entries.size).map(({ id }) => id));

    for (const { id, depth } of frontier) {
      // Checked here as well as in the outer loop: the outer check only runs
      // once per depth level, so a wide frontier could overshoot the cap by
      // its own width before the loop came round again.
      if (entries.size >= maxEntries) break;

      const entry = await fetchEntry(id);
      if (!entry) {
        failed.push(id);
        continue;
      }

      entries.set(id, entry);

      for (const relation of entry.relations || []) {
        // Anime only. The manga and light novels a series was adapted from
        // are not part of a watch order.
        if (relation.type !== 'ANIME') continue;
        if (!TRAVERSABLE.has(relation.relationType)) continue;

        edges.push({ from: id, to: relation.id, type: relation.relationType });

        if (!seen.has(relation.id) && depth + 1 <= maxDepth) {
          seen.add(relation.id);
          next.push({ id: relation.id, depth: depth + 1 });
        }
      }
    }
    frontier = next;
  }

  // Related entries the depth or entry cap kept out of the traversal.
  const cut = new Set(
    edges.map((e) => e.to).filter((id) => !entries.has(id) && !failed.includes(id))
  );

  // Drop edges pointing at entries the traversal never reached, so the graph
  // is internally consistent.
  return {
    entries,
    edges: edges.filter((e) => entries.has(e.from) && entries.has(e.to)),
    failed,
    cut: [...cut],
  };
}

/**
 * Whether an entry never came out: announced, or cancelled before it started.
 * AniList also marks a series cancelled partway as CANCELLED, and that one has
 * a start date.
 */
export const unreleased = (entry) =>
  entry.status === 'NOT_YET_RELEASED' ||
  (entry.status === 'CANCELLED' && !entry.startDate?.year);

/** Release year/month as a sortable number. Unknown dates sort last. */
function dateKey({ year, month } = {}) {
  return year ? year * 100 + (month || 0) : Number.MAX_SAFE_INTEGER;
}

/**
 * Release order: everything that came out, then everything that has not, each
 * by date. The id settles the rest, so the order does not depend on where the
 * traversal started.
 */
function compareRelease(a, b) {
  return (
    unreleased(a) - unreleased(b) ||
    dateKey(a.startDate || {}) - dateKey(b.startDate || {}) ||
    a.id - b.id
  );
}

/**
 * The prequel and sequel edges as [earlier, later] pairs. A PREQUEL edge from A
 * says the target comes before A; a SEQUEL edge says it comes after. Relations
 * are listed from both sides, so each pair is given once.
 */
function spineLinks(edges) {
  const links = new Map();
  for (const edge of edges) {
    if (!SPINE.has(edge.type)) continue;
    const [earlier, later] =
      edge.type === 'PREQUEL' ? [edge.to, edge.from] : [edge.from, edge.to];
    links.set(`${earlier}->${later}`, [earlier, later]);
  }
  return [...links.values()];
}

/**
 * Chronological story order, by topological sort of the prequel/sequel DAG.
 *
 * Kahn's algorithm, with ties broken by release date so the result is stable
 * and reads sensibly when two entries are genuinely parallel.
 *
 * Relation data contains errors, and errors here produce cycles - two entries
 * each marked as the other's prequel. Rather than failing or looping, any
 * entries left over once the queue empties are appended in release order and
 * reported in `cycles`, so the interface can say that the ordering is partly
 * unverified instead of quietly presenting a wrong one.
 */
export function storyOrder({ entries, edges }, options = {}) {
  const ids = [...entries.keys()];
  const successors = new Map(ids.map((id) => [id, []]));
  const indegree = new Map(ids.map((id) => [id, 0]));

  for (const [earlier, later] of spineLinks(edges)) {
    successors.get(earlier).push(later);
    indegree.set(later, indegree.get(later) + 1);
  }

  // Tie-breaking among entries that are simultaneously available.
  //
  // Release date alone is not good enough. A recap special with no
  // prequel/sequel edges has indegree zero forever, so it surfaces purely on
  // its air date - which put a 2010 recap ahead of the 2012 prequel it
  // summarises. Callers can supply a rank to say what should come first among
  // equals; `watchOrders` uses it to keep main-story entries ahead of recaps
  // and side stories.
  const { rank = () => 0 } = options;

  // An entry whose prequel was never collected is not a true root, it only
  // looks like one. Traversal stops at a depth and entry cap, so a franchise
  // larger than the cap always has entries sitting on that boundary with
  // their predecessors missing. Left untreated they sort to the very front:
  // a live trace of Monogatari put Tsukimonogatari (2014) and Kizumonogatari
  // (2017) ahead of Bakemonogatari, which is badly wrong.
  //
  // They cannot simply be dropped - they are real entries - so they are
  // ranked behind genuine roots and reported, letting the interface say which
  // positions are unverified.
  const incomplete = new Set(
    ids.filter((id) =>
      (entries.get(id).relations || []).some(
        (relation) =>
          relation.relationType === 'PREQUEL' &&
          relation.type === 'ANIME' &&
          !entries.has(relation.id)
      )
    )
  );

  // Priority among simultaneously-available entries: main story before side
  // material, then resolved entries before boundary ones, then release date.
  //
  // Kind has to come first. Checking the boundary first promoted side stories
  // and promo shorts - which have no prequels at all, so never look
  // incomplete - above main entries whose predecessors merely fell outside
  // the traversal.
  const byRank = (a, b) => {
    const kind = rank(entries.get(a)) - rank(entries.get(b));
    if (kind !== 0) return kind;
    const boundary = (incomplete.has(a) ? 1 : 0) - (incomplete.has(b) ? 1 : 0);
    if (boundary !== 0) return boundary;
    // The id settles a shared date, so the order does not depend on which
    // entry the traversal started from.
    return compareRelease(entries.get(a), entries.get(b));
  };

  const queue = ids.filter((id) => indegree.get(id) === 0).sort(byRank);
  const order = [];

  while (queue.length) {
    const id = queue.shift();
    order.push(id);

    for (const successor of successors.get(id)) {
      indegree.set(successor, indegree.get(successor) - 1);
      if (indegree.get(successor) === 0) {
        queue.push(successor);
        queue.sort(byRank);
      }
    }
  }

  // Set membership, not order.includes(): the latter is a linear scan inside
  // a filter, which is quadratic in the number of entries.
  const placed = new Set(order);
  const cycles = ids.filter((id) => !placed.has(id)).sort(byRank);
  return { order: [...order, ...cycles], cycles, incomplete: [...incomplete] };
}

/**
 * Build the three orderings for a franchise.
 *
 * @returns {{release:object[], story:object[], essential:object[], cycles:number[], incomplete:number[], failed:number[], cut:number[]}}
 */
export function watchOrders(graph, seedId) {
  const { entries } = graph;
  const relationToSeed = new Map();
  for (const edge of graph.edges) {
    if (edge.from === seedId) relationToSeed.set(edge.to, edge.type);
  }

  const decorate = (id) => {
    const entry = entries.get(id);
    return { ...entry, ...classification(entry, relationToSeed.get(id)) };
  };

  // Classification has to happen before ordering, because the ordering needs
  // it to break ties sensibly.
  const rank = (entry) => kindRank(classify(entry, relationToSeed.get(entry.id)));

  const { order, cycles, incomplete } = storyOrder(graph, { rank });
  const story = order.map(decorate);

  return {
    seed: seedId,
    release: [...entries.keys()]
      .sort((a, b) => compareRelease(entries.get(a), entries.get(b)))
      .map(decorate),
    story,
    essential: story.filter((e) => e.kind === 'main'),
    cycles,
    incomplete,
    failed: graph.failed,
    cut: graph.cut ?? [],
  };
}

const listed = (words) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/**
 * What ranked an entry that no link holds, one sentence for each test storyOrder
 * applies to it: its kind, then a missing prequel, then release.
 */
function rankingRule(entry, orders, missing) {
  const rank = kindRank(entry.kind);
  const { name, plural } = KINDS[rank];
  const sentences = [];
  if (rank > 0) {
    const ahead = listed(KINDS.slice(0, rank).map((k) => k.plural));
    sentences.push(`As a ${name} it sorts behind ${ahead} ready at the same time.`);
  }

  if (orders.incomplete.includes(entry.id)) {
    const which = missing?.title ? `, ${missing.title},` : '';
    sentences.push(
      `Its prequel${which} is not listed here, so it sorts behind other ${plural} with nothing missing, ` +
      'and its place is approximate.');
    return sentences.join(' ');
  }

  // Those with a prequel missing sort behind whatever their dates, so a claim
  // about dates has to leave them out.
  const peers = orders.story.some((e) => e.kind === entry.kind && orders.incomplete.includes(e.id))
    ? `${plural} with no prequel missing`
    : plural;
  if (unreleased(entry)) {
    const why = entry.status === 'CANCELLED' ? 'It was cancelled' : 'It is not out yet';
    sentences.push(`${why}, so it sorts behind released ${peers} ready at the same time.`);
  } else if (!entry.startDate?.year) {
    sentences.push(`It has no release date, so it sorts behind dated, released ${peers} ready at the same time.`);
  } else {
    sentences.push(`Among ${peers} ready at the same time, it goes by release date.`);
  }
  return sentences.join(' ');
}

/** How the reason opens for an entry that no link holds in place. */
function unlinkedLead(entry, orders, parent, title) {
  if (entry.via) {
    const seed = title.get(orders.seed);
    const { as } = KIND_BY_RELATION[entry.via];
    const ranked = KINDS[kindRank(entry.kind)].name;
    return {
      lead: `AniList lists it as a ${as} of ${seed}. That link puts it neither before nor after ${seed}, ` +
        `but it does rank it as a ${ranked}.`,
      other: orders.seed,
    };
  }
  if (parent !== undefined) {
    const name = title.get(parent);
    return {
      lead: `AniList lists it as a side story of ${name}. That link puts it neither before nor after ${name}.`,
      other: parent,
    };
  }
  return { lead: 'No prequel or sequel link to another entry listed here places it.' };
}

/**
 * Why each entry sits where it does in story order, read from the same links
 * the sort used. A link is named only if the sort obeyed it.
 *
 * @returns {Map<number, {text:string, other?:number}>} `other` is the entry the
 *   sentence names, when it is one of those listed.
 */
export function positionReasons(graph, orders) {
  const place = new Map(orders.story.map((entry, i) => [entry.id, i]));
  const title = new Map(orders.story.map((entry) => [entry.id, entry.title]));
  const earlier = new Map();
  const later = new Map();
  for (const [a, b] of spineLinks(graph.edges)) {
    earlier.set(b, [...(earlier.get(b) || []), a]);
    later.set(a, [...(later.get(a) || []), b]);
  }
  const sideStoryOf = new Map(
    graph.edges.filter((e) => e.type === 'SIDE_STORY').map((e) => [e.to, e.from])
  );
  const inPlace = (a, b) => place.get(a) - place.get(b);

  return new Map(orders.story.map((entry) => {
    const { id } = entry;
    const missing = (entry.relations || []).find(
      (r) => r.relationType === 'PREQUEL' && r.type === 'ANIME' && !place.has(r.id)
    );
    const unlisted = missing
      ? ` AniList also lists a prequel${missing.title ? `, ${missing.title},` : ''} that is not listed here.`
      : '';

    if (orders.cycles.includes(id)) {
      return [id, {
        text: `Links on AniList contradict each other here or just before, so its place is a guess.${unlisted}`,
      }];
    }
    // The last of its prequels is the one it had to wait for.
    const after = (earlier.get(id) || []).sort(inPlace).at(-1);
    if (after !== undefined) {
      return [id, { text: `Sequel to ${title.get(after)} on AniList, so it comes after it.${unlisted}`, other: after }];
    }
    const before = (later.get(id) || []).sort(inPlace)[0];
    if (before !== undefined) {
      return [id, { text: `Prequel to ${title.get(before)} on AniList, so it comes before it.${unlisted}`, other: before }];
    }

    const { lead, other } = unlinkedLead(entry, orders, sideStoryOf.get(id), title);
    return [id, { text: `${lead} ${rankingRule(entry, orders, missing)}`, other }];
  }));
}

/**
 * AniList, through our own backend.
 *
 * AniList rate-limits per client IP. Called from the browser, people on one
 * network would exhaust the budget for each other and the refusal would
 * arrive as an opaque CORS error, since a 429 carries no CORS headers.
 * Through the backend there is one client and one budget, responses are
 * cached for an hour across every visitor, and a rate limit comes back as a
 * 429 the UI can explain. The query documents live on the server, so this
 * sends an operation name rather than arbitrary GraphQL.
 */
import { api, looksAsleep, visitorError, wakeBackend } from './client';

async function query(operation, variables, options = {}) {
  const { retried = false, onWaking, stillWanted = () => true } = options;
  try {
    const { data } = await api.post(
      '/anilist/graphql',
      { operation, variables },
      // Generous once, because the first call after the instance sleeps is
      // competing with a cold start.
      retried ? { timeout: 45000 } : undefined
    );
    return data.data;
  } catch (error) {
    if (error.response?.status === 429) {
      throw Object.assign(
        visitorError('AniList is rate-limiting us. Try again in a moment.'),
        { rateLimited: true }
      );
    }

    // A sleeping instance is not a broken feature. Start it, wait, try once
    // more, and only then report a failure.
    if (!retried && looksAsleep(error)) {
      onWaking?.();
      const awake = await wakeBackend();
      // A search typed over while the server started is not worth a request.
      if (awake && !stillWanted()) throw visitorError('Superseded.');
      if (awake) return query(operation, variables, { ...options, retried: true });
      throw visitorError(
        'The server was asleep and did not wake in time. It is on a free ' +
          'instance; give it a moment and try again.'
      );
    }

    // Not the server's error text: that is for the server's log.
    throw visitorError('Could not reach AniList. Try again in a moment.');
  }
}

/** Shape AniList returns into the flat form the rest of the app expects. */
function toEntry(media) {
  if (!media) return null;
  return {
    id: media.id,
    title: media.title?.english || media.title?.romaji || 'Untitled',
    romaji: media.title?.romaji,
    format: media.format,
    // Absent from a server that does not request it yet.
    status: media.status,
    episodes: media.episodes,
    startDate: media.startDate,
    averageScore: media.averageScore,
    description: media.description,
    cover: media.coverImage?.large || null,
    banner: media.bannerImage || null,
    siteUrl: media.siteUrl,
    genres: media.genres || [],
    tags: media.tags || [],
    relations: (media.relations?.edges || []).map((edge) => ({
      id: edge.node.id,
      relationType: edge.relationType,
      type: edge.node.type,
      // Names a related entry that was not traced. Absent from older servers.
      title: edge.node.title?.english || edge.node.title?.romaji,
    })),
  };
}

// The documents live in the backend, at movie-review-backend/lib/anilistQueries.js.
// They request the ranked tag profile with its spoiler flags, which is what
// the "if you liked this" scoring reads, and the typed relation edges the
// resolver walks.

/** Popular anime, for the catalogue grid. */
export async function popularAnime(page = 1, perPage = 20) {
  const data = await query('popular', { page, perPage });

  return {
    page: data.Page.pageInfo.currentPage,
    totalPages: Math.min(data.Page.pageInfo.lastPage, 50),
    results: data.Page.media.map(toEntry),
  };
}

/** Search anime by title. */
export async function searchAnime(search, perPage = 12) {
  const data = await query('search', { search, perPage });
  return data.Page.media.map(toEntry);
}

const suggestions = new Map(); // search -> { promise, callers, waking }

/** The text the server searches for: spelling that differs only in case or spacing is one. */
export const searchText = (text) => text.trim().replace(/\s+/g, ' ').toLowerCase();

const toChoice = (media) => ({
  id: media.id,
  title: media.title?.english || media.title?.romaji || 'Untitled',
  format: media.format,
  status: media.status,
  startDate: media.startDate,
  cover: media.coverImage?.medium || null,
});

/**
 * Titles to choose from while one is being typed, remembered for the life of
 * the page so that deleting back to an earlier spelling asks nothing.
 *
 * Callers asking for a spelling already on its way share the request. It is
 * wanted while any of them still wants it, and each hears of a wake-up.
 *
 * @param {string} text at least two characters once trimmed
 * @param {{onWaking?: () => void, stillWanted?: () => boolean}} [caller]
 */
export function suggestAnime(text, { onWaking, stillWanted = () => true } = {}) {
  const search = searchText(text);
  const caller = { onWaking, stillWanted };
  const known = suggestions.get(search);
  if (known) {
    known.callers.push(caller);
    if (known.waking) onWaking?.();
    return known.promise;
  }

  const asked = { callers: [caller], waking: false };
  suggestions.set(search, asked);
  asked.promise = query('suggest', { search }, {
    onWaking: () => {
      asked.waking = true;
      asked.callers.forEach((each) => each.stillWanted() && each.onWaking?.());
    },
    stillWanted: () => asked.callers.some((each) => each.stillWanted()),
  })
    .then((data) => {
      asked.waking = false;
      return data.Page.media.map(toChoice);
    })
    .catch((error) => {
      suggestions.delete(search);
      throw error;
    });

  return asked.promise;
}

/**
 * One entry by id, with its relations.
 *
 * Memoised for the life of the page because the watch-order traversal
 * revisits entries constantly: every sequel names its prequel, so a franchise
 * of twenty entries would otherwise be fetched roughly twice over, and
 * AniList limits how many requests one address may make per minute.
 */
const cache = new Map();

export async function fetchEntry(id) {
  if (cache.has(id)) return cache.get(id);

  const promise = query('entry', { id })
    .then((data) => toEntry(data.Media))
    .catch((error) => {
      // A missing entry must not abort the whole traversal, so this resolves
      // to null rather than rejecting. But the null is not cached: a failure
      // is usually the server being asleep, and caching it meant the same
      // entries stayed empty after it woke, until the page was reloaded.
      cache.delete(id);
      // Except a rate limit, which does abort it. Every later fetch in the
      // window is refused too, and as nulls the refusals were reported as
      // entries AniList could not supply, with a retry that kept failing.
      if (error.rateLimited) throw error;
      return null;
    });

  cache.set(id, promise);
  return promise;
}

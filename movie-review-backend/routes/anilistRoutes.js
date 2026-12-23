const express = require("express");
const axios = require("axios");
const rateLimit = require("express-rate-limit");

const router = express.Router();

const ENDPOINT = "https://graphql.anilist.co";

/**
 * AniList, proxied.
 *
 * AniList rate-limits per client IP. Called from the browser the client is
 * the visitor, so a few people on one network exhaust the budget for each
 * other, and the failure arrives as an opaque CORS error because the 429
 * carries no CORS headers. Called from here the client is one server, the
 * limit is one budget, and the cache below means most requests never reach
 * AniList at all. The resolver's data path then shares the cache, the error
 * shape and the health reporting of every other upstream.
 */

// Only these operations are forwarded. An open GraphQL proxy would let
// anyone post arbitrary queries to AniList with this server's address on
// them, which is their rate limit to spend and our IP to get blocked.
const OPERATIONS = require("../lib/anilistQueries");
const { UPSTREAM_UNAVAILABLE } = require("../lib/upstream");
const { createCache } = require("../lib/cache");

/** Says how long until the caller may ask again, which a page can wait for. */
const refusal = (error) => (req) => ({
  error,
  retryAfterSeconds: Math.max(1, Math.ceil((req.rateLimit.resetTime.getTime() - Date.now()) / 1000)),
});

// The operation allowlist stops arbitrary queries and the cache absorbs
// repeats, but neither bounds how often one caller causes an upstream
// request. `variables` is part of the cache key, so asking for one id after
// another evicts the working set, and every request after that is forwarded to
// AniList from this server's address, which is the one that gets blocked. The
// global limiter in server.js is a ceiling for the whole service; this one is
// for this route.
const anilistLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: refusal("Too many requests. Please try again shortly."),
});

// Title searches are counted apart. A search box sends one request per pause
// in typing, and on a shared budget that left nothing for tracing the franchise
// the visitor went on to choose.
const searchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: refusal("Too many searches. Please try again shortly."),
});

// Most results, and fewest letters, for each operation that takes a title. One
// letter is a whole title now and then, but as a suggestion it matches anything.
const SEARCH_SIZE = { search: 12, suggest: 8 };
const MIN_SEARCH_LENGTH = { search: 1, suggest: 2 };
const MAX_SEARCH_LENGTH = 100;

/**
 * The variables forwarded for a title search, or null when the text is not
 * worth a request. AniList ignores case, so spellings differing only in case
 * or spacing are one cache entry and one upstream call.
 */
function searchVariables(operation, variables) {
  const { search, perPage } = variables || {};
  if (typeof search !== "string") return null;
  const text = search.trim().replace(/\s+/g, " ").toLowerCase();
  if (text.length < MIN_SEARCH_LENGTH[operation] || text.length > MAX_SEARCH_LENGTH) return null;
  const most = SEARCH_SIZE[operation];
  const asked = Number.isInteger(perPage) && perPage > 0 ? perPage : most;
  return { search: text, perPage: Math.min(asked, most) };
}

const isSearch = (operation) => Object.hasOwn(SEARCH_SIZE, operation);

const limit = (req, res, next) =>
  (isSearch(req.body?.operation) ? searchLimiter : anilistLimiter)(req, res, next);

const MAX_PAGE = 50;
const isId = (value) => Number.isInteger(value) && value > 0;
const isCount = (value) => isId(value) && value <= MAX_PAGE;

/**
 * The variables each other operation reads, or null when they are unusable.
 * Only these are kept: what is forwarded is also the cache key, so one stray
 * field would make every request a new entry and a new upstream call.
 */
const VARIABLES = {
  entry: ({ id }) => (isId(id) ? { id } : null),
  entries: ({ ids }) =>
    Array.isArray(ids) && isCount(ids.length) && ids.every(isId)
      ? { ids: [...new Set(ids)].sort((a, b) => a - b) }
      : null,
  popular: ({ page = 1, perPage = 20 }) => (isCount(page) && isCount(perPage) ? { page, perPage } : null),
};

const keyFor = (operation, variables) => `anilist:${operation}:${JSON.stringify(variables)}`;

async function askAnilist(operation, variables) {
  const response = await axios.post(
    ENDPOINT,
    { query: OPERATIONS[operation], variables },
    {
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      timeout: 12000,
    }
  );
  if (response.data?.errors?.length) {
    throw new Error(response.data.errors[0].message || "AniList rejected the query.");
  }
  return response.data?.data;
}

/**
 * Several entries for one upstream request. AniList counts requests, not
 * entries, and allows few of them a minute. Each entry is held under the key
 * the single operation uses, so either one serves the other.
 */
async function fetchEntries(cache, { ids }) {
  const held = new Map(ids.map((id) => [id, cache.get(keyFor("entry", { id }))?.Media]));
  const missing = { ids: ids.filter((id) => !held.get(id)) };
  if (missing.ids.length) {
    const data = await cache.wrap(keyFor("entries", missing), () => askAnilist("entries", missing));
    for (const media of data.Page.media) {
      held.set(media.id, media);
      cache.set(keyFor("entry", { id: media.id }), { Media: media });
    }
  }
  return { Page: { media: [...held.values()].filter(Boolean) } };
}

module.exports = function createAnilistRouter(cache) {
  // Apart from the entries, so a run of searches cannot evict traced ones.
  const searchCache = createCache({ max: 200, ttlMs: 60 * 60 * 1000 });

  router.post("/graphql", limit, async (req, res) => {
    const { operation, variables: given } = req.body || {};

    // Own keys only: "constructor" is a property of every object.
    if (!Object.hasOwn(OPERATIONS, operation)) {
      return res.status(400).json({
        error: `Unknown operation. Expected one of: ${Object.keys(OPERATIONS).join(", ")}.`,
      });
    }

    const variables = isSearch(operation)
      ? searchVariables(operation, given)
      : VARIABLES[operation](given || {});
    if (!variables) {
      return res.status(400).json({
        error: isSearch(operation)
          ? `A search needs ${MIN_SEARCH_LENGTH[operation]} to ${MAX_SEARCH_LENGTH} characters.`
          : "Invalid variables.",
      });
    }

    try {
      const store = isSearch(operation) ? searchCache : cache;
      const data = operation === "entries"
        ? await fetchEntries(cache, variables)
        : await store.wrap(keyFor(operation, variables), () => askAnilist(operation, variables));

      res.json({ data });
    } catch (error) {
      // AniList's own 429 is worth passing through as a 429, so the client
      // can say "try again shortly" rather than "something went wrong".
      const upstream = error.response?.status;
      if (upstream === 429) {
        const wait = Number.parseInt(error.response.headers?.["retry-after"], 10);
        if (wait > 0) res.set("Retry-After", String(wait));
        return res.status(429).json({
          error: "AniList is rate-limiting. Try again shortly.",
          ...(wait > 0 ? { retryAfterSeconds: wait } : {}),
        });
      }
      // The detail goes to the log, not the response: it can name hosts and
      // resolver errors that mean nothing to a visitor.
      console.error(`AniList ${operation} request failed:`, error.message);
      // Tagged so the frontend does not take it for a sleeping server.
      res.status(502).json({ error: "Could not reach AniList.", code: UPSTREAM_UNAVAILABLE });
    }
  });

  return router;
};

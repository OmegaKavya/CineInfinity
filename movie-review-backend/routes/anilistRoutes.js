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

// The operation allowlist stops arbitrary queries and the cache absorbs
// repeats, but neither bounds how often one caller causes an upstream
// request. `variables` is part of the cache key, so distinct variables evict
// the working set and every request after that is forwarded to AniList from
// this server's address, which is the one that gets blocked. The global
// limiter in server.js is a ceiling for the whole service; this one is for
// this route.
const anilistLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again shortly." },
});

// Title searches are counted apart. A search box sends one request per pause
// in typing, and on a shared budget that left nothing for tracing the franchise
// the visitor went on to choose.
const searchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many searches. Please try again shortly." },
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

const MAX_VARIABLE_KEYS = 12;
const MAX_VARIABLES_BYTES = 2048;

function variablesAreAcceptable(variables) {
  if (variables === undefined || variables === null) return true;
  if (typeof variables !== "object" || Array.isArray(variables)) return false;
  if (Object.keys(variables).length > MAX_VARIABLE_KEYS) return false;
  let serialised;
  try {
    serialised = JSON.stringify(variables);
  } catch {
    return false; // circular, so not serialisable into a cache key either
  }
  return serialised.length <= MAX_VARIABLES_BYTES;
}

module.exports = function createAnilistRouter(cache) {
  // Apart from the entries, so a run of searches cannot evict traced ones.
  const searchCache = createCache({ max: 200, ttlMs: 60 * 60 * 1000 });

  router.post("/graphql", limit, async (req, res) => {
    const { operation } = req.body || {};
    let { variables } = req.body || {};

    // Own keys only: "constructor" is a property of every object.
    const document = Object.hasOwn(OPERATIONS, operation) ? OPERATIONS[operation] : undefined;
    if (!document) {
      return res.status(400).json({
        error: `Unknown operation. Expected one of: ${Object.keys(OPERATIONS).join(", ")}.`,
      });
    }

    if (!variablesAreAcceptable(variables)) {
      return res.status(400).json({ error: "Invalid variables." });
    }

    if (isSearch(operation)) {
      variables = searchVariables(operation, variables);
      if (!variables) {
        return res.status(400).json({
          error: `A search needs ${MIN_SEARCH_LENGTH[operation]} to ${MAX_SEARCH_LENGTH} characters.`,
        });
      }
    }

    // Variables are part of the cache identity, so "popular page 2" and
    // "popular page 3" are different entries rather than one overwriting
    // the other.
    const key = `anilist:${operation}:${JSON.stringify(variables || {})}`;

    try {
      const store = isSearch(operation) ? searchCache : cache;
      const data = await store.wrap(key, async () => {
        const response = await axios.post(
          ENDPOINT,
          { query: document, variables: variables || {} },
          {
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            timeout: 12000,
          }
        );
        if (response.data?.errors?.length) {
          throw new Error(response.data.errors[0].message || "AniList rejected the query.");
        }
        return response.data?.data;
      });

      res.json({ data });
    } catch (error) {
      // AniList's own 429 is worth passing through as a 429, so the client
      // can say "try again shortly" rather than "something went wrong".
      const upstream = error.response?.status;
      if (upstream === 429) {
        return res.status(429).json({ error: "AniList is rate-limiting. Try again shortly." });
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

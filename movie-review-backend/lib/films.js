const axios = require("axios");
const { MemoryStore, ipKeyGenerator } = require("express-rate-limit");
const { createCache } = require("./cache");

/**
 * OMDb lookups, shared by the film routes and the review routes.
 *
 * Upstream responses are cached because the free OMDb tier allows 1,000
 * requests a day. Film details are effectively immutable, so they are held far
 * longer than a search.
 */
const TTL = {
  details: 24 * 60 * 60 * 1000,
  search: 60 * 60 * 1000,
  discover: 30 * 60 * 1000,
};

const cache = createCache({ max: 1000, ttlMs: TTL.search });

const omdb = axios.create({ baseURL: "https://www.omdbapi.com/", timeout: 8000, maxRedirects: 0 });

// The daily allowance is one number for the whole site, so one caller may
// spend only part of it. Counted here, inside the cache, because an answer
// already held costs nothing and should not count.
const CALLER_DAILY_LOOKUPS = 400;
const DAY_MS = 24 * 60 * 60 * 1000;
const spent = new MemoryStore();
spent.init({ windowMs: DAY_MS });

async function spendLookup(ip) {
  // IPv6 callers are counted by network, since one caller holds many addresses.
  const { totalHits, resetTime } = await spent.increment(ipKeyGenerator(ip));
  if (totalHits <= CALLER_DAILY_LOOKUPS) return;
  throw Object.assign(new Error("a caller has used its share of the daily OMDb allowance"), {
    overBudget: true,
    retryAfterSeconds: Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000)),
  });
}

// OMDb answers "no such film" as HTTP 200 with Response "False", and its
// failures ("Request limit reached!", "Invalid API key!") use the same body.
// Only these errors are a real absence; checked against OMDb, "Error getting
// data." is its answer for a well-formed IMDb id it does not know. Any other
// is thrown here, inside cache.wrap, which never caches a failure, so a spent
// quota is not served as "not found" for the next day.
const OMDB_ABSENT = new Set([
  "Movie not found!",
  "Incorrect IMDb ID.",
  "Error getting data.",
  "Too many results.",
]);

/** One OMDb request, charged to the caller at `ip`. */
async function askOmdb(params, ip) {
  await spendLookup(ip);
  const response = await omdb.get("/", { params: { ...params, apikey: process.env.OMDB_API_KEY } });
  if (response.data.Response === "False" && !OMDB_ABSENT.has(response.data.Error)) {
    throw new Error(`OMDb answered "${response.data.Error}"`);
  }
  return response;
}

const detailsKey = (imdbID) => `omdb:details:${imdbID}`;

/** OMDb's record of a film, or null when it has none. Throws when it cannot say. */
async function filmById(imdbID, ip) {
  const { data } = await cache.wrap(detailsKey(imdbID), () => askOmdb({ i: imdbID }, ip), TTL.details);
  return data.Response === "False" ? null : data;
}

/** The part of an OMDb record that a review carries. OMDb writes "N/A" for an absent field. */
function filmCopy(data) {
  const text = (value, max) =>
    typeof value === "string" && value !== "N/A" ? value.trim().slice(0, max) : undefined;
  return { title: text(data.Title, 300), year: text(data.Year, 20), poster: text(data.Poster, 1000) };
}

/**
 * Rows with their film's details taken from the cache where it holds them, over
 * the copy stored on the row. A copy can be missing, when OMDb was down as the
 * review was written, or be whatever a caller once sent. Never asks OMDb, so a
 * list of rows costs no lookups.
 */
function withHeldFilm(rows) {
  return rows.map((row) => {
    const held = cache.get(detailsKey(row.movieId))?.data;
    return held && held.Response !== "False" ? { ...row, ...filmCopy(held) } : row;
  });
}

module.exports = { TTL, cache, askOmdb, filmById, filmCopy, withHeldFilm, spendLookup, CALLER_DAILY_LOOKUPS };

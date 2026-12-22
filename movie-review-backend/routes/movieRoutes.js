const express = require("express");
const axios = require("axios");
const { validateMovieQuery, validateImdbId } = require("../middleware/validate");
const { createCache } = require("../lib/cache");
const { UPSTREAM_UNAVAILABLE } = require("../lib/upstream");

const router = express.Router();

// Fetch movie details from OMDB API
const omdb = axios.create({ baseURL: "https://www.omdbapi.com/", timeout: 8000, maxRedirects: 0 });
const tmdb = axios.create({ baseURL: "https://api.themoviedb.org/3", timeout: 8000, maxRedirects: 0 });

// Upstream responses are cached because the free OMDb tier allows 1,000
// requests a day and every home page load costs two TMDb calls on its own.
// Film details are effectively immutable, so they are held far longer than a
// popularity list, which moves over hours.
const TTL = {
  details: 24 * 60 * 60 * 1000,
  search: 60 * 60 * 1000,
  discover: 30 * 60 * 1000,
};

const cache = createCache({ max: 1000, ttlMs: TTL.search });

/** Exposed so /health can report whether the cache is doing its job. */
router.cacheStats = () => cache.stats();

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

async function askOmdb(params) {
  const response = await omdb.get("/", { params: { ...params, apikey: process.env.OMDB_API_KEY } });
  if (response.data.Response === "False" && !OMDB_ABSENT.has(response.data.Error)) {
    throw new Error(`OMDb answered "${response.data.Error}"`);
  }
  return response;
}

// The cause goes to the log, not the response, and the tag stops the frontend
// taking a failed film database for a sleeping server (lib/upstream.js).
const UPSTREAM_FAILURE = { error: "Could not reach the film database.", code: UPSTREAM_UNAVAILABLE };

function upstreamFailed(res, what, error) {
  console.error(`${what} failed:`, error.message);
  return res.status(502).json(UPSTREAM_FAILURE);
}

router.get("/omdb/details", validateImdbId, async (req, res) => {
  try {
    const response = await cache.wrap(
      `omdb:details:${req.query.imdbID}`,
      () => askOmdb({ i: req.query.imdbID }),
      TTL.details
    );
    if (response.data.Response === "False") return res.status(404).json({ error: "Movie not found" });
    return res.json(response.data);
  } catch (error) {
    return upstreamFailed(res, "OMDb details request", error);
  }
});

// Express matches routes in declaration order, so every literal path has to
// be declared before the ":title" patterns below. Previously "/omdb/search"
// sat after "/omdb/:title" and was unreachable: a search request matched the
// detail route with title="search", and OMDb was asked for a film called
// "search".
router.get("/omdb/search", validateMovieQuery, async (req, res) => {
  try {
    const { query } = req.query;
    const response = await cache.wrap(
      `omdb:search:${query.toLowerCase()}`,
      () => askOmdb({ s: query }),
      TTL.search
    );
    
    if (response.data.Response === "False") {
      return res.status(404).json({ error: "No movies found" });
    }
    
    res.json(response.data);
  } catch (error) {
    upstreamFailed(res, "OMDb search request", error);
  }
});

// A TMDb catalogue card knows TMDb's own id, and reviews are keyed by IMDb id.
// Matching by title and year can still land on the wrong film when two share
// both, so this follows TMDb's own link to the IMDb id and asks OMDb for
// exactly that film.
//
// Both absences are a 404, told apart by `code`. NO_IMDB_ID means TMDb links
// the film to no IMDb id, and only then may the caller guess by title and year.
// NOT_IN_OMDB means the exact film is known and OMDb lacks it, so a title
// lookup could only return a different one.
router.get("/resolve/tmdb/:tmdbId", async (req, res) => {
  const { tmdbId } = req.params;
  if (!/^\d{1,9}$/.test(tmdbId)) {
    return res.status(400).json({ error: "tmdbId must be a number" });
  }
  try {
    const ids = await cache.wrap(
      `tmdb:external:${tmdbId}`,
      async () => {
        try {
          const response = await tmdb.get(`/movie/${tmdbId}/external_ids`, {
            params: { api_key: process.env.TMDB_API_KEY },
          });
          return response.data;
        } catch (error) {
          // An id TMDb does not know is an absence, not an outage.
          if (error.response?.status === 404) return {};
          throw error;
        }
      },
      TTL.details
    );
    if (!/^tt\d{7,10}$/.test(ids?.imdb_id || "")) {
      return res.status(404).json({ error: "No IMDb id for that film", code: "NO_IMDB_ID" });
    }

    const response = await cache.wrap(
      `omdb:details:${ids.imdb_id}`,
      () => askOmdb({ i: ids.imdb_id }),
      TTL.details
    );
    if (response.data.Response === "False") {
      return res.status(404).json({ error: "Movie not found", code: "NOT_IN_OMDB" });
    }
    return res.json(response.data);
  } catch (error) {
    return upstreamFailed(res, "TMDb id resolution", error);
  }
});

router.get("/tmdb/search", validateMovieQuery, async (req, res) => {
  try {
    const { query } = req.query;
    const response = await cache.wrap(
      `tmdb:search:${query.toLowerCase()}`,
      () => tmdb.get("/search/movie", { params: { query, api_key: process.env.TMDB_API_KEY } }),
      TTL.search
    );

    if (!response.data.results || response.data.results.length === 0) {
      return res.status(404).json({ error: "No movies found" });
    }

    res.json(response.data);
  } catch (error) {
    upstreamFailed(res, "TMDb search request", error);
  }
});

// An optional ?year= disambiguates titles that belong to more than one film.
// Without it OMDb returns its own preferred match, which is how clicking the
// 2019 Lion King poster opened the 1994 film: different films, different IMDb
// ids, and reviews are keyed by that id, so the review landed on the wrong
// one. Verified against OMDb: "The Lion King" alone returns tt0110357 (1994),
// with y=2019 it returns tt6105098.
router.get("/omdb/:title", validateMovieQuery, async (req, res) => {
  try {
    const { title } = req.params;
    const year = /^\d{4}$/.test(String(req.query.year || "")) ? req.query.year : undefined;

    const lookup = (params) =>
      cache.wrap(
        `omdb:title:${title.toLowerCase()}:${params.y || ""}`,
        () => askOmdb({ t: title, ...params }),
        TTL.details
      );

    let response = await lookup(year ? { y: year } : {});

    // A year that OMDb disagrees with should not turn a findable film into a
    // 404, so fall back to the title alone and let the client see which year
    // actually came back.
    if (year && response.data.Response === "False") {
      response = await lookup({});
    }

    if (response.data.Response === "False") {
      return res.status(404).json({ error: "Movie not found" });
    }

    res.json(response.data);
  } catch (error) {
    upstreamFailed(res, "OMDb title request", error);
  }
});

// Fetch movie details from TMDB API
router.get("/tmdb/:title", validateMovieQuery, async (req, res) => {
  try {
    const { title } = req.params;
    const response = await cache.wrap(
      `tmdb:title:${title.toLowerCase()}`,
      () => tmdb.get("/search/movie", { params: { query: title, api_key: process.env.TMDB_API_KEY } }),
      TTL.search
    );

    if (!response.data.results || response.data.results.length === 0) {
      return res.status(404).json({ error: "Movie not found" });
    }

    res.json(response.data.results[0]); // Return the first matching result
  } catch (error) {
    upstreamFailed(res, "TMDb title request", error);
  }
});

// Fetch movie suggestions from OMDB API

// Fetch movie suggestions from TMDB API

// Unified endpoint to fetch movie suggestions from both OMDb and TMDb
router.get("/search", validateMovieQuery, async (req, res) => {
  try {
    const { query } = req.query;

    // Both cached, under the same keys the single-source routes use, so this
    // route and /omdb/search share one OMDb budget instead of each spending it.
    const key = query.toLowerCase();
    const [omdbResult, tmdbResult] = await Promise.allSettled([
      cache.wrap(`omdb:search:${key}`, () => askOmdb({ s: query }), TTL.search),
      cache.wrap(
        `tmdb:search:${key}`,
        () => tmdb.get("/search/movie", { params: { query, api_key: process.env.TMDB_API_KEY } }),
        TTL.search
      ),
    ]);

    // Either source alone is a useful answer, so one that fails (usually
    // OMDb's daily quota) is logged and left out rather than failing the
    // search. cache.wrap never caches a failure, so the next search asks again.
    const failed = [["OMDb search", omdbResult], ["TMDb search", tmdbResult]]
      .filter(([, result]) => result.status === "rejected");
    for (const [what, result] of failed) console.error(`${what} failed:`, result.reason.message);

    const omdbSuggestions = omdbResult.value?.data.Search || [];
    // TMDb's id is its own number, not an IMDb id, so it is sent under its
    // own name. Reviews are keyed by IMDb id, and a TMDb number in that field
    // would file a review against a film that is not the one shown.
    const tmdbSuggestions = (tmdbResult.value?.data.results || []).map((movie) => ({
      tmdbID: movie.id,
      Title: movie.title,
      Year: movie.release_date ? movie.release_date.split("-")[0] : "N/A",
      source: "tmdb",
    }));

    const combinedSuggestions = [...omdbSuggestions, ...tmdbSuggestions];

    if (combinedSuggestions.length === 0) {
      // With a source down, an empty answer says nothing about the film, and
      // a 404 would tell the visitor it does not exist.
      if (failed.length) return res.status(502).json(UPSTREAM_FAILURE);
      return res.status(404).json({ error: "No movies found" });
    }

    res.json(combinedSuggestions);
  } catch (error) {
    upstreamFailed(res, "Combined search request", error);
  }
});

/**
 * Browse a catalogue, rather than search for one title.
 *
 * The frontend's three sections need lists of films to show before anyone has
 * typed anything, and every existing route here requires a query. TMDb's
 * discover endpoint does this, filtered by original language, which is what
 * actually separates a Hollywood catalogue from a Bollywood one - region
 * codes describe where a film was released, not what it is.
 *
 * Anime is not served here. It comes from AniList, the only source carrying
 * the relation edges the watch-order feature depends on, through its own
 * router (routes/anilistRoutes.js), which has a separate cache and limiter.
 */
const CATALOGUES = {
  hollywood: { with_original_language: "en", sort_by: "popularity.desc" },
  bollywood: { with_original_language: "hi", sort_by: "popularity.desc" },
};

router.get("/discover/:catalogue", async (req, res) => {
  const preset = CATALOGUES[String(req.params.catalogue).toLowerCase()];
  if (!preset) {
    return res.status(400).json({
      error: `Unknown catalogue. Choose one of: ${Object.keys(CATALOGUES).join(", ")}.`,
    });
  }

  const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), 50);

  try {
    const response = await cache.wrap(
      `tmdb:discover:${String(req.params.catalogue).toLowerCase()}:${page}`,
      () =>
        tmdb.get("/discover/movie", {
          params: {
            ...preset,
            page,
            include_adult: false,
            "vote_count.gte": 50, // keeps the list to films enough people have seen
            api_key: process.env.TMDB_API_KEY,
          },
        }),
      TTL.discover
    );

    // Return only what the cards render. The raw TMDb payload is roughly ten
    // times this size, and shipping fields nobody reads is just bandwidth.
    res.json({
      page: response.data.page,
      totalPages: Math.min(response.data.total_pages || 1, 50),
      results: (response.data.results || []).map((film) => ({
        id: film.id,
        title: film.title,
        overview: film.overview,
        year: (film.release_date || "").slice(0, 4),
        rating: film.vote_average,
        poster: film.poster_path
          ? `https://image.tmdb.org/t/p/w500${film.poster_path}`
          : null,
        backdrop: film.backdrop_path
          ? `https://image.tmdb.org/t/p/original${film.backdrop_path}`
          : null,
      })),
    });
  } catch (error) {
    // A rejected key included: that is the operator's problem, told in the
    // log, and naming the setting would only tell visitors how it is set up.
    upstreamFailed(res, "TMDb discover request", error);
  }
});

module.exports = router;

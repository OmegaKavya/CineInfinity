// What a visitor's browser receives when a service this server calls fails.
// Empty rather than deleted, for the reason given in middleware.test.js.
process.env.NODE_ENV = "production";
process.env.MONGO_URI = "";
process.env.CORS_ORIGINS = "";

const test = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

// Stubbed before the server loads: the routes take axios.post and the
// instances axios.create returns at require time.
let upstream = async () => { throw new Error("upstream not stubbed for this test"); };
axios.post = (...args) => upstream(...args);
axios.create = () => ({ get: (...args) => upstream(...args) });

const app = require("../server");

let server;
let base;
const logged = [];
const realConsoleError = console.error;

test.before(async () => {
  console.error = (...args) => logged.push(args.join(" "));
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

// Each test asserts on what it logged itself, not on a line an earlier test
// left behind.
test.beforeEach(() => {
  logged.length = 0;
});

test.after(() => {
  console.error = realConsoleError;
  return new Promise((resolve) => server.close(resolve));
});

const anilist = (id) =>
  fetch(`${base}/api/anilist/graphql`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://cineinfinity.web.app" },
    body: JSON.stringify({ operation: "entry", variables: { id } }),
  });

test("an unreachable AniList is a tagged 502 with no internals, and the cause is logged", async () => {
  upstream = async () => { throw new Error("getaddrinfo ENOTFOUND graphql.anilist.co"); };
  const res = await anilist(1);
  const body = await res.json();
  assert.strictEqual(res.status, 502);
  assert.strictEqual(body.code, "UPSTREAM_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(body), /ENOTFOUND|getaddrinfo/);
  assert.ok(logged.some((line) => line.includes("ENOTFOUND")), "cause was not logged");
});

test("an AniList GraphQL error is not passed through to the visitor", async () => {
  upstream = async () => ({ data: { errors: [{ message: "Internal server error at resolver Media" }] } });
  const res = await anilist(2);
  const body = await res.json();
  assert.strictEqual(res.status, 502);
  assert.strictEqual(body.code, "UPSTREAM_UNAVAILABLE");
  assert.doesNotMatch(body.error, /resolver/);
});

test("AniList's own 429 stays a 429 and carries CORS headers", async () => {
  upstream = async () => {
    throw Object.assign(new Error("Request failed with status code 429"), { response: { status: 429 } });
  };
  const res = await anilist(3);
  assert.strictEqual(res.status, 429);
  assert.strictEqual(res.headers.get("access-control-allow-origin"), "https://cineinfinity.web.app");
});

test("a TMDb failure on the catalogue is a tagged 502 with no internals", async () => {
  upstream = async () => { throw new Error("connect ETIMEDOUT 13.224.0.1:443"); };
  const res = await fetch(`${base}/api/movies/discover/hollywood`);
  const body = await res.json();
  assert.strictEqual(res.status, 502);
  assert.strictEqual(body.code, "UPSTREAM_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(body), /ETIMEDOUT/);
});

test("a rejected TMDb key on the catalogue is logged, not named to the visitor", async () => {
  upstream = async () => {
    throw Object.assign(new Error("Request failed with status code 401"), { response: { status: 401 } });
  };
  const res = await fetch(`${base}/api/movies/discover/bollywood`);
  const body = await res.json();
  assert.strictEqual(res.status, 502);
  assert.strictEqual(body.code, "UPSTREAM_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(body), /TMDB_API_KEY|key/i);
  assert.ok(logged.some((line) => line.includes("status code 401")), "cause was not logged");
});

// OMDb reports a spent quota as HTTP 200 with Response "False", the same body
// it uses for a film it does not have. Cached as a miss, one bad minute became
// a day of "not found" for every film looked up during it.
const film = { data: { Response: "True", Title: "Heat", imdbID: "tt0113277" } };
const quotaSpent = { data: { Response: "False", Error: "Request limit reached!" } };

// Each path asks for something different, as the routes share one cache.
for (const path of [
  "/api/movies/omdb/details?imdbID=tt0113277",
  "/api/movies/omdb/Heat",
  "/api/movies/omdb/Ronin?year=1998",
  "/api/movies/omdb/search?query=heat",
]) {
  test(`an OMDb quota error on ${path} is a tagged 502 and is not cached`, async () => {
    upstream = async (url) => (url === "/" ? quotaSpent : { data: { results: [] } });
    const res = await fetch(`${base}${path}`);
    const body = await res.json();
    assert.strictEqual(res.status, 502);
    assert.strictEqual(body.code, "UPSTREAM_UNAVAILABLE");
    assert.doesNotMatch(JSON.stringify(body), /Request limit/);
    assert.ok(logged.some((line) => line.includes("Request limit reached!")), "cause was not logged");

    upstream = async (url) =>
      url === "/" ? { data: { ...film.data, Search: [film.data] } } : { data: { results: [] } };
    assert.strictEqual((await fetch(`${base}${path}`)).status, 200);
  });
}

// The combined search has TMDb to fall back on, so a spent OMDb quota costs
// the OMDb half of the results rather than the whole search.
const tmdbFilm = { data: { results: [{ id: 949, title: "Heat", release_date: "1995-12-15" }] } };

test("an OMDb quota error on the combined search leaves the TMDb results, and is not cached", async () => {
  upstream = async (url) => (url === "/" ? quotaSpent : tmdbFilm);
  const res = await fetch(`${base}/api/movies/search?query=heat%20again`);
  const body = await res.json();
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(body.map((s) => s.source), ["tmdb"]);
  assert.ok(logged.some((line) => line.includes("Request limit reached!")), "cause was not logged");

  upstream = async (url) => (url === "/" ? { data: { ...film.data, Search: [film.data] } } : tmdbFilm);
  const again = await (await fetch(`${base}/api/movies/search?query=heat%20again`)).json();
  assert.deepStrictEqual(again.map((s) => s.Title), ["Heat", "Heat"]);
});

test("a TMDb failure on the combined search leaves the OMDb results", async () => {
  upstream = async (url) => {
    if (url === "/") return { data: { ...film.data, Search: [film.data] } };
    throw new Error("connect ETIMEDOUT 13.224.0.1:443");
  };
  const res = await fetch(`${base}/api/movies/search?query=heat%20once%20more`);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual((await res.json()).map((s) => s.imdbID), ["tt0113277"]);
  assert.ok(logged.some((line) => line.includes("ETIMEDOUT")), "cause was not logged");
});

test("an OMDb quota error with nothing from TMDb is a tagged 502, not a 404", async () => {
  upstream = async (url) => (url === "/" ? quotaSpent : { data: { results: [] } });
  const res = await fetch(`${base}/api/movies/search?query=ronin`);
  const body = await res.json();
  assert.strictEqual(res.status, 502);
  assert.strictEqual(body.code, "UPSTREAM_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(body), /Request limit/);
});

test("a film OMDb does not have is still a cached 404", async () => {
  let calls = 0;
  upstream = async () => {
    calls += 1;
    return { data: { Response: "False", Error: "Movie not found!" } };
  };
  for (let i = 0; i < 2; i += 1) {
    const res = await fetch(`${base}/api/movies/omdb/No%20Such%20Film`);
    assert.strictEqual(res.status, 404);
  }
  assert.strictEqual(calls, 1);
});

test("an IMDb id OMDb does not know is a 404, not an outage", async () => {
  upstream = async () => ({ data: { Response: "False", Error: "Error getting data." } });
  const res = await fetch(`${base}/api/movies/omdb/details?imdbID=tt9999999`);
  assert.strictEqual(res.status, 404);
});

for (const path of [
  "/api/movies/omdb/search?query=alien",
  "/api/movies/tmdb/search?query=alien",
  "/api/movies/omdb/Alien",
  "/api/movies/tmdb/Alien",
  "/api/movies/search?query=alien",
]) {
  test(`an unreachable upstream on ${path} is a tagged 502 with no internals`, async () => {
    upstream = async () => { throw new Error("connect ECONNREFUSED 104.26.0.1:443"); };
    const res = await fetch(`${base}${path}`);
    const body = await res.json();
    assert.strictEqual(res.status, 502);
    assert.strictEqual(body.code, "UPSTREAM_UNAVAILABLE");
    assert.doesNotMatch(JSON.stringify(body), /ECONNREFUSED/);
  });
}

test("one caller cannot spend the whole daily film allowance, and held answers stay free", async () => {
  upstream = async (_url, { params }) => ({ data: { Response: "True", Search: [], q: params.s } });
  const { spendLookup, CALLER_DAILY_LOOKUPS } = require("../lib/films");
  const ip = "::ffff:127.0.0.1";
  assert.strictEqual((await fetch(`${base}/api/movies/omdb/search?query=held`)).status, 200);
  for (let i = 0; i < CALLER_DAILY_LOOKUPS; i += 1) await spendLookup(ip).catch(() => {});

  const res = await fetch(`${base}/api/movies/omdb/search?query=new`);
  assert.strictEqual(res.status, 429);
  assert.ok((await res.json()).retryAfterSeconds > 0);
  assert.strictEqual((await fetch(`${base}/api/movies/omdb/search?query=held`)).status, 200);
  assert.ok(CALLER_DAILY_LOOKUPS < 1000);
  await assert.doesNotReject(spendLookup("203.0.113.9"), "another caller was refused too");
});

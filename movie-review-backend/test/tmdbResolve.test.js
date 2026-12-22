// Opening a TMDb catalogue card by TMDb id, and keeping TMDb's numbers out of
// the field reviews are keyed on. Empty env values, as in upstreamErrors.test.js.
process.env.NODE_ENV = "production";
process.env.MONGO_URI = "";
process.env.CORS_ORIGINS = "";

const test = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

// One stub stands in for both TMDb and OMDb, told apart by the path.
const calls = [];
let upstream = async () => { throw new Error("upstream not stubbed for this test"); };
axios.post = (...args) => upstream(...args);
axios.create = () => ({
  get: (url, config) => {
    calls.push({ url, params: config?.params || {} });
    return upstream(url, config);
  },
});

const app = require("../server");

let server;
let base;
const realConsoleError = console.error;

test.before(async () => {
  console.error = () => {};
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.beforeEach(() => { calls.length = 0; });

test.after(() => {
  console.error = realConsoleError;
  return new Promise((resolve) => server.close(resolve));
});

const resolve = (id) => fetch(`${base}/api/movies/resolve/tmdb/${id}`);

test("a TMDb id opens the film behind its IMDb id, not a title lookup", async () => {
  // Two films can share a title and a year; only the id tells them apart.
  upstream = async (url, config) => {
    if (url === "/movie/1001/external_ids") return { data: { imdb_id: "tt1000001" } };
    if (url === "/" && config.params.i === "tt1000001") {
      return { data: { Response: "True", Title: "Twin", Year: "2019", imdbID: "tt1000001" } };
    }
    throw new Error(`unexpected request ${url}`);
  };
  const res = await resolve(1001);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).imdbID, "tt1000001");
  const omdbAsks = calls.filter((c) => c.url === "/").map((c) => c.params);
  assert.ok(omdbAsks.every((p) => p.i === "tt1000001" && p.t === undefined));
});

test("a film TMDb has no IMDb id for is a 404 so the caller can fall back", async () => {
  upstream = async () => ({ data: { imdb_id: null } });
  const res = await resolve(1002);
  assert.strictEqual(res.status, 404);
  assert.strictEqual((await res.json()).code, "NO_IMDB_ID");
  assert.strictEqual(calls.some((c) => c.url === "/"), false, "OMDb was asked anyway");
});

test("a film OMDb lacks is told apart from one with no IMDb id", async () => {
  upstream = async (url) =>
    url === "/"
      ? { data: { Response: "False", Error: "Error getting data." } }
      : { data: { imdb_id: "tt1000005" } };
  const res = await resolve(1005);
  assert.strictEqual(res.status, 404);
  assert.strictEqual((await res.json()).code, "NOT_IN_OMDB");
});

test("an id TMDb does not know is a 404, not an outage", async () => {
  upstream = async () => {
    throw Object.assign(new Error("Request failed with status code 404"), { response: { status: 404 } });
  };
  assert.strictEqual((await resolve(1003)).status, 404);
});

test("a TMDb outage is a tagged 502", async () => {
  upstream = async () => { throw new Error("connect ETIMEDOUT 13.224.0.1:443"); };
  const res = await resolve(1004);
  assert.strictEqual(res.status, 502);
  assert.strictEqual((await res.json()).code, "UPSTREAM_UNAVAILABLE");
});

test("something that is not a number never reaches TMDb", async () => {
  upstream = async () => { throw new Error("should not be called"); };
  assert.strictEqual((await resolve("abc")).status, 400);
  assert.strictEqual((await resolve("12%2F..%2Fx")).status, 400);
  assert.strictEqual(calls.length, 0);
});

test("the combined search never puts a TMDb number in the imdbID field", async () => {
  upstream = async (url) =>
    url === "/"
      ? { data: { Response: "True", Search: [{ imdbID: "tt0113277", Title: "Heat", Year: "1995" }] } }
      : { data: { results: [{ id: 949, title: "Heat", release_date: "1995-12-15" }] } };
  const body = await (await fetch(`${base}/api/movies/search?query=heat%20twin`)).json();
  const fromTmdb = body.find((s) => s.source === "tmdb");
  assert.strictEqual(fromTmdb.tmdbID, 949);
  assert.strictEqual(fromTmdb.imdbID, undefined);
  assert.deepStrictEqual(body.filter((s) => s.imdbID).map((s) => s.imdbID), ["tt0113277"]);
});

// What the AniList proxy asks for, and how it rations title searches.
// Empty rather than deleted, for the reason given in middleware.test.js.
process.env.NODE_ENV = "production";
process.env.MONGO_URI = "";
process.env.CORS_ORIGINS = "";

const test = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const sent = [];
let refusal = null;
axios.post = async (_url, body) => {
  sent.push(body);
  if (refusal) throw refusal;
  const { ids } = body.variables;
  // AniList leaves out an id it does not know.
  const media = (ids || []).filter((id) => id !== 404).map((id) => ({ id }));
  return { data: { data: ids ? { Page: { media } } : { ok: true, Media: { id: body.variables.id } } } };
};

const app = require("../server");

let server;
let base;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.beforeEach(() => {
  sent.length = 0;
  refusal = null;
});

test.after(() => new Promise((resolve) => server.close(resolve)));

const ask = (operation, variables) =>
  fetch(`${base}/api/anilist/graphql`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operation, variables }),
  });

test("entries ask for release status and the names of related entries", async () => {
  assert.strictEqual((await ask("entry", { id: 1 })).status, 200);
  assert.match(sent[0].query, /\bstatus\b/);
  assert.match(sent[0].query, /node \{ id type title \{ romaji english \} \}/);
});

test("suggestions ask for a short list of light fields", async () => {
  assert.strictEqual((await ask("suggest", { search: "monogatari", perPage: 500 })).status, 200);
  assert.doesNotMatch(sent[0].query, /relations|tags|description/);
  assert.match(sent[0].query, /isAdult: false/);
  assert.deepStrictEqual(sent[0].variables, { search: "monogatari", perPage: 8 });
});

test("spellings that differ only in case and spacing share one upstream request", async () => {
  await ask("suggest", { search: "Steins Gate" });
  await ask("suggest", { search: "  steins   GATE ", page: 7 });
  await ask("search", { search: "Steins Gate", perPage: 500 });
  assert.strictEqual(sent.length, 2);
  assert.deepStrictEqual(sent[1].variables, { search: "steins gate", perPage: 12 });
});

test("a search too short or too long to mean anything is refused here", async () => {
  for (const search of [undefined, " a ", "x".repeat(101), 42]) {
    assert.strictEqual((await ask("suggest", { search })).status, 400);
  }
  assert.strictEqual(sent.length, 0);
});

test("a one-letter title can be searched for, but not suggested", async () => {
  assert.strictEqual((await ask("search", { search: "K" })).status, 200);
  assert.strictEqual((await ask("search", { search: "  " })).status, 400);
  assert.strictEqual((await ask("suggest", { search: "K" })).status, 400);
});

test("a name every object inherits is not an operation", async () => {
  for (const operation of ["constructor", "toString", "__proto__"]) {
    assert.strictEqual((await ask(operation, { a: 1 })).status, 400, operation);
  }
  assert.strictEqual(sent.length, 0);
});

test("several entries cost one upstream request, and none for those already held", async () => {
  await ask("entry", { id: 101 });
  const res = await ask("entries", { ids: [103, 101, 102, 103, 404] });
  const { data } = await res.json();
  assert.deepStrictEqual(data.Page.media.map((m) => m.id).sort(), [101, 102, 103]);
  assert.deepStrictEqual(sent.map((s) => s.variables), [{ id: 101 }, { ids: [102, 103, 404] }]);

  await ask("entry", { id: 102 });
  assert.strictEqual(sent.length, 2, "an entry fetched in a batch was asked for again");
});

test("only the variables an operation reads are forwarded or tell two requests apart", async () => {
  await ask("entry", { id: 201, x: 1 });
  await ask("entry", { id: 201, x: 2 });
  await ask("popular", { page: 2, perPage: 20, x: 3 });
  assert.deepStrictEqual(sent.map((s) => s.variables), [{ id: 201 }, { page: 2, perPage: 20 }]);

  const unusable = [
    ["entry", { id: null }], ["entry", undefined], ["popular", { page: 0 }], ["popular", { perPage: 500 }],
    ["entries", { ids: [] }], ["entries", { ids: [1, "2"] }], ["entries", { ids: Array.from({ length: 51 }, (_, i) => i + 1) }],
  ];
  for (const [operation, variables] of unusable) {
    assert.strictEqual((await ask(operation, variables)).status, 400, JSON.stringify([operation, variables]));
  }
  assert.strictEqual(sent.length, 2);
});

test("a refusal by AniList says how long it lasts", async () => {
  refusal = Object.assign(new Error("429"), { response: { status: 429, headers: { "retry-after": "51" } } });
  const res = await ask("entry", { id: 301 });
  assert.strictEqual(res.status, 429);
  assert.strictEqual((await res.json()).retryAfterSeconds, 51);
});

test("running out of title searches leaves watch orders working", async () => {
  let res = { status: 200 };
  for (let i = 0; i < 130 && res.status === 200; i += 1) {
    res = await ask("suggest", { search: `title ${i}` });
  }
  assert.strictEqual(res.status, 429);
  const { retryAfterSeconds } = await res.json();
  assert.ok(retryAfterSeconds > 0 && retryAfterSeconds <= 900, `wait was ${retryAfterSeconds}`);
  assert.strictEqual((await ask("entry", { id: 2 })).status, 200);
});

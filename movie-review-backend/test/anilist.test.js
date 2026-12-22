// What the AniList proxy asks for, and how it rations title searches.
// Empty rather than deleted, for the reason given in middleware.test.js.
process.env.NODE_ENV = "production";
process.env.MONGO_URI = "";
process.env.CORS_ORIGINS = "";

const test = require("node:test");
const assert = require("node:assert");
const axios = require("axios");

const sent = [];
axios.post = async (_url, body) => {
  sent.push(body);
  return { data: { data: { ok: true } } };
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

test("running out of title searches leaves watch orders working", async () => {
  let status = 200;
  for (let i = 0; i < 130 && status === 200; i += 1) {
    status = (await ask("suggest", { search: `title ${i}` })).status;
  }
  assert.strictEqual(status, 429);
  assert.strictEqual((await ask("entry", { id: 2 })).status, 200);
});

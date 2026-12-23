const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const rateLimit = require("express-rate-limit");
const { visitorAddress } = require("../lib/visitorAddress");

test("each visitor behind Cloudflare has their own allowance, and a typed header gives no other", async (t) => {
  const app = express();
  app.set("trust proxy", 1);
  app.use(visitorAddress);
  app.use(rateLimit({ windowMs: 60000, max: 1 }));
  app.get("/", (req, res) => res.send(req.ip));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const before = process.env.RENDER;
  t.after(() => {
    server.close();
    if (before === undefined) delete process.env.RENDER;
    else process.env.RENDER = before;
  });
  const status = (visitor, chain) =>
    fetch(`http://127.0.0.1:${server.address().port}/`, {
      headers: { "CF-Connecting-IP": visitor, "X-Forwarded-For": chain },
    }).then((res) => res.status);

  process.env.RENDER = "true";
  assert.strictEqual(await status("203.0.113.1", "203.0.113.1, 172.70.0.1"), 200);
  assert.strictEqual(await status("203.0.113.2", "203.0.113.2, 172.70.0.1"), 200);
  assert.strictEqual(await status("203.0.113.1", "8.8.8.8, 203.0.113.1, 172.70.0.9"), 429);

  // Not on Render: the header proves nothing, so the forwarded address counts.
  delete process.env.RENDER;
  assert.strictEqual(await status("203.0.113.5", "172.70.0.2"), 200);
  assert.strictEqual(await status("203.0.113.6", "172.70.0.2"), 429);
});

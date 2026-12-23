const { isIP } = require("net");

/**
 * Makes req.ip the visitor's own address, which every rate limit counts by.
 *
 * On Render a request passes through Cloudflare first, so the last entry of
 * X-Forwarded-For is a Cloudflare machine shared by many visitors. Cloudflare
 * puts the visitor's address in CF-Connecting-IP and refuses a request that
 * arrives with that header already set. Anywhere else a caller could type it,
 * so it is read on Render only.
 */
function visitorAddress(req, _res, next) {
  const address = process.env.RENDER === "true" && req.get("cf-connecting-ip");
  if (address && isIP(address)) req.headers["x-forwarded-for"] = address;
  next();
}

module.exports = { visitorAddress };

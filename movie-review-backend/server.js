const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
require("dotenv").config();

const authRoutes = require("./routes/authRoutes");
const movieRoutes = require("./routes/movieRoutes");
const reviewRoutes = require("./routes/reviewRoutes");
const watchlistRoutes = require("./routes/watchlistRoutes");
const createAnilistRouter = require("./routes/anilistRoutes");
const { createCache } = require("./lib/cache");
const { connectMongo } = require("./lib/connectMongo");
const { ensureOneReviewEach } = require("./lib/reviewIndex");
const { authError } = require("./config/firebase");

const app = express();

// Middleware

// One proxy is trusted for the address in X-Forwarded-For. Without this,
// `req.ip` is the proxy's address for every visitor, so the limiters below
// share one bucket across all of them: the 300-request ceiling applies to the
// whole site rather than to each caller, and the auth limit of 20 is shared
// too. That throttles legitimate users while barely inconveniencing an abuser.
//
// 1, not `true`. `true` trusts the entire X-Forwarded-For chain, so a caller
// can prepend an address of their choosing and present a fresh one per
// request, which disables the limiters for the only caller they are for.
app.set("trust proxy", 1);
// The trusted entry is still a Cloudflare machine on Render, so this puts the
// visitor's own address there.
app.use(require("./lib/visitorAddress").visitorAddress);

app.disable("x-powered-by");
app.use(helmet());

// CORS Config
//
// The list said localhost:3000, which is Create React App's port. The
// frontend moved to Vite, which serves on 5173 in development and 4173 for a
// preview build, so every local request was refused and the app looked like
// the backend was down.
//
// CORS_ORIGINS overrides this with a comma-separated list, so a new deploy
// target does not need a code change.
const DEFAULT_ORIGINS = [
  "http://localhost:5173", // vite dev
  "http://localhost:4173", // vite preview
  "https://cineinfinity.web.app",
  "https://cineinfinity.firebaseapp.com",
  // The original hosting site. A Firebase site id cannot be renamed, so the
  // app moved to a second site and this one keeps serving, which means every
  // link already shared still works. Both are allowed for the same reason.
  "https://movie-e78c5.web.app",
  "https://movie-e78c5.firebaseapp.com",
];

const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const origins = allowedOrigins.length ? allowedOrigins : DEFAULT_ORIGINS;

// Outside production, any localhost port is allowed. Vite picks a different
// port whenever one is busy, and chasing that in a hard-coded list means the
// app intermittently looks broken on a developer's machine for a reason that
// has nothing to do with the code.
const isLocalhost = (origin) =>
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);

const inProduction = process.env.NODE_ENV === "production";

app.use(cors({
  origin: function (origin, callback) {
    // No Origin header means a same-origin or non-browser caller (curl, a
    // health check); those are not what CORS is protecting against.
    if (!origin || origins.includes(origin) || (!inProduction && isLocalhost(origin))) {
      callback(null, true);
    } else {
      // Tagged with its status. The error handler used to match on the
      // message text, which had since been reworded, so every refused origin
      // fell through to a logged 500 instead of a 403.
      callback(Object.assign(
        new Error(`Origin ${origin} is not allowed. Set CORS_ORIGINS to permit it.`),
        { status: 403, corsRejected: true }
      ));
    }
  },
  credentials: true
}));

// After CORS, so a 429 still carries Access-Control-Allow-Origin. Mounted
// before it, a rate-limited browser saw an opaque network error rather than
// "too many requests".
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false }));
app.use(express.json({ limit: "100kb" }));

app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false }));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/movies", movieRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/watchlist", watchlistRoutes);

// AniList responses are large and change slowly, so they are cached longer
// than the film lookups: an hour, against a franchise traversal that revisits
// the same entries on every resolve.
const anilistCache = createCache({ max: 500, ttlMs: 60 * 60 * 1000 });
app.use("/api/anilist", createAnilistRouter(anilistCache));

// A readiness check worth polling: it reports the database connection and
// the upstream cache's hit rate, which is the number that says whether the
// daily OMDb quota is actually being protected.
app.get("/health", (_req, res) => {
  const states = ["disconnected", "connected", "connecting", "disconnecting"];
  const dbState = states[mongoose.connection.readyState] || "unknown";
  const dbReady = mongoose.connection.readyState === 1;
  const firebaseFault = authError();

  // Degraded, not down. The server is serving; one subsystem is not. The
  // body names which, so a failing deploy can be diagnosed from one curl
  // instead of from scrollback. Only its state, though: this route is public,
  // and the driver and credential errors it used to carry described our
  // configuration to anyone who asked. Both are logged where they occur.
  const healthy = dbReady && !firebaseFault;

  res.status(healthy ? 200 : 503).json({
    status: healthy ? "ok" : "degraded",
    uptimeSeconds: Math.round(process.uptime()),
    database: dbState,
    auth: firebaseFault ? "unavailable" : "ok",
    upstreamCache: movieRoutes.cacheStats ? movieRoutes.cacheStats() : null,
    anilistCache: anilistCache.stats(),
  });
});

app.get("/", (req, res) => {
  res.send("🎬 CineInfinity API is Running");
});

app.use((err, _req, res, _next) => {
  if (err instanceof SyntaxError && "body" in err) {
    return res.status(400).json({ error: "Invalid JSON request body" });
  }
  if (err.corsRejected) {
    return res.status(403).json({ error: "Origin is not allowed" });
  }
  // Express and its body parser tag what the caller got wrong with a 4xx.
  if (err.status === 413) return res.status(413).json({ error: "That request is too large" });
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: "That request could not be read" });
  }
  console.error("Unhandled request error", err);
  return res.status(500).json({ error: "Internal server error" });
});

// MongoDB Connection
//
// This used to process.exit(1) on a failed connect. On a host that gives a
// new service a few seconds to bind a port, and redeploys on every commit,
// that turns one bad or absent MONGO_URI into a crash loop: the deploy is
// marked failed, a notification goes out, and the logs show only the driver
// error with no indication of which setting is wrong.
//
// So a failure is logged instead of fatal. The server still binds, /health
// reports "degraded" and which subsystem, and the connect is retried on a
// timer (lib/connectMongo.js, since mongoose itself does not retry a first
// connect), so a database that comes up a few minutes late recovers without
// a redeploy.
if (!process.env.MONGO_URI) {
  console.error(
    "MONGO_URI is not set, so reviews are unavailable. Film browsing and " +
      "search are unaffected."
  );
} else {
  connectMongo(() => mongoose.connect(process.env.MONGO_URI))
    .then((connected) => connected && ensureOneReviewEach());
}

// Start Server
//
// Listening is unconditional and happens regardless of the database or the
// Firebase credential. A host that waits for a port and never sees one fails
// the deploy without ever reporting the real cause; binding first means the
// fault shows up in /health and the log, where it names itself.
//
// Only when run directly (`node server.js`, which is what Render runs), so a
// test can require the app and bind it to a free port of its own.
const PORT = process.env.PORT || 5001;
if (require.main === module) {
  app.listen(PORT, () => console.log(`CineInfinity API running on port ${PORT}`));
}

module.exports = app;

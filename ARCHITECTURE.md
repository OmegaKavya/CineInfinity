# Architecture: CineInfinity

**Author**: Kavya Aggarwal

This document details the engineering architecture of CineInfinity: how a franchise is resolved into a watch order, how a viewer's ratings are read back as a profile, which upstream APIs are cached and why, and where the system degrades rather than fails.

---

## 1. High-Level System Blueprint

```mermaid
flowchart LR
    U[User Browser] -->|HTTPS| FE[React + Vite SPA: cineinfinity.web.app]

    FE --> RT[Router: 6 addressable routes]
    RT --> HP[Home: catalogues + trending]
    RT --> FP[Film: details + reviews]
    RT --> AP[Anime: watch order]
    RT --> HOW[How: live resolver exhibit]
    RT --> SP[Search: across review text]
    RT --> YOU[You: signal + watchlist]

    FE --> RES[Resolver: lib/franchiseGraph.js]
    RES --> TOPO[Topological sort over prequel/sequel edges]

    FE -->|axios| API[Express API on Render]

    API --> CORS[Origin allowlist]
    API --> RL[Rate limiter: 300/15min, 20/15min on auth, 120/15min on AniList, 60/15min on AniList title searches]
    API --> CACHE[TTL cache with single-flight, 400 uncached OMDb lookups a day per caller]

    CACHE --> OMDB[OMDb: film details]
    CACHE --> TMDB[TMDb: catalogues]
    CACHE --> ANI[AniList GraphQL: relation edges]

    API --> AUTH[Firebase Admin: token verification]
    API --> DB[(MongoDB: reviews, watchlists)]

    DB --> SIG[Signal Builder: lib/signal.js]
    SIG --> YOU

    FE -.->|Firebase Auth popup| FB[Google Identity]
    FB -.->|ID token| AUTH
```

---

## 2. Layered Software Architecture

### Presentation Layer (`movie-review-frontend/src/`)
React 19 with Vite. Six routes, each a real address: a film is linkable, the back button works, and a resolved watch order can be sent to someone. Global state is two contexts (`AuthContext`, `WatchlistContext`); everything else is a hook (`useMovieSearch`, `useReviews`, `useCatalogue`, `useSignal`) or a prop. An `ErrorBoundary` wraps the shell so one failing panel cannot blank the page.

This layer was previously a single 452-line `App.js` holding routing, auth, search and review state together. Decomposing it surfaced six live defects, including a debounce that never debounced and stale search responses overwriting fresh ones.

### Domain Logic Layer (`src/lib/`)
Pure, dependency-free, and directly tested.

- `franchiseGraph.js` collects a franchise and produces three orderings.
- `similarity.js` scores tag overlap for recommendations, normalised by the smaller tag profile.
- `sortFilms.js` sorts and filters catalogue rows, treating unrated and undated titles as absent rather than zero.
- `graphLayout.js` assigns graph nodes to columns by longest-path depth for the `/how` exhibit.

### API Layer (`movie-review-backend/routes/`)
Express 5. Literal routes are declared before parameterised ones, and `test/routeOrder.test.js` asserts that invariant across both routers: `/omdb/search` once sat after `/omdb/:title` and was unreachable, so OMDb was being asked for a film called "search".

### Service Layer (`movie-review-backend/lib/`)
- `cache.js` is a TTL cache with single-flight: concurrent misses on one key share a single upstream call, and failures are never cached.
- `signal.js` computes the rating profile described in §4.
- `serviceAccount.js` loads the Firebase credential from the environment or a local file, accepting base64 because dashboards mangle newlines in PEM keys.
- `films.js` is the OMDb client, its cache and the daily share one caller may spend.
- `anilistQueries.js` holds the only GraphQL documents the server will forward.

### Persistence Layer (`models/`)
Mongoose over MongoDB. Reviews carry a denormalised copy of the film's title, year and poster, so a feed of twenty reviews costs zero upstream calls against a quota the cache exists to protect. That copy is taken from the server's own OMDb lookup, never from the request, because feeds show it to everyone. While OMDb cannot answer, the review is stored without it and the feeds fill it in from the cache once the film has been looked up.

Reviews and watchlists are unique on `(userId, movieId)`. A second review is answered with a 409 carrying the first, which the page opens for editing. `lib/reviewIndex.js` builds the review index after connecting and only logs if stored duplicates prevent it. Until those are removed, averages, trending and Your Signal count each person once, by their latest rating.

---

## 3. The Resolver

The feature the rest of the application is arranged around.

AniList publishes typed relation edges between entries. `collectFranchise` walks that graph breadth-first from a seed, bounded by depth and entry caps so a sprawling series cannot exhaust the request budget. `watchOrders` then produces three orderings:

- **release**, sorted by date, which is what every other site shows
- **story**, a topological sort over prequel and sequel edges
- **essential**, story order with recaps, shorts and promotional entries classified out

Three properties make this correct rather than approximately correct. Cycles are detected rather than looped on: entries caught in one are placed last in release order and reported, so the interface can flag their position as a guess. Entries whose prequels were never fetched are marked as boundaries so they are not mistaken for roots. Ties are broken by classification rank before date, so a side story lands beside the entry it belongs to.

**Every place can be explained.** `positionReasons` reads the same prequel and sequel pairs the sort used and names the one that held each entry: the latest of its prequels, or for a root the earliest entry it precedes. An entry with neither is reported as unlinked, with one sentence for each test the sort applied to it among the entries ready at the same time: kind, missing prequel, release. A side story, spin-off or summary link from the opened series sets no position before or after it, but does decide the entry's kind, and the reason says both. A generated-franchise test checks every claim about order against the order produced.

**Edge direction is normalised before use.** AniList states a `PREQUEL` edge from an entry *to* the thing preceding it, which is the reverse of "watch this first". Used as given, the graph renders newest-first with every arrow pointing backwards in time.

The canonical case is Monogatari: *Kizumonogatari* is a prequel released seven years after the series it precedes. Run against live AniList data from *Bakemonogatari*, the resolver places it first, ahead of *Nekomonogatari* and *Bakemonogatari*. The unit tests use a miniature of the same shape, with a prequel that aired three years after the entry it precedes.

---

## 4. Your Signal

The analytics layer, and the only feature that requires an account.

`lib/signal.js` builds a profile from everything a user has rated: the distribution across all ten points, the standard deviation, the decades they review, and how far their scores sit from everyone else's on the films both have rated.

Three decisions keep it honest rather than decorative.

1. **The crowd excludes the user.** Comparing someone against an average they are the sole contributor to returns a difference of exactly zero by construction.
2. **Small samples are declared, not interpreted.** Below three ratings the verdict says so; below three *shared* films the bias is not shown at all, because one coincidence in the same type as a real finding reads as a real finding.
3. **Unrated is not zero.** Both upstream APIs return `0` for "nobody has rated this", which is not a score anyone gave.

---

## 5. Resilience

The server binds its port unconditionally and degrades per subsystem.

Both the Firebase credential and the Mongo connection previously called `process.exit` on failure. On a host that redeploys per commit, one unset variable became a crash loop: a failed deploy and a notification on every push, taking down public routes that needed neither.

| Subsystem | Missing or unreachable | Effect |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Lazy init records the fault | Authenticated routes return 503; browsing, search and the resolver are unaffected |
| `MONGO_URI` | Logged, not fatal; the first connect is retried every 30 seconds, up to ten attempts (mongoose does not retry one itself) | Reviews unavailable; a database that comes up within those attempts recovers without a redeploy |
| `CORS_ORIGINS` | Falls back to a default allowlist | Localhost permitted outside production |

`GET /health` returns 200 when every subsystem is up and 503 otherwise, naming which subsystem is down and its state; the reason goes to the server log, not the public response, because a database error can name the cluster.

**AniList is proxied, not called from the browser.** It rate-limits per client IP; from the browser the client is the visitor, and the refusal arrives as an opaque CORS error because a 429 carries no CORS headers. Proxied, it is one budget, cached for an hour across all viewers, and only five named operations are forwarded, each with only the variables it reads, so the server is not an open GraphQL relay.

AniList allows a number of requests a minute, whatever each one asks for. `collectFranchise` therefore announces each level of the graph before walking it, and the `entries` operation loads up to fifty of them at once: Mobile Suit Gundam, at the 60-entry cap, takes five requests rather than sixty-two. A refusal carries the seconds until the next attempt, and the page waits that long and continues from what it already holds. Against a server without the operation the page falls back to single requests.

---

## 6. Quality Assurance

**414 automated tests**: 266 frontend (Vitest), 148 backend (`node:test`).

The backend suite includes the review API end to end, real HTTP against real handlers and real Mongoose on an in-memory MongoDB, with only Firebase stubbed. It requires no keys and nothing provisioned.

Where a test guards something subtle, it was verified by reintroducing the defect and confirming that test, and only that test, fails. That applies to ownership isolation on reviews, the token revocation check, the guard against a stale search response overwriting a newer one, the route ordering above, the refusal to report a bias from one shared film, and the longest-path graph layout.

CI runs both suites, the production build and a dependency audit on every push. The audit has already caught a router version inside a published advisory range on its first run after that dependency was added.

---

## 7. Deployment

| Component | Host | Notes |
|---|---|---|
| Frontend | Firebase Hosting | `cineinfinity.web.app`; hashed assets cached one year, every page address revalidated, security headers, content security policy in report-only mode |
| Backend | Render | Free tier sleeps when idle; first request after a quiet period takes roughly 90 seconds |
| Database | MongoDB Atlas | |
| Auth | Firebase Authentication | Google provider; authorised domains must include every host that serves the app |

A Firebase site ID cannot be renamed, so the original host remains and forwards every path to the canonical one, preserving links already shared.

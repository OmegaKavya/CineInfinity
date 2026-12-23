#!/usr/bin/env node
/**
 * Count the reviews that keep the one-review-each index from being built.
 *
 *   node scripts/countDuplicateReviews.js
 *
 * Reads only. It uses the bare collection rather than the Review model,
 * because connecting with a model makes mongoose create that model's indexes.
 * It also counts names that look like email addresses, which are shown in
 * public beside the review. No name, address or user id is printed.
 */
const mongoose = require("mongoose");
require("dotenv").config();

async function countDuplicates(reviews) {
  const groups = await reviews
    .aggregate([
      { $group: { _id: { movieId: "$movieId", userId: "$userId" }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $sort: { count: -1, "_id.movieId": 1 } },
    ])
    .toArray();
  return {
    total: await reviews.countDocuments(),
    groups: groups.map((g) => ({ movieId: g._id.movieId, count: g.count })),
    extra: groups.reduce((sum, g) => sum + g.count - 1, 0),
    emailNames: await reviews.countDocuments({ username: /^\S+@\S+\.\S+$/ }),
  };
}

async function main() {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set.");
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });

  const { total, groups, extra, emailNames } = await countDuplicates(
    mongoose.connection.db.collection("reviews")
  );
  console.log(`${total} reviews.`);
  for (const { movieId, count } of groups) console.log(`  ${movieId}: ${count} by one person`);
  console.log(
    extra
      ? `${extra} to remove before the index can be built. Until then each person counts once, by their latest.`
      : "No duplicates. The index can be built."
  );
  console.log(`${emailNames} shown under a name that looks like an email address.`);
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error("Count failed:", error.message);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}

module.exports = { countDuplicates };

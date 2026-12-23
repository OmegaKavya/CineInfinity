const Review = require("../models/review");

/**
 * Have the database refuse a second review of one film by one person.
 *
 * The route checks first; the index is what holds when two requests arrive
 * together. It is built here rather than declared on the schema because
 * building it fails while duplicates are stored, and that must cost the
 * guarantee only, not the server. Tried again on every start, so it takes
 * effect once the duplicates are gone.
 *
 * @returns {Promise<boolean>} whether the index is in place
 */
async function ensureOneReviewEach() {
  try {
    await Review.collection.createIndex({ userId: 1, movieId: 1 }, { unique: true });
    return true;
  } catch (error) {
    console.error(
      error.code === 11000
        ? "Some people have several reviews of one film, so the database cannot refuse new ones yet. " +
            "Run scripts/countDuplicateReviews.js to list them."
        : `Could not build the one-review index: ${error.message}`
    );
    return false;
  }
}

module.exports = { ensureOneReviewEach };

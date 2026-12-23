/**
 * The only AniList documents this server will forward.
 *
 * An open GraphQL proxy would let anyone post arbitrary queries to AniList
 * with this server's address on them: their rate limit to spend, and our IP
 * to get blocked. The client sends an operation name; the document itself
 * lives here.
 *
 * These must stay in step with the shapes the frontend reads in
 * src/api/anilist.js. The full field list is shared by popular, search,
 * entry and entries, so a field added for one is available to the others. Suggestions are
 * asked for while a title is being typed, so they carry only what a list of
 * choices shows.
 */

const MEDIA_FIELDS = `
  id
  title { romaji english }
  format
  status
  episodes
  startDate { year month }
  averageScore
  description(asHtml: false)
  coverImage { large }
  bannerImage
  siteUrl
  genres
  tags { name rank isGeneralSpoiler isMediaSpoiler }
  relations { edges { relationType node { id type title { romaji english } } } }
`;

module.exports = {
  popular: `query ($page: Int, $perPage: Int) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { currentPage lastPage }
      media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA_FIELDS} }
    }
  }`,

  search: `query ($search: String, $perPage: Int) {
    Page(perPage: $perPage) {
      media(type: ANIME, search: $search, sort: SEARCH_MATCH, isAdult: false) { ${MEDIA_FIELDS} }
    }
  }`,

  suggest: `query ($search: String, $perPage: Int) {
    Page(perPage: $perPage) {
      media(type: ANIME, search: $search, sort: SEARCH_MATCH, isAdult: false) {
        id
        title { romaji english }
        format
        status
        startDate { year month }
        coverImage { medium }
      }
    }
  }`,

  // Fifty is the most AniList puts on a page, so a request never needs a second.
  entries: `query ($ids: [Int]) {
    Page(perPage: 50) { media(id_in: $ids) { ${MEDIA_FIELDS} } }
  }`,

  entry: `query ($id: Int) { Media(id: $id) { ${MEDIA_FIELDS} } }`,
};

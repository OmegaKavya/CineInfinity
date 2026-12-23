// Where the services behind this site keep their pictures: TMDb, OMDb (which
// links to Amazon's hosts for IMDb) and AniList.
const HOSTS = [
  'image.tmdb.org',
  '.media-amazon.com',
  '.media-imdb.com',
  '.ssl-images-amazon.com',
  '.anilist.co',
];

/**
 * Whether an address stored with a film may be loaded. Any other host would
 * learn who opened the page, and could show whatever it liked on it.
 */
export function isPosterAddress(src) {
  try {
    const { protocol, hostname } = new URL(src);
    return /^https?:$/.test(protocol) &&
      HOSTS.some((host) => (host.startsWith('.') ? hostname.endsWith(host) : hostname === host));
  } catch {
    return false;
  }
}

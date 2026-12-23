/**
 * The short video about the site.
 *
 * The files are served from GitHub Pages, one copy for this site and the
 * portfolio. Firebase's free plan allows 10 GB of transfer a month and
 * switches the site off past it, so a busy day of plays must not count here.
 *
 * The folder holds wide.mp4 and wide.webp (16:9), phone.mp4 and phone.webp
 * (9:16). With `seconds` at 0 the home page shows no video and no empty space.
 * `about` tells a screen reader what the pictures show: the video has music
 * and no speech.
 */
export const siteVideo = {
  base: 'https://omegakavya.github.io/videos/cineinfinity',
  seconds: 56,
  about:
    'The Monogatari anime series, listed by release date, is pulled into story order with a reason for each place. Then the site looks up a film, saves it to a watchlist, posts a review and draws a picture of your own taste from your ratings.',
};

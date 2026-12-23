// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PosterImage from '../PosterImage';

describe('PosterImage', () => {
  it('shows the fallback for an image that fails, and tries the next address', () => {
    const poster = (src) => <PosterImage src={src} alt="Poster" fallback={<span>none</span>} />;
    const { rerender } = render(poster('https://image.tmdb.org/t/p/w342/gone.jpg'));

    fireEvent.error(screen.getByRole('img'));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('none')).toBeInTheDocument();

    rerender(poster('https://image.tmdb.org/t/p/w342/other.jpg'));
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://image.tmdb.org/t/p/w342/other.jpg');
  });

  it('loads nothing from a host this site does not use', () => {
    const shows = (src) => {
      const { container, unmount } = render(<PosterImage src={src} />);
      const shown = Boolean(container.querySelector('img'));
      unmount();
      return shown;
    };
    for (const src of [
      'https://m.media-amazon.com/images/M/a.jpg',
      'https://s4.anilist.co/file/a.jpg',
      'http://ia.media-imdb.com/images/a.jpg',
    ]) expect(shows(src), src).toBe(true);
    for (const src of [
      'https://tracker.test/a.gif',
      'https://image.tmdb.org.tracker.test/a.gif',
      'https://tracker.test/?https://image.tmdb.org/a.jpg',
      'https://notmedia-amazon.com/a.jpg',
      'data:image/svg+xml,<svg/>',
      '/a.jpg',
    ]) expect(shows(src), src).toBe(false);
  });
});

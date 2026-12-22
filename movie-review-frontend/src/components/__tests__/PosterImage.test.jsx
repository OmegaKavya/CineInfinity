// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PosterImage from '../PosterImage';

describe('PosterImage', () => {
  it('shows the fallback for an image that fails, and tries the next address', () => {
    const poster = (src) => <PosterImage src={src} alt="Poster" fallback={<span>none</span>} />;
    const { rerender } = render(poster('http://images.test/gone.jpg'));

    fireEvent.error(screen.getByRole('img'));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('none')).toBeInTheDocument();

    rerender(poster('http://images.test/other.jpg'));
    expect(screen.getByRole('img')).toHaveAttribute('src', 'http://images.test/other.jpg');
  });
});

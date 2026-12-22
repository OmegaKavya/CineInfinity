// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import SearchBar from '../SearchBar';

const base = {
  query: 'dune',
  suggestions: [],
  suggestionsError: '',
  showSuggestions: false,
  activeIndex: -1,
  onQueryChange: vi.fn(),
  onKeyDown: vi.fn(),
  openMovie: vi.fn(),
  setShowSuggestions: vi.fn(),
};

describe('SearchBar', () => {
  it('says so when suggestions could not be loaded', () => {
    render(
      <SearchBar
        search={{ ...base, showSuggestions: true, suggestionsError: 'The server is not answering.' }}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('The server is not answering.');
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows nothing extra when a query simply matched nothing', () => {
    render(<SearchBar search={{ ...base, showSuggestions: false }} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('prefers the results over an old error message', () => {
    render(
      <SearchBar
        search={{
          ...base,
          showSuggestions: true,
          suggestionsError: 'stale',
          suggestions: [{ imdbID: 'tt1', title: 'Dune', year: '2021', poster: null, type: 'movie' }],
        }}
      />
    );
    expect(screen.getByRole('option')).toHaveTextContent('Dune');
    expect(screen.queryByRole('status')).toBeNull();
  });
});

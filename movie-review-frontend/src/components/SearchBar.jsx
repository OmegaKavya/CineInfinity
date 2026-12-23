import { useEffect, useRef, useState } from 'react';
import PosterImage from './PosterImage';

/**
 * Search input with an autocomplete list.
 *
 * Presentation only: every piece of behaviour comes from useMovieSearch, so
 * the same component serves the navbar and the main search panel and the two
 * cannot drift apart. They previously had separate inputs with separate
 * handlers, and only one of them had autocomplete at all.
 *
 * The listbox carries the ARIA roles a combobox needs. The original markup
 * was a bare <ul> of <li> with click handlers, which a screen reader
 * announces as a plain list and a keyboard user cannot reach.
 */
export default function SearchBar({ search, className = '', placeholder = '🔍 Search movies…', id = 'movie-search' }) {
  const {
    query,
    suggestions,
    suggestionsError,
    showSuggestions,
    activeIndex,
    onQueryChange,
    onKeyDown,
    selectSuggestion,
    setShowSuggestions,
  } = search;

  // Each bar tracks its own focus: a result or failure that arrives after the
  // visitor has left the field must not open a box with nothing to close it.
  const [focused, setFocused] = useState(false);
  const closing = useRef(null);
  useEffect(() => () => clearTimeout(closing.current), []);

  const listId = `${id}-suggestions`;
  const open = focused && showSuggestions && suggestions.length > 0;
  const failed = focused && showSuggestions && !suggestions.length && Boolean(suggestionsError);

  return (
    <div className="search-bar-container">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        className={className}
        placeholder={placeholder}
        // The longest title the server will look up.
        maxLength={150}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => {
          clearTimeout(closing.current);
          setFocused(true);
          setShowSuggestions(suggestions.length > 0 || Boolean(suggestionsError));
        }}
        // Deliberately on a timeout: a click on a suggestion would otherwise
        // be cancelled by the blur that closes the list before it lands.
        onBlur={() => {
          closing.current = setTimeout(() => {
            setFocused(false);
            setShowSuggestions(false);
          }, 150);
        }}
      />

      {failed && (
        <div className="suggestions-dropdown suggestions-dropdown--error" role="status">
          {suggestionsError}
        </div>
      )}

      {open && (
        <ul className="suggestions-dropdown" id={listId} role="listbox">
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.imdbID}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={`suggestion-item ${index === activeIndex ? 'active' : ''}`}
              onMouseDown={() => selectSuggestion(suggestion.imdbID)}
            >
              <PosterImage
                src={suggestion.poster}
                className="suggestion-poster"
                loading="lazy"
                fallback={
                  <span className="suggestion-poster suggestion-poster--missing" aria-hidden="true" />
                }
              />
              <span className="suggestion-text">
                <span className="suggestion-title">{suggestion.title}</span>
                <span className="suggestion-meta">
                  {suggestion.year}
                  {suggestion.type ? ` · ${suggestion.type}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

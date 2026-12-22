import { useEffect, useRef, useState } from 'react';
import { searchText, suggestAnime } from '../api/anilist';
import { useDebounce } from '../hooks/useDebounce';
import { notOut } from '../lib/graphLayout';
import PosterImage from './PosterImage';

const MIN_LETTERS = 2;
const FORMATS = { TV: 'TV', TV_SHORT: 'TV short', MOVIE: 'Movie', OVA: 'OVA', ONA: 'ONA', SPECIAL: 'Special', MUSIC: 'Music' };

const IDLE = { status: 'idle', results: [] };

function message({ status, results }, text) {
  switch (status) {
    case 'loading': return 'Searching…';
    case 'waking': return 'The server is waking up. This can take a minute.';
    case 'limited': return 'Too many searches for now. Press Enter to try again in a few minutes.';
    case 'error': return 'Could not search just now. Press Enter to try again.';
    case 'done': return results.length ? '' : `No anime matches “${text.trim()}”.`;
    default: return '';
  }
}

const detail = (item) =>
  [FORMATS[item.format], item.startDate?.year, notOut(item)].filter(Boolean).join(' · ');

/**
 * Find any anime by title and open its watch order. A combobox: the text field
 * keeps focus, and the arrows move a highlight through the list under it.
 */
export default function AnimeSearch({ onSelect, delay = 400 }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState(IDLE);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // The spelling on screen. A reply for any other one is stale.
  const wanted = useRef('');
  // An input method is still assembling what was typed.
  const composing = useRef(false);
  useEffect(() => () => { wanted.current = ''; }, []);

  const run = (value) => {
    const asked = searchText(value);
    const current = () => wanted.current === asked;
    if (!current()) return;
    suggestAnime(asked, {
      onWaking: () => current() && setSearch({ status: 'waking', results: [] }),
      stillWanted: current,
    })
      .then((results) => current() && setSearch({ status: 'done', results }))
      .catch((error) => current() &&
        setSearch({ status: error.rateLimited ? 'limited' : 'error', results: [] }));
  };
  const [debounced, cancel] = useDebounce(run, delay);

  const change = (value) => {
    setText(value);
    setOpen(true);
    if (composing.current) return;
    const asked = searchText(value);
    // A trailing space or a capital changes nothing that is searched for.
    if (asked === wanted.current) return;
    wanted.current = asked;
    setActive(-1);
    cancel();
    if (asked.length < MIN_LETTERS) {
      setSearch(IDLE);
      return;
    }
    setSearch({ status: 'loading', results: [] });
    debounced(value);
  };

  const { results } = search;
  const listed = open && results.length > 0;
  const note = open ? message(search, text) : '';

  const choose = (item) => {
    setOpen(false);
    onSelect(item);
  };

  const onKeyDown = (event) => {
    // While composing, these keys belong to the input method. Safari reports
    // the key that ends a composition only through keyCode 229.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!results.length) return;
      setOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => {
        if (i < 0) return step > 0 ? 0 : results.length - 1;
        return (i + step + results.length) % results.length;
      });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (listed) {
        choose(results[Math.max(active, 0)]);
        return;
      }
      // Whatever follows has to be seen and announced, also after Escape.
      setOpen(true);
      if (search.status === 'error' || search.status === 'limited') {
        setSearch({ status: 'loading', results: [] });
        run(text);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (open && (listed || note)) {
        setOpen(false);
        setActive(-1);
      } else {
        change('');
      }
    }
  };

  useEffect(() => {
    if (active >= 0) {
      document.getElementById(`anime-option-${active}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [active]);

  return (
    <div className="anime-search">
      <label htmlFor="anime-search">Find a watch order for any anime</label>
      <input
        id="anime-search"
        type="text"
        role="combobox"
        autoComplete="off"
        maxLength={100}
        placeholder="Type a title, for example Steins;Gate"
        aria-expanded={listed}
        aria-controls="anime-options"
        aria-autocomplete="list"
        aria-activedescendant={listed && active >= 0 ? `anime-option-${active}` : undefined}
        value={text}
        onChange={(event) => change(event.target.value)}
        onKeyDown={onKeyDown}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(event) => {
          composing.current = false;
          change(event.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      />

      {note && <div className="anime-search__popup anime-search__note" aria-hidden="true">{note}</div>}

      {/* Pressing on the list must not take focus from the field, which would
          close the list before the click landed. */}
      <ul
        id="anime-options"
        role="listbox"
        aria-label="Matching anime"
        className="anime-search__popup"
        hidden={!listed}
        onMouseDown={(event) => event.preventDefault()}
      >
        {listed && results.map((item, index) => (
          <li
            key={item.id}
            id={`anime-option-${index}`}
            role="option"
            aria-selected={index === active}
            onMouseMove={() => setActive(index)}
            onClick={() => choose(item)}
          >
            <PosterImage
              src={item.cover}
              className="anime-search__cover"
              fallback={<span className="anime-search__cover" aria-hidden="true" />}
            />
            <span className="anime-search__text">
              <span className="anime-search__title">{item.title}</span>
              <span className="anime-search__meta">{detail(item)}</span>
            </span>
          </li>
        ))}
      </ul>

      <p className="visually-hidden" role="status">
        {listed
          ? `${results.length} ${results.length === 1 ? 'suggestion' : 'suggestions'}. Use the up and down arrows to choose.`
          : note}
      </p>
    </div>
  );
}

import { useEffect } from 'react';
import { Route, Routes, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom';
import Navbar from './components/Navbar';
import Signature from './components/Signature';
import AuthError from './components/AuthError';
import HomePage from './pages/HomePage';
import FilmPage from './pages/FilmPage';
import AnimePage from './pages/AnimePage';
import SearchPage from './pages/SearchPage';
import HowPage from './pages/HowPage';
import YouPage from './pages/YouPage';
import { useAuth } from './context/AuthContext';
import { retireChoices, useMovieSearch } from './hooks/useMovieSearch';
import SearchNotice from './components/SearchNotice';
import './App.css';

/**
 * CineInfinity.
 *
 * A router: the shell, and six addresses. Each destination is a real route,
 * so the back button, links from inside the app and per-page scroll position
 * all work.
 *
 * Authentication guards exactly one route. Browsing, searching, reading
 * reviews and the watch-order resolver are open to everyone, because a
 * visitor who has to sign in to see anything does not sign in.
 */
/** Keyed by id, so one film's state and late responses never reach the next. */
function FilmRoute() {
  const { imdbID } = useParams();
  return <FilmPage key={imdbID} />;
}

export default function App() {
  const { loading } = useAuth();
  // The navbar's search is its own, independent of whatever a page is doing,
  // so typing in it never disturbs the film being read.
  const navigate = useNavigate();
  // The navbar never unmounts, so a lookup still pending when the visitor
  // moves to another page has to be retired here or it would pull them back.
  const { key: visit, pathname } = useLocation();
  const arrivedBy = useNavigationType();
  const search = useMovieSearch({ onFound: (imdbID) => navigate(`/film/${imdbID}`) });
  const { clearError } = search;
  useEffect(() => {
    retireChoices();
    // A failed search was about the page it was made from.
    clearError();
    // Only a change of page: clearError is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit]);

  // Another page starts at its top. Back and Forward are left to the browser,
  // which returns to where the visitor was.
  useEffect(() => {
    if (arrivedBy !== 'POP') window.scrollTo({ top: 0, behavior: 'instant' });
    // Only a change of page, not the way it was reached.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Firebase reports null before it has restored a session. Rendering the
  // signed-out view during that window flashed the login state on every load
  // for anyone already signed in.
  if (loading) {
    return (
      <div className="app-container">
        <p className="loading-text">Loading…</p>
      </div>
    );
  }

  return (
    <div className="app-container">
      <Navbar search={search} />
      <AuthError />

      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/film/:imdbID" element={<main className="app-main app-main--page"><FilmRoute /></main>} />
        <Route path="/anime/:id" element={<AnimePage />} />
        <Route path="/search" element={<main className="app-main app-main--page"><SearchPage /></main>} />
        <Route path="/how" element={<main className="app-main app-main--page"><HowPage /></main>} />
        <Route path="/you" element={<main className="app-main app-main--page"><YouPage /></main>} />
        <Route
          path="*"
          element={
            <main className="app-main app-main--page">
              <p className="page-state">That page does not exist.</p>
            </main>
          }
        />
      </Routes>

      <SearchNotice search={search} />

      {/* The signature is in the shell rather than on the home page, so every
          address signs itself: a shared watch order is a real URL and is just
          as likely to be someone's first sight of the site. */}
      <footer className="site-foot">
        <Signature note="CineInfinity" />
      </footer>
    </div>
  );
}

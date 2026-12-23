// @vitest-environment happy-dom
//
// What surrounds every page: the session, the account menu, and where a page
// starts when it is opened.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';

vi.stubEnv('VITE_API_BASE_URL', 'http://api.invalid');
const firebase = vi.hoisted(() => ({ session: null, logout: vi.fn() }));
vi.mock('../firebase', () => ({
  auth: { onAuthStateChanged: (listener) => { firebase.session = listener; return () => {}; } },
  signInWithGoogle: vi.fn(),
  logout: firebase.logout,
}));
vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { get: vi.fn(async () => ({ data: { items: [] } })), post: vi.fn() },
}));
vi.mock('../pages/HomePage', () => ({ default: () => <p>home page</p> }));
vi.mock('../pages/HowPage', () => ({ default: () => <p>how page</p> }));

const { default: App } = await import('../App');
const { AuthProvider } = await import('../context/AuthContext');
const { ThemeProvider } = await import('../context/ThemeContext');
const { WatchlistProvider } = await import('../context/WatchlistContext');

let go;
function Probe() {
  go = useNavigate();
  return null;
}

const open = (user) => {
  render(
    <MemoryRouter>
      <AuthProvider><ThemeProvider><WatchlistProvider><App /><Probe /></WatchlistProvider></ThemeProvider></AuthProvider>
    </MemoryRouter>
  );
  if (user !== undefined) act(() => firebase.session(user));
};
const someone = { uid: 'a', displayName: 'Asha', photoURL: 'https://lh3.googleusercontent.com/a', getIdToken: async () => 't' };

beforeEach(() => { window.scrollTo = vi.fn(); });

describe('the app shell', () => {
  it('waits for the session, then shows the site to a signed-out visitor', () => {
    open();
    expect(screen.queryByText('home page')).toBeNull();
    act(() => firebase.session(null));
    expect(screen.getByText('home page')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });

  it('opens the account menu from the keyboard, logs out from it, and closes it', async () => {
    open(someone);
    const button = await screen.findByRole('button', { name: "Asha's account menu" });
    button.focus();
    await userEvent.keyboard('{enter}');
    expect(button).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(firebase.logout).toHaveBeenCalledTimes(1);
    act(() => firebase.session(null));
    act(() => firebase.session(someone));
    expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull();
  });

  it('starts another page at its top, and leaves Back to the browser', async () => {
    open(null);
    window.scrollTo.mockClear();
    act(() => go('/how'));
    await screen.findByText('how page');
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });

    window.scrollTo.mockClear();
    act(() => go(-1));
    await waitFor(() => expect(screen.getByText('home page')).toBeInTheDocument());
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});

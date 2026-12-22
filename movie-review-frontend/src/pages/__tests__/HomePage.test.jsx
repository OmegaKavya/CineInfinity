// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../api/client', () => ({ api, readableError: (err, fallback) => fallback }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: vi.fn() }) }));
vi.mock('../../hooks/useCatalogue', () => ({
  useCatalogue: (name) => ({
    items: name === 'hollywood' ? [{ id: 1001, title: 'Twin', year: '2019' }] : [],
    loading: false,
    error: '',
    retry: vi.fn(),
  }),
}));
vi.mock('../../components/Trending', () => ({ default: () => null }));

const { default: HomePage } = await import('../HomePage');

describe('HomePage', () => {
  it('shows why a catalogue card did not open, until dismissed', async () => {
    api.get.mockRejectedValue(
      Object.assign(new Error('limited'), { response: { status: 429, data: {} } })
    );
    render(<MemoryRouter><HomePage /></MemoryRouter>);

    fireEvent.click(screen.getByText('Twin'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open "Twin".');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

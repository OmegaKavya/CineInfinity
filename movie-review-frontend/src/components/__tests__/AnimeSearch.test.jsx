// @vitest-environment happy-dom
//
// The anime title search, with the proxy stubbed at the HTTP client.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.stubEnv('VITE_API_BASE_URL', 'http://api.test/api');

const post = vi.hoisted(() => vi.fn());
const wakeBackend = vi.hoisted(() => vi.fn());
vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { post },
  wakeBackend,
}));

const { default: AnimeSearch } = await import('../AnimeSearch');

const reply = (...titles) => ({ data: { data: { Page: { media: titles.map((title, i) => ({
  id: i + 1, title: { english: title }, format: 'TV', startDate: { year: 2011 },
})) } } } });
const asked = () => post.mock.calls.map(([, body]) => body.variables.search);

const open = () => {
  const onSelect = vi.fn();
  render(<AnimeSearch onSelect={onSelect} delay={20} />);
  return { onSelect, field: screen.getByRole('combobox'), user: userEvent };
};
const status = () => screen.getByRole('status');

beforeEach(() => {
  post.mockReset();
  wakeBackend.mockReset();
});

// Each test types its own titles: answers are remembered for the life of the page.
describe('AnimeSearch', () => {
  it('suggests once typing pauses, and is chosen from the keyboard', async () => {
    post.mockResolvedValue(reply('Steins;Gate', 'Steins;Gate 0'));
    const { field, user, onSelect } = open();

    await user.type(field, 's');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    await user.type(field, 'teins');
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    expect(asked()).toEqual(['steins']);
    expect(status()).toHaveTextContent('2 suggestions.');

    await user.keyboard('{ArrowDown}{ArrowDown}');
    const second = screen.getAllByRole('option')[1];
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(field).toHaveAttribute('aria-activedescendant', second.id);

    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('closes on Escape, then clears, and asks nothing twice', async () => {
    post.mockResolvedValue(reply('Monster'));
    const { field, user } = open();

    await user.type(field, 'monster');
    await screen.findByRole('option');
    await user.type(field, ' ');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('option')).toBeNull();
    expect(field).toHaveValue('monster ');
    await user.keyboard('{Escape}');
    expect(field).toHaveValue('');

    await user.type(field, 'Monster');
    expect(await screen.findByRole('option')).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('ignores a reply to a spelling that has since changed', async () => {
    const pending = {};
    post.mockImplementation((_url, { variables }) =>
      new Promise((resolve) => { pending[variables.search] = resolve; }));
    const { field, user } = open();

    await user.type(field, 'nana');
    await vi.waitFor(() => expect(pending.nana).toBeDefined());
    await user.type(field, 'tsu');
    await vi.waitFor(() => expect(pending.nanatsu).toBeDefined());

    await act(async () => pending.nanatsu(reply('Seven Deadly Sins')));
    await act(async () => pending.nana(reply('NANA')));

    expect(screen.getAllByRole('option').map((o) => o.textContent).join()).toContain('Seven Deadly Sins');
    expect(screen.queryByText('NANA')).toBeNull();
  });

  it('says when nothing matches, and when searches have run out', async () => {
    post.mockResolvedValueOnce(reply())
      .mockRejectedValueOnce({ response: { status: 429 } });
    const { field, user } = open();

    await user.type(field, 'qqzz');
    await vi.waitFor(() => expect(status()).toHaveTextContent('No anime matches “qqzz”.'));
    await user.type(field, 'x');
    await vi.waitFor(() => expect(status()).toHaveTextContent('Too many searches'));
  });

  it('says the server is waking, then shows the answer', async () => {
    let wake;
    wakeBackend.mockReturnValue(new Promise((resolve) => { wake = resolve; }));
    post.mockRejectedValueOnce({ isAxiosError: true, code: 'ERR_NETWORK' })
      .mockResolvedValue(reply('Mushishi'));
    const { field, user } = open();

    await user.type(field, 'mushi');
    await vi.waitFor(() => expect(status()).toHaveTextContent('waking up'));
    await act(async () => wake(true));
    expect(await screen.findByRole('option')).toHaveTextContent('Mushishi');
  });

  it('searches text still being composed but leaves the keys to the input method', async () => {
    post.mockResolvedValueOnce(reply()).mockResolvedValue(reply('Gintama'));
    const { field, user, onSelect } = open();
    await user.type(field, 'gint');
    await vi.waitFor(() => expect(status()).toHaveTextContent('No anime matches'));

    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: 'gintたま' } });
    expect(status()).toHaveTextContent('Searching');
    await screen.findByRole('option');
    expect(asked()).toEqual(['gint', 'gintたま']);

    for (const key of ['ArrowDown', 'Enter', 'Escape']) {
      fireEvent.keyDown(field, { key, isComposing: true });
      fireEvent.keyDown(field, { key, keyCode: 229 });
    }
    expect(onSelect).not.toHaveBeenCalled();
    expect(field).toHaveValue('gintたま');
    expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'false');
  });

  it('tries the same title again after running out of searches', async () => {
    post.mockRejectedValueOnce({ response: { status: 429 } }).mockResolvedValue(reply('Frieren'));
    const { field, user } = open();

    await user.type(field, 'frieren');
    await vi.waitFor(() => expect(status()).toHaveTextContent('Press Enter to try again'));
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('option')).toHaveTextContent('Frieren');
  });

  it('shows the retry it starts from a closed box', async () => {
    let answer;
    post.mockRejectedValueOnce({ response: { status: 500 } })
      .mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { field, user } = open();

    await user.type(field, 'dororo');
    await vi.waitFor(() => expect(status()).toHaveTextContent('Could not search'));
    await user.keyboard('{Escape}');
    expect(status()).toHaveTextContent('');
    await user.keyboard('{Enter}');

    expect(status()).toHaveTextContent('Searching');
    await act(async () => answer(reply('Dororo')));
    expect(await screen.findByRole('option')).toHaveTextContent('Dororo');
  });

  it('tells a box opened during a wake-up that the server is waking, then answers it', async () => {
    let wake;
    wakeBackend.mockReturnValue(new Promise((resolve) => { wake = resolve; }));
    post.mockRejectedValueOnce({ isAxiosError: true, code: 'ERR_NETWORK' })
      .mockResolvedValue(reply('Baccano!'));
    const first = render(<AnimeSearch onSelect={() => {}} delay={20} />);
    await userEvent.type(screen.getByRole('combobox'), 'baccano');
    await vi.waitFor(() => expect(status()).toHaveTextContent('waking up'));
    first.unmount();

    const { field, user } = open();
    await user.type(field, 'baccano');
    await vi.waitFor(() => expect(status()).toHaveTextContent('waking up'));
    await act(async () => wake(true));

    expect(await screen.findByRole('option')).toHaveTextContent('Baccano!');
    expect(post).toHaveBeenCalledTimes(2);
  });
});

// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { withWaits } from './waitAndRetry';

const refusal = (waitSeconds) => Object.assign(new Error('refused'), { rateLimited: true, waitSeconds });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('withWaits', () => {
  it('waits as long as it is asked to, then goes on', async () => {
    const load = vi.fn().mockRejectedValueOnce(refusal(51)).mockResolvedValue('loaded');
    const onWait = vi.fn();
    const result = withWaits(load, { onWait });
    await vi.advanceTimersByTimeAsync(50_000);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toBe('loaded');
    expect(onWait.mock.calls).toEqual([[51], [0]]);
  });

  it('does not sit out a long limit, an unknown one, or another failure', async () => {
    for (const error of [refusal(900), refusal(null), new Error('down')]) {
      const load = vi.fn().mockRejectedValue(error);
      await expect(withWaits(load)).rejects.toBe(error);
      expect(load).toHaveBeenCalledTimes(1);
    }
  });

  it('sends nothing more once nobody wants the answer, and does not wait for ever', async () => {
    let wanted = true;
    const left = vi.fn().mockRejectedValue(refusal(60));
    const abandoned = withWaits(left, { stillWanted: () => wanted }).catch(() => {});
    wanted = false;
    await vi.advanceTimersByTimeAsync(300_000);
    await abandoned;
    expect(left).toHaveBeenCalledTimes(1);

    const load = vi.fn().mockRejectedValue(refusal(60));
    const refused = withWaits(load).catch((error) => error.message);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(await refused).toBe('refused');
    expect(load).toHaveBeenCalledTimes(4);
  });
});

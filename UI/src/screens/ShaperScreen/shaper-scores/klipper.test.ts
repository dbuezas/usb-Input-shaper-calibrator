import { describe, expect, it } from 'vitest';
import { suggestedMaxAccelFromTaps } from './klipper';

const JD = { model: 'junction_deviation', value: 0.013 } as const;

describe('suggestedMaxAccelFromTaps', () => {
  it('ends for shapers that barely round the corner', () => {
    // One tap: no rounding at all, so no limit (reported as 0, like any non-finite result).
    expect(suggestedMaxAccelFromTaps({ a: [1], t: [0] }, JD)).toBe(0);
    // Nearly one tap: a limit around 1e8, where an absolute tolerance of 1e-8 never ends.
    expect(suggestedMaxAccelFromTaps({ a: [0.001, 0.999], t: [0, 0.001] }, JD)).toBeGreaterThan(
      1e7
    );
  });
});

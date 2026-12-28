import { describe, expect, it } from 'vitest';
import {
  ACTUAL_RESOLUTION,
  CUSTOM_SHAPER_MAX_TAPS,
  customShaperMaxDelaySamples,
} from '@/constants';
import { bestStandard, fitCustomShaper, makeScorer, normalizeTaps } from './custom-shaper';

// Two resonances (35 and 90 Hz), like a bed slinger.
const spectrum = () => {
  const mags = new Float32Array(2048);
  for (let i = 0; i < mags.length; i++) {
    const f = i * ACTUAL_RESOLUTION;
    mags[i] = 0.05;
    for (const [hz, gain] of [
      [35, 1],
      [90, 0.5],
    ]) {
      const r = f / hz;
      mags[i] += gain / Math.sqrt((1 - r * r) ** 2 + (0.12 * r) ** 2);
    }
  }
  return mags;
};
const options = {
  priority: 'balanced',
  cornering: { model: 'junction_deviation', value: 0.013 },
  ftmFs: 1000,
  iterations: 150,
  randomStarts: 1,
  dampingRatios: [0.06],
} as const;

describe('normalizeTaps', () => {
  it('merges, drops zero gains, starts at 0 and sums to 1', () => {
    expect(normalizeTaps({ a: [0, 1, 1, 2], n: [3, 5, 5, 9] })).toEqual({
      a: [0.5, 0.5],
      n: [0, 4],
    });
  });
});

describe('fitCustomShaper', () => {
  const mags = spectrum();
  const std = bestStandard(mags, options)!;
  const custom = fitCustomShaper(mags, {
    ...options,
    goal: { kind: 'minRinging', minAccel: std.maxAccel },
  });

  it('is never worse than the best standard shaper it starts from', () => {
    const { isBetter } = makeScorer(mags, {
      ...options,
      goal: { kind: 'minRinging', minAccel: std.maxAccel },
    });
    expect(isBetter(std, custom)).toBe(false);
    expect(custom.maxAccel).toBeGreaterThanOrEqual(std.maxAccel);
  });

  it('fits in what Marlin can run: 5 taps, whole samples, the delay buffer of 3HEI', () => {
    const n = custom.custom.n;
    expect(n.length).toBeLessThanOrEqual(CUSTOM_SHAPER_MAX_TAPS);
    expect(n.every(Number.isInteger)).toBe(true);
    expect(Math.max(...n)).toBeLessThanOrEqual(customShaperMaxDelaySamples(1000));
    expect(custom.custom.a.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 9);
    expect(custom.custom.a.every((v) => v > 0)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import {
  ACTUAL_RESOLUTION,
  FREQUENCY_SLIDER_RANGE_HZ,
  REMAINING_VIBRATION_DRIFT,
  REMAINING_VIBRATION_TARGET,
} from '@/constants';
import { computeMarlinShaperTaps } from '../input-shaper';
import { pickBest } from '.';
import { ringingLeft, spectrumInRange } from '../simple-shaper';
import { remainingVibrationScorer } from './remaining-vibration';

// One resonance at 50 Hz.
const mags = new Float32Array(2048);
for (let i = 0; i < mags.length; i++) {
  const r = (i * ACTUAL_RESOLUTION) / 50;
  mags[i] = 0.01 + 1 / Math.sqrt((1 - r * r) ** 2 + (0.1 * r) ** 2);
}
const score = remainingVibrationScorer(mags, FREQUENCY_SLIDER_RANGE_HZ);
const zvd = (fHz: number) => computeMarlinShaperTaps({ type: 'zvd', fHz, zeta: 0.1, vtol: 0.05 });

describe('remainingVibrationScorer', () => {
  it('is 1 without shaping and small for a shaper on the resonance', () => {
    expect(score({ a: [1], t: [0] })).toBeCloseTo(1, 2);
    expect(score(zvd(50))).toBeLessThan(0.05);
    expect(score(zvd(80))).toBeGreaterThan(score(zvd(50)));
  });

  it('does not reward a near-zero tap at the end, as the last tap does', () => {
    // A ZVD tuned off the resonance. At the last tap (Klipper) the decay during the extra 50 ms counts as reduction.
    const taps = zvd(65);
    const padded = { a: [...taps.a.map((a) => a * 0.999), 0.001], t: [...taps.t, 0.05] };
    const { freqsHz, psd } = spectrumInRange(mags);
    const atLastTap = (t: typeof padded) => ringingLeft(freqsHz, psd, t, REMAINING_VIBRATION_DRIFT);
    expect(atLastTap(padded)).toBeLessThan(atLastTap(taps) / 2);
    expect(score(padded)).toBeGreaterThan(score(taps));
  });

  it('has no score without a spectrum', () => {
    expect(remainingVibrationScorer(new Float32Array(), [20, 150])(zvd(50))).toBe(Infinity);
  });
});

describe('pickBest', () => {
  const results = [
    { score: 0.02, maxAccel: 3000 },
    { score: REMAINING_VIBRATION_TARGET, maxAccel: 5000 },
    { score: 0.3, maxAccel: 9000 },
  ];

  it('remaining vibration: the highest max accel within the target', () => {
    expect(pickBest(results, 'remaining_vibration')).toBe(results[1]);
    expect(pickBest([results[2], { score: 0.2, maxAccel: 1 }], 'remaining_vibration')?.score).toBe(
      0.2
    );
  });

  it('klipper: the lowest score', () => {
    expect(pickBest(results, 'klipper')).toBe(results[0]);
  });
});

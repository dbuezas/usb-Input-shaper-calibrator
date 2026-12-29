import { REMAINING_VIBRATION_DRIFT } from '@/constants';
import type { ShaperTaps } from '../input-shaper';
import { ringingLeft, spectrumInRange } from '../simple-shaper';

/**
 * Advanced mode's default score: the share of the ringing an unshaped move would leave that the
 * shaper still leaves (0.1 = 10 %), in the worst case when the resonance moves by up to ±drift.
 *
 * It is Klipper's remaining-vibration estimate, measured at the taps' centroid instead of at the
 * last tap. The shaped move runs late by the centroid, so this compares both moves on the same spot
 * of the wall, and it matches the corner simulation (`corner-sim.ts`). At the last tap, a long
 * shaper gets the natural decay during its own taps counted as reduction.
 *
 * Unlike Klipper's score it has no smoothing term: the plot shows it against max accel (or delay),
 * so the trade-off stays visible instead of being folded into one number. On 142 printer axes, the
 * shaper with the best score among those with about the same max accel left 6 % more wall ripple
 * than the best one (median), against 25 % for Klipper's score (`experiments/score-check.ts`).
 */
export const remainingVibrationScorer = (magnitudes: Float32Array, rangeHz: [number, number]) => {
  const { freqsHz, psd } = spectrumInRange(magnitudes, rangeHz);
  if (!psd.length) return () => Number.POSITIVE_INFINITY;
  return (taps: Pick<ShaperTaps, 'a' | 't'>) =>
    ringingLeft(freqsHz, psd, taps, REMAINING_VIBRATION_DRIFT, { endT: 'centroid' });
};

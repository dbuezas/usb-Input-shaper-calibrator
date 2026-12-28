// Cases and helpers shared by experiments/custom-shaper.ts and custom-shaper-plots.ts.
import { ACTUAL_RESOLUTION, MAX_SPECTRUM_BINS } from '@/constants';
import { cornerCutMm, simulateCorner, wallRippleMm } from '@/screens/ShaperScreen/corner-sim';
import type { ShaperTaps } from '@/screens/ShaperScreen/input-shaper';

export type Taps = Pick<ShaperTaps, 'a' | 't'>;
export type Mode = { hz: number; zeta: number; gain: number };

export const SYNTHETIC: { name: string; modes: Mode[] }[] = [
  { name: 'single 55 Hz, ζ 0.06', modes: [{ hz: 55, zeta: 0.06, gain: 1 }] },
  { name: 'single 40 Hz, sharp ζ 0.03', modes: [{ hz: 40, zeta: 0.03, gain: 1 }] },
  { name: 'single 55 Hz, broad ζ 0.15', modes: [{ hz: 55, zeta: 0.15, gain: 1 }] },
  {
    name: 'two peaks 45 + 70 Hz',
    modes: [
      { hz: 45, zeta: 0.06, gain: 1 },
      { hz: 70, zeta: 0.06, gain: 1 },
    ],
  },
  {
    name: 'split peak 50 + 58 Hz',
    modes: [
      { hz: 50, zeta: 0.05, gain: 1 },
      { hz: 58, zeta: 0.05, gain: 0.8 },
    ],
  },
  {
    name: 'bed slinger 35 + 90 Hz',
    modes: [
      { hz: 35, zeta: 0.06, gain: 1 },
      { hz: 90, zeta: 0.06, gain: 0.5 },
    ],
  },
  {
    name: 'three modes 40 + 65 + 110 Hz',
    modes: [
      { hz: 40, zeta: 0.06, gain: 0.6 },
      { hz: 65, zeta: 0.06, gain: 1 },
      { hz: 110, zeta: 0.08, gain: 0.4 },
    ],
  },
];

export const JD = { model: 'junction_deviation', value: 0.013 } as const;
export const FTM_FS = 1000;
export const PRINT_ACCEL = 5000;
export const synthSpectrum = (modes: Mode[], noise = 0, seed = 7) => {
  let s = seed;
  const random = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const mags = new Float32Array(MAX_SPECTRUM_BINS);
  for (let i = 0; i < mags.length; i++) {
    const f = i * ACTUAL_RESOLUTION;
    let m = 0.05;
    for (const { hz, zeta, gain } of modes) {
      const r = f / hz;
      m += gain / Math.sqrt((1 - r * r) ** 2 + (2 * zeta * r) ** 2);
    }
    const g = Math.sqrt(-2 * Math.log(random() || 1e-12)) * Math.cos(2 * Math.PI * random());
    mags[i] = m * Math.exp(noise * g);
  }
  return mags;
};

/** Corner simulation: one path per mode, weighted by its gain (the deviations add up), with all
 * resonances moved by `shift`. */
export const cornerPath = (taps: Taps, modes: Mode[], shift: number) => {
  const total = modes.reduce((s, m) => s + m.gain, 0);
  const paths = modes.map((m) =>
    simulateCorner(taps, { peakHz: m.hz * shift, zeta: m.zeta, measured: true }, PRINT_ACCEL, JD)
  );
  return paths[0].points.map((_, k) => {
    let x = 0;
    let y = 0;
    paths.forEach((p, j) => {
      x += (modes[j].gain / total) * p.points[k][0];
      y += (modes[j].gain / total) * p.points[k][1];
    });
    return [x, y] as [number, number];
  });
};

const cornerAt = (taps: Taps, modes: Mode[], shift: number) => {
  const points = cornerPath(taps, modes, shift);
  return { cutUm: cornerCutMm({ points }) * 1000, rippleUm: wallRippleMm({ points }, 2) * 1000 };
};

/** At the nominal resonances, and the worst ripple with them moved across the drift band. */
export const corner = (taps: Taps, modes: Mode[], drift: number) => {
  const nominal = cornerAt(taps, modes, 1);
  const shifts = [1 - drift, 1 - drift / 2, 1 + drift / 2, 1 + drift];
  const worst = Math.max(nominal.rippleUm, ...shifts.map((d) => cornerAt(taps, modes, d).rippleUm));
  return { ...nominal, rippleBandUm: worst };
};

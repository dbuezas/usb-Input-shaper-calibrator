// Reads the CSVs that Klipper's SHAPER_CALIBRATE / TEST_RESONANCES write (freq, psd_x, psd_y, psd_z,
// psd_xyz, then one column per shaper) into the app's spectrum bins, as magnitudes (√PSD).
import { readdirSync, readFileSync } from 'node:fs';
import { ACTUAL_RESOLUTION, FREQUENCY_SLIDER_RANGE_HZ, MAX_SPECTRUM_BINS } from '@/constants';

export type Measurement = {
  id: string;
  group: string;
  file: string;
  magnitudes: Float32Array;
  maxHz: number;
};

const parse = (text: string) => {
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].split(',');
  const fi = header.indexOf('freq');
  const pi = header.indexOf('psd_xyz');
  if (fi < 0 || pi < 0) return undefined;
  const freq: number[] = [];
  const psd: number[] = [];
  for (const line of lines.slice(1)) {
    const cols = line.split(',');
    const f = Number(cols[fi]);
    const p = Number(cols[pi]);
    if (!Number.isFinite(f) || !Number.isFinite(p)) return undefined;
    freq.push(f);
    psd.push(Math.max(0, p));
  }
  return freq.length > 20 ? { freq, psd } : undefined;
};

/** Linear interpolation of the PSD onto the app's bins; 0 outside the measured range. */
const resample = ({ freq, psd }: { freq: number[]; psd: number[] }) => {
  const mags = new Float32Array(MAX_SPECTRUM_BINS);
  let j = 0;
  for (let i = 0; i < mags.length; i++) {
    const f = i * ACTUAL_RESOLUTION;
    if (f < freq[0] || f > freq[freq.length - 1]) continue;
    while (j < freq.length - 2 && freq[j + 1] < f) j++;
    const u = (f - freq[j]) / (freq[j + 1] - freq[j] || 1);
    mags[i] = Math.sqrt(psd[j] + u * (psd[j + 1] - psd[j]));
  }
  return mags;
};

/** One group per printer and axis: the repo, the folder and x / y from the file name. */
export const loadKlipperCsvs = (dir: string): Measurement[] => {
  const out: Measurement[] = [];
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.csv'))
    .sort()) {
    const data = parse(readFileSync(`${dir}/${file}`, 'utf8'));
    if (!data) continue;
    const maxHz = data.freq[data.freq.length - 1];
    if (maxHz < 100) continue;
    const axis = /_(x|y)_\d{8}|_(x|y)(_|\.)/i.exec(file);
    const parts = file.split('__');
    const group = `${parts.slice(0, -1).join('/')} ${(axis?.[1] ?? axis?.[2] ?? '?').toLowerCase()}`;
    const magnitudes = resample(data);
    if (!magnitudes.some((m) => m > 0)) continue;
    out.push({ id: file, group, file, magnitudes, maxHz });
  }
  return out;
};

/** Main peaks: local maxima of the PSD above `minShare` of the highest, at least `sepHz` apart. */
export const peaks = (mags: Float32Array, minShare = 0.25, sepHz = 8) => {
  const [lo, hi] = FREQUENCY_SLIDER_RANGE_HZ;
  const psd = Array.from(mags, (m) => m * m);
  const max = Math.max(...psd);
  const found: { hz: number; p: number }[] = [];
  for (let i = 1; i < psd.length - 1; i++) {
    const hz = i * ACTUAL_RESOLUTION;
    if (hz < lo || hz > hi) continue;
    if (psd[i] >= minShare * max && psd[i] >= psd[i - 1] && psd[i] >= psd[i + 1])
      found.push({ hz, p: psd[i] });
  }
  found.sort((a, b) => b.p - a.p);
  const kept: typeof found = [];
  for (const f of found) if (kept.every((k) => Math.abs(k.hz - f.hz) >= sepHz)) kept.push(f);
  return kept;
};

/**
 * The main peaks as modes for the corner simulation: ζ from the half-power width around each peak,
 * and the static gain from its height (a mode peaks at gain / 2ζ). Rough, but independent of the
 * ringing metric the shapers are fitted with.
 */
export const modesFromSpectrum = (mags: Float32Array, minShare = 0.25) =>
  peaks(mags, minShare).map(({ hz }) => {
    const i0 = Math.round(hz / ACTUAL_RESOLUTION);
    const half = mags[i0] / Math.SQRT2;
    const cross = (step: 1 | -1) => {
      for (let i = i0 + step; i > 0 && i < mags.length - 1; i += step)
        if (mags[i] < half) {
          const prev = mags[i - step];
          return (i - step + (step * (prev - half)) / (prev - mags[i])) * ACTUAL_RESOLUTION;
        }
      return undefined;
    };
    const f1 = cross(-1);
    const f2 = cross(1);
    const zeta =
      f1 !== undefined && f2 !== undefined
        ? Math.min(0.3, Math.max(0.01, (f2 - f1) / (2 * hz)))
        : 0.1;
    return { hz, zeta, gain: mags[i0] * 2 * zeta };
  });

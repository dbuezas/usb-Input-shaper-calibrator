// A page with what each shaper leaves behind, for some cases of experiments/custom-shaper.ts:
//   bun experiments/custom-shaper-plots.ts <klipper csv folder> <out.html> <jsonl files> -- <case substrings>
// Per case: the residual spectrum (measured amplitude × the shaper's remaining vibration), the
// shaper's remaining vibration on its own, and the outgoing wall in the corner simulation.
import { readFileSync, writeFileSync } from 'node:fs';
import { ACTUAL_RESOLUTION } from '@/constants';
import { estimateShaperVals } from '@/screens/ShaperScreen/shaper-scores/klipper';
import { cornerPath, FTM_FS, synthSpectrum, SYNTHETIC, type Mode, type Taps } from './cases';
import { loadKlipperCsvs, modesFromSpectrum } from './klipper-csv';

type Result = { taps: [number, number][]; maxAccel: number; cutUm: number; rippleBandUm: number };
type Standard = Result & { type: string; fEffHz: number; zeta?: number; vtol?: number };
type Row = {
  case: string;
  source: string;
  priority: string;
  peaks: number[];
  zetas?: number[];
  std: Standard;
  tuned: Standard;
  equalAccel: Result;
};

const [csvDir, outFile, ...rest] = process.argv.slice(2);
const sep = rest.indexOf('--');
const files = rest.slice(0, sep);
const wanted = rest.slice(sep + 1);
const rows = files
  .flatMap((f) => readFileSync(f, 'utf8').trim().split('\n'))
  .map((l) => JSON.parse(l) as Row)
  .filter((r) => r.priority === 'balanced');
const real = new Map(loadKlipperCsvs(csvDir).map((m) => [m.file, m]));

const LO = 10;
const HI = 200;
const toTaps = (r: Result): Taps => ({
  a: r.taps.map(([a]) => a),
  t: r.taps.map(([, n]) => n / FTM_FS),
});
const label = (s: Standard) =>
  `${s.type.toUpperCase()} ${s.fEffHz} Hz${s.zeta !== undefined ? ` ζ ${s.zeta}` : ''}${s.vtol !== undefined && ['ei', '2hei', '3hei'].includes(s.type) ? ` vtol ${s.vtol}` : ''}`;
const tapsText = (r: Result) => r.taps.map(([a, n]) => `${a.toFixed(2)} @ ${n} ms`).join(', ');

const cases = wanted.map((w) => {
  const r = rows.find((x) => x.case.includes(w));
  if (!r) throw new Error(`no case matches ${w}`);
  let mags: Float32Array;
  let modes: Mode[];
  if (r.source === 'synthetic') {
    const s = SYNTHETIC.find((c) => c.name === r.case)!;
    mags = synthSpectrum(s.modes, 0.15);
    modes = s.modes;
  } else {
    const file = /\(([^)]+)\)$/.exec(r.case)![1];
    mags = real.get(file)!.magnitudes;
    modes = modesFromSpectrum(mags, 0.1);
  }
  const zeta = r.zetas?.[0] ?? 0.1;
  const freqs: number[] = [];
  const amp: number[] = [];
  for (let i = 0; i < mags.length; i++) {
    const f = i * ACTUAL_RESOLUTION;
    if (f < LO || f > HI) continue;
    freqs.push(Number(f.toFixed(2)));
    amp.push(mags[i]);
  }
  const max = Math.max(...amp);
  const shapers = [
    { key: 'now', name: `Simple mode now: ${label(r.std)}`, r: r.std },
    { key: 'tuned', name: `Tuned standard: ${label(r.tuned)}`, r: r.tuned },
    {
      key: 'custom',
      name: `Custom (same max accel as tuned): ${tapsText(r.equalAccel)}`,
      r: r.equalAccel,
    },
  ].map(({ key, name, r: s }) => {
    const taps = toTaps(s);
    // Remaining vibration on the same spot of the wall (endT = centroid), at the measured ζ.
    const centroid = taps.a.reduce((x, a, i) => x + a * taps.t[i], 0);
    const h = estimateShaperVals(taps.a, taps.t, zeta, freqs, centroid);
    const residual = h.map((v, i) => (v * amp[i]) / max);
    const energy =
      residual.reduce((x, v) => x + v * v, 0) / amp.reduce((x, v) => x + (v / max) ** 2, 0);
    const wall = cornerPath(taps, modes, 1)
      .filter(([, y]) => y > 1)
      .filter((_, k) => k % 4 === 0)
      .map(([x, y]) => [Number(y.toFixed(3)), Number((x * 1000).toFixed(2))]);
    return {
      key,
      name,
      h: h.map((v) => Number(v.toFixed(4))),
      residual: residual.map((v) => Number(v.toFixed(4))),
      stats: {
        peak: Math.max(...residual),
        energy,
        ripple: s.rippleBandUm,
        cut: s.cutUm,
        accel: s.maxAccel,
      },
      wall,
    };
  });
  return {
    title: r.source === 'synthetic' ? `Synthetic: ${r.case}` : r.case.replace(/ \(.*\)$/, ''),
    peaks: r.peaks,
    zeta,
    modes: modes.map((m) => ({ hz: Number(m.hz.toFixed(1)), zeta: Number(m.zeta.toFixed(3)) })),
    freqs,
    amp: amp.map((v) => Number((v / max).toFixed(4))),
    shapers,
  };
});

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>What the shapers leave behind</title>
<meta name="claude:search" content="Charts comparing 3D printer input shapers on measured resonance spectra. For each printer axis it shows the residual spectrum, the remaining vibration per frequency and the simulated wall after a corner for three shapers, with a table of max accel, residuals, ripple and corner cut.">
<style>
.viz-root {
  color-scheme: light;
  --surface-1: #ffffff; --surface-2: #f5f5f4; --text-primary: #191919; --text-secondary: #666666;
  --grid: #e6e6e6; --axis: #b8b8b8; --measured: #c9c9c9;
  --series-1: #257de0; --series-2: #f47230; --series-3: #00b894;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --surface-1: #191919; --surface-2: #232323; --text-primary: #efefef; --text-secondary: #9c9c9c;
    --grid: #2e2e2e; --axis: #4a4a4a; --measured: #4d4d4d;
    --series-1: #338ced; --series-2: #e76624; --series-3: #00a888;
  }
}
:root[data-theme="dark"] .viz-root {
  color-scheme: dark;
  --surface-1: #191919; --surface-2: #232323; --text-primary: #efefef; --text-secondary: #9c9c9c;
  --grid: #2e2e2e; --axis: #4a4a4a; --measured: #4d4d4d;
  --series-1: #338ced; --series-2: #e76624; --series-3: #00a888;
}
* { box-sizing: border-box; }
body { margin: 0; }
.viz-root { background: var(--surface-1); color: var(--text-primary); font: 14px/1.45 system-ui, -apple-system, sans-serif; padding: 24px; min-height: 100vh; }
h1 { font-size: 22px; margin: 0 0 6px; }
h2 { font-size: 17px; margin: 0 0 4px; }
p { margin: 4px 0; max-width: 900px; }
.muted { color: var(--text-secondary); }
.legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 8px 0 4px; }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.swatch { width: 14px; height: 3px; border-radius: 2px; display: inline-block; }
.case { background: var(--surface-2); border-radius: 12px; padding: 16px; margin: 18px 0; }
.charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; margin-top: 10px; }
.chart { position: relative; }
.chart h3 { font-size: 13px; font-weight: 600; margin: 0 0 2px; }
.chart .sub { font-size: 12px; color: var(--text-secondary); margin-bottom: 4px; }
svg { width: 100%; height: auto; display: block; overflow: visible; }
svg text { fill: var(--text-secondary); font-size: 11px; }
.tip { position: absolute; pointer-events: none; background: var(--surface-1); border: 1px solid var(--axis); border-radius: 6px; padding: 6px 8px; font-size: 12px; white-space: nowrap; display: none; z-index: 2; }
table { border-collapse: collapse; font-size: 12.5px; margin-top: 8px; }
th, td { text-align: left; padding: 3px 10px 3px 0; vertical-align: top; }
th { color: var(--text-secondary); font-weight: 500; }
td.num { text-align: right; font-variant-numeric: tabular-nums; }
.key { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
</style>
</head>
<body>
<div class="viz-root">
<h1>What the shapers leave behind</h1>
<p class="muted">Three shapers per printer axis, at the "balanced" priority: what Simple mode picks now (ζ 0.1, vtol 0.05), the best standard shaper with ζ and vtol chosen from the measurement, and a custom 5-tap shaper fitted for the same max accel as that one. Remaining vibration is computed on the same spot of the wall for every shaper (at the taps' centroid), with the measured ζ. Wall: the outgoing wall after a 90° corner at 5000 mm/s², simulated with the resonances read from the spectrum. Synthetic cases are labelled; the others are public Klipper measurements.</p>
<div class="legend">
  <span><i class="swatch" style="background:var(--measured);height:8px"></i>Measured spectrum</span>
  <span><i class="swatch" style="background:var(--series-1)"></i>Simple mode now</span>
  <span><i class="swatch" style="background:var(--series-2)"></i>Tuned standard</span>
  <span><i class="swatch" style="background:var(--series-3)"></i>Custom</span>
</div>
<div id="cases"></div>
</div>
<script>
const CASES = ${JSON.stringify(cases)};
const COLORS = { now: 'var(--series-1)', tuned: 'var(--series-2)', custom: 'var(--series-3)' };
const NAMES = { now: 'Now', tuned: 'Tuned', custom: 'Custom' };
const W = 360, H = 210, M = { l: 40, r: 10, t: 8, b: 30 };
const ns = 'http://www.w3.org/2000/svg';
const el = (tag, attrs, parent) => { const e = document.createElementNS(ns, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent && parent.appendChild(e); return e; };
const niceTicks = (lo, hi, n = 5) => { const step = Math.pow(10, Math.floor(Math.log10((hi - lo) / n))); const m = [1, 2, 5, 10].find((m) => (hi - lo) / (m * step) <= n) * step; const out = []; for (let v = Math.ceil(lo / m) * m; v <= hi + 1e-9; v += m) out.push(Number(v.toFixed(6))); return out; };

function chart(container, { title, sub, xs, series, area, xLabel, yMax, yMin = 0, unit, xFmt = (v) => v, marks = [] }) {
  const wrap = document.createElement('div'); wrap.className = 'chart'; container.appendChild(wrap);
  wrap.innerHTML = '<h3>' + title + '</h3><div class="sub">' + sub + '</div>';
  const svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': title }, wrap);
  const xMin = xs[0], xMax = xs[xs.length - 1];
  const X = (v) => M.l + ((v - xMin) / (xMax - xMin)) * (W - M.l - M.r);
  const Y = (v) => H - M.b - ((Math.min(v, yMax) - yMin) / (yMax - yMin)) * (H - M.t - M.b);
  for (const t of niceTicks(yMin, yMax, 4)) { el('line', { x1: M.l, x2: W - M.r, y1: Y(t), y2: Y(t), stroke: 'var(--grid)' }, svg); el('text', { x: M.l - 6, y: Y(t) + 4, 'text-anchor': 'end' }, svg).textContent = t; }
  for (const t of niceTicks(xMin, xMax, 6)) el('text', { x: X(t), y: H - M.b + 15, 'text-anchor': 'middle' }, svg).textContent = xFmt(t);
  el('text', { x: (M.l + W - M.r) / 2, y: H - 3, 'text-anchor': 'middle' }, svg).textContent = xLabel;
  el('line', { x1: M.l, x2: W - M.r, y1: Y(yMin), y2: Y(yMin), stroke: 'var(--axis)' }, svg);
  for (const m of marks) { el('line', { x1: X(m), x2: X(m), y1: M.t, y2: H - M.b, stroke: 'var(--axis)', 'stroke-dasharray': '2 3' }, svg); }
  if (area) { const d = 'M' + X(xs[0]) + ',' + Y(yMin) + area.map((v, i) => 'L' + X(xs[i]) + ',' + Y(v)).join('') + 'L' + X(xs[xs.length - 1]) + ',' + Y(yMin) + 'Z'; el('path', { d, fill: 'var(--measured)', opacity: 0.7 }, svg); }
  for (const s of series) { const d = s.ys.map((v, i) => (i ? 'L' : 'M') + X(s.xs ? s.xs[i] : xs[i]).toFixed(1) + ',' + Y(v).toFixed(1)).join(''); el('path', { d, fill: 'none', stroke: COLORS[s.key], 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg); }
  const cross = el('line', { y1: M.t, y2: H - M.b, stroke: 'var(--text-secondary)', 'stroke-width': 1, visibility: 'hidden' }, svg);
  const tip = document.createElement('div'); tip.className = 'tip'; wrap.appendChild(tip);
  const hit = el('rect', { x: M.l, y: M.t, width: W - M.l - M.r, height: H - M.t - M.b, fill: 'transparent' }, svg);
  hit.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect(); const vx = ((e.clientX - r.left) / r.width) * W;
    const xv = xMin + ((vx - M.l) / (W - M.l - M.r)) * (xMax - xMin);
    cross.setAttribute('x1', vx); cross.setAttribute('x2', vx); cross.setAttribute('visibility', 'visible');
    const near = (arr) => { let b = 0; for (let i = 1; i < arr.length; i++) if (Math.abs(arr[i] - xv) < Math.abs(arr[b] - xv)) b = i; return b; };
    let html = '<b>' + xFmt(Number(xv.toFixed(2))) + ' ' + unit.x + '</b>';
    if (area) html += '<br><span class="key" style="background:var(--measured)"></span>Measured ' + area[near(xs)].toFixed(3);
    for (const s of series) { const i = near(s.xs || xs); html += '<br><span class="key" style="background:' + COLORS[s.key] + '"></span>' + NAMES[s.key] + ' ' + s.ys[i].toFixed(3) + (unit.y ? ' ' + unit.y : ''); }
    tip.innerHTML = html; tip.style.display = 'block';
    const left = (vx / W) * r.width; tip.style.left = Math.min(left + 12, r.width - tip.offsetWidth) + 'px'; tip.style.top = '40px';
  });
  hit.addEventListener('mouseleave', () => { tip.style.display = 'none'; cross.setAttribute('visibility', 'hidden'); });
}

const root = document.getElementById('cases');
for (const c of CASES) {
  const box = document.createElement('section'); box.className = 'case'; root.appendChild(box);
  const modes = c.modes.map((m) => m.hz + ' Hz (ζ ' + m.zeta + ')').join(', ');
  let html = '<h2>' + c.title + '</h2><div class="muted">Resonances: ' + modes + '. Fitted with ζ ' + c.zeta + '.</div>';
  html += '<table><tr><th>Shaper</th><th>Max accel</th><th>Highest residual</th><th>Residual energy</th><th>Wall ripple*</th><th>Corner cut</th></tr>';
  for (const s of c.shapers) html += '<tr><td><span class="key" style="background:' + COLORS[s.key] + '"></span>' + s.name + '</td><td class="num">' + s.stats.accel + '</td><td class="num">' + (100 * s.stats.peak).toFixed(1) + ' %</td><td class="num">' + (100 * s.stats.energy).toFixed(1) + ' %</td><td class="num">' + s.stats.ripple.toFixed(1) + ' µm</td><td class="num">' + s.stats.cut.toFixed(0) + ' µm</td></tr>';
  html += '</table><div class="muted" style="font-size:12px">Highest residual: of the measured peak. Residual energy: of the measured spectrum, 10–200 Hz. *Worst over ±10 % drift.</div>';
  box.innerHTML = html;
  const charts = document.createElement('div'); charts.className = 'charts'; box.appendChild(charts);
  const marks = c.modes.map((m) => m.hz);
  chart(charts, { title: 'Residual spectrum', sub: 'Measured amplitude × remaining vibration, of the measured peak', xs: c.freqs, area: c.amp, series: c.shapers.map((s) => ({ key: s.key, ys: s.residual })), xLabel: 'Hz', yMax: Math.max(0.05, ...c.shapers.flatMap((s) => s.residual)) * 1.1, unit: { x: 'Hz', y: '' }, marks });
  chart(charts, { title: 'Remaining vibration per frequency', sub: 'Of an unshaped move (1 = no reduction); dashed: resonances', xs: c.freqs, series: c.shapers.map((s) => ({ key: s.key, ys: s.h })), xLabel: 'Hz', yMax: Math.min(3, Math.max(1.2, ...c.shapers.flatMap((s) => s.h)) * 1.05), unit: { x: 'Hz', y: '' }, marks });
  const allX = c.shapers.flatMap((s) => s.wall.map((p) => p[0]));
  const allY = c.shapers.flatMap((s) => s.wall.map((p) => p[1]));
  const ext = Math.max(...allY.map(Math.abs), 1);
  chart(charts, { title: 'Outgoing wall after the corner', sub: 'Sideways deviation (µm) along the new wall, from 1 mm after the corner', xs: [1, Math.max(...allX)], series: c.shapers.map((s) => ({ key: s.key, xs: s.wall.map((p) => p[0]), ys: s.wall.map((p) => p[1]) })), xLabel: 'mm after the corner', yMin: -ext * 1.1, yMax: ext * 1.1, unit: { x: 'mm', y: 'µm' } });
}
</script>
</body>
</html>
`;
writeFileSync(outFile, page);
console.log(`${cases.length} cases written to ${outFile}`);

// Tables from the JSON lines of experiments/custom-shaper.ts:
//   bun experiments/custom-shaper-report.ts <jsonl files>
// Two questions, answered with the ringing metric the shapers are fitted with and, independently,
// with the corner simulation (corner cut = rounding, wall ripple = ringing, at 5000 mm/s², the
// ripple as the worst over the drift band):
// 1. tuned vs std: what choosing ζ and vtol from the measurement gains (Marlin can already do it).
// 2. custom vs tuned: what a custom shaper adds on top (needs a new shaper in Marlin).
import { readFileSync } from 'node:fs';

type Result = {
  taps: [number, number][];
  maxAccel: number;
  ringingFit: number;
  ringingCheck: number;
  ringingWide: number;
  cutUm: number;
  rippleUm: number;
  rippleBandUm: number;
};
type Standard = Result & { type: string; fEffHz: number; zeta?: number; vtol?: number };
type Row = {
  case: string;
  source: string;
  priority: string;
  checkKind: string;
  peaks: number[];
  zetas?: number[];
  std: Standard;
  tuned: Standard;
  equalRinging: Result;
  equalAccel: Result;
};

const rows: Row[] = process.argv
  .slice(2)
  .flatMap((f) => readFileSync(f, 'utf8').trim().split('\n'))
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Row);

const pct = (x: number) => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(0)}%`;
const ratio = (a: number, b: number) => (b > 0 ? a / b - 1 : 0);
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN;
};
const med = (xs: number[]) =>
  `${pct(quantile(xs, 0.5))} (${pct(quantile(xs, 0.25))} … ${pct(quantile(xs, 0.75))})`;
const share = (xs: number[], f: (x: number) => boolean) => `${xs.filter(f).length}/${xs.length}`;
const taps = (r: Result) => r.taps.map(([a, n]) => `${a.toFixed(2)}@${n}`).join(' ');
const std = (s: Standard) =>
  `${s.type.toUpperCase()} ${s.fEffHz} Hz${s.zeta !== undefined ? ` ζ${s.zeta}` : ''}${s.vtol !== undefined && ['ei', '2hei', '3hei'].includes(s.type) ? ` v${s.vtol}` : ''}`;

const synthetic = rows.filter((r) => r.source === 'synthetic');
if (synthetic.length) {
  console.log('### Synthetic spectra (fitted with noise, checked on the noise-free spectrum)\n');
  console.log('Wall ripple: worst over the drift band, µm. Cut: corner cut, µm. At 5000 mm/s².\n');
  console.log(
    '| Case | Priority | Simple mode now | Tuned standard | Custom, same accel as tuned | Ripple now → tuned → custom | Cut now → tuned → custom |'
  );
  console.log('|---|---|---|---|---|---|---|');
  for (const r of synthetic)
    console.log(
      `| ${r.case} | ${r.priority} | ${std(r.std)} | ${std(r.tuned)} | ${taps(r.equalAccel)} | ${r.std.rippleBandUm.toFixed(1)} → ${r.tuned.rippleBandUm.toFixed(1)} → ${r.equalAccel.rippleBandUm.toFixed(1)} | ${r.std.cutUm.toFixed(0)} → ${r.tuned.cutUm.toFixed(0)} → ${r.equalAccel.cutUm.toFixed(0)} |`
    );
  console.log('');
}

const real = rows.filter((r) => r.source === 'klipper');
if (real.length) {
  const groups: [string, Row[]][] = [
    ['all', real],
    ['1 peak', real.filter((r) => r.peaks.length === 1)],
    ['2 peaks', real.filter((r) => r.peaks.length === 2)],
    ['3+ peaks', real.filter((r) => r.peaks.length >= 3)],
  ];
  console.log(
    `### Real printers: ${real.length} printer axes from public Klipper CSVs (balanced)\n`
  );
  console.log('Median (25–75 %). Negative ripple / cut is better. At 5000 mm/s².\n');
  console.log(
    '| Group | Axes | 1. Tuned vs now: ripple | cut | 2. Custom vs tuned, same accel: ripple | cut | ripple > 10 % better / worse | Same ringing: max accel (metric) |'
  );
  console.log('|---|---|---|---|---|---|---|---|');
  for (const [name, rs] of groups) {
    const t = rs.map((r) => ratio(r.tuned.rippleBandUm, r.std.rippleBandUm));
    const tc = rs.map((r) => ratio(r.tuned.cutUm, r.std.cutUm));
    const c = rs.map((r) => ratio(r.equalAccel.rippleBandUm, r.tuned.rippleBandUm));
    const cc = rs.map((r) => ratio(r.equalAccel.cutUm, r.tuned.cutUm));
    const g = rs.map((r) => ratio(r.equalRinging.maxAccel, r.tuned.maxAccel));
    console.log(
      `| ${name} | ${rs.length} | ${med(t)} | ${med(tc)} | ${med(c)} | ${med(cc)} | ${share(c, (x) => x < -0.1)} / ${share(c, (x) => x > 0.1)} | ${med(g)} |`
    );
  }
  console.log('');

  const cross = real.filter((r) => r.checkKind === 'other measurement');
  const cut = (r: Row, k: 'ringingFit' | 'ringingCheck' | 'ringingWide') =>
    ratio(r.equalAccel[k], r.tuned[k]);
  console.log(`### Does it hold on another measurement of the same axis? (${cross.length} axes)\n`);
  console.log(
    `- Ringing (metric) of the custom shaper vs the tuned one, same accel: ${med(cross.map((r) => cut(r, 'ringingFit')))} on the fitted measurement, ${med(cross.map((r) => cut(r, 'ringingCheck')))} on the other one.`
  );
  console.log(
    `- With 1.5× the drift (all ${real.length} axes): ${med(real.map((r) => cut(r, 'ringingWide')))}; worse than the tuned one in ${share(
      real.map((r) => cut(r, 'ringingWide')),
      (x) => x > 0
    )}.`
  );
}

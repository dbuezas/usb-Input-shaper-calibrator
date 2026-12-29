// Downloads public Klipper resonance CSVs from GitHub code search into a folder, for
// the experiments in this folder. Needs the GitHub CLI (`gh`), logged in. Run from UI/:
//   bun experiments/fetch-klipper-csvs.ts <folder>
// The files belong to their authors: keep them out of this repo.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const dir = process.argv[2];
if (!dir) throw new Error('Usage: bun experiments/fetch-klipper-csvs.ts <folder>');
mkdirSync(dir, { recursive: true });

const gh = (...args: string[]) => {
  const p = spawnSync('gh', args, { maxBuffer: 64 * 1024 * 1024 });
  return p.status === 0 ? p.stdout : undefined;
};

const found = new Set<string>();
for (let page = 1; page <= 3; page++) {
  const out = gh(
    'api',
    '-X',
    'GET',
    'search/code',
    '-f',
    'q="freq,psd_x,psd_y,psd_z,psd_xyz" extension:csv',
    '-f',
    'per_page=100',
    '-f',
    `page=${page}`,
    '--jq',
    '.items[] | "\\(.repository.full_name)\\t\\(.path)"'
  );
  for (const line of out?.toString().trim().split('\n') ?? []) if (line) found.add(line);
  await sleep(2000); // code search allows few requests a minute
}

let n = 0;
for (const line of found) {
  const [repo, file] = line.split('\t');
  if (file.includes('belt_')) continue; // belt comparisons, not shaper calibrations
  const out = `${dir}/${`${repo}/${file}`.replace(/[/ ]/g, '__')}`;
  if (existsSync(out)) continue;
  const path = file.split('/').map(encodeURIComponent).join('/');
  const data = gh(
    'api',
    `repos/${repo}/contents/${path}`,
    '-H',
    'Accept: application/vnd.github.raw'
  );
  if (data) {
    writeFileSync(out, data);
    n++;
  }
}
console.log(`${found.size} found, ${n} downloaded to ${dir}`);

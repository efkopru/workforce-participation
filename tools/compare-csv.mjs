/* Compares two builds of `State-Grid view.csv` and checks the newer one.
   Usage: node tools/compare-csv.mjs                      the last committed CSV with the one in this folder
          node tools/compare-csv.mjs <old.csv>            that file with the one in this folder
          node tools/compare-csv.mjs <old.csv> <new.csv>  any two builds
   Prints: format, months added, what each added month holds, revisions to months both files
   have, cells that went from empty to filled or back, gaps, and plausibility checks.
   Exit code 1 when a check fails. */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectDir } from './common.mjs';

const CSV = 'State-Grid view.csv';
const [oldPath, newPath = join(projectDir, CSV)] = process.argv.slice(2);
/* git hands over the committed file's bytes as they are; a shell redirect can re-encode them */
function committed() {
  try { return execFileSync('git', ['show', `HEAD:${CSV}`], { cwd: projectDir, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (err) { console.error(`could not read the committed ${CSV} from git: ${String(err.stderr || err.message).trim()}`); process.exit(2); }
}

const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failures.push(name);
};

const key = p => { const [m, , y] = p.split('/'); return +y * 12 + (+m - 1); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = p => { const [m, , y] = p.split('/'); return `${MON[+m - 1]} ${y}`; };
const num = s => (s === '' || s === undefined ? NaN : +s);

function parse(path, bytes = readFileSync(path)) {
  const raw = bytes.toString('utf8');
  const bom = raw.charCodeAt(0) === 0xFEFF;
  const text = bom ? raw.slice(1) : raw;
  const crlf = text.includes('\r\n');
  const lines = text.split(/\r?\n/);
  const trailingNewline = lines.at(-1) === '';
  if (trailingNewline) lines.pop();
  const cols = lines[0].split(',');
  const rows = new Map();
  const badWidth = [], dupes = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    if (cells.length !== cols.length) badWidth.push(line.slice(0, 60));
    const k = cells[0] + '|' + cells[1];
    if (rows.has(k)) dupes.push(k);
    rows.set(k, cells);
  }
  const periods = [...new Set([...rows.values()].map(c => c[1]))].sort((a, b) => key(a) - key(b));
  const states = [...new Set([...rows.values()].map(c => c[0]))].sort();
  return { path, bom, crlf, trailingNewline, cols, rows, periods, states, badWidth, dupes, bytes: bytes.length };
}

const A = oldPath ? parse(oldPath) : parse(`the last committed ${CSV}`, committed()), B = parse(newPath);
console.log(`old: ${A.path}\nnew: ${B.path}\n`);
const range = f => `${label(f.periods[0])} to ${label(f.periods.at(-1))}`;
console.log(`old: ${A.rows.size} rows, ${A.states.length} jurisdictions x ${A.periods.length} months (${range(A)}), ${A.bytes} bytes`);
console.log(`new: ${B.rows.size} rows, ${B.states.length} jurisdictions x ${B.periods.length} months (${range(B)}), ${B.bytes} bytes\n`);

/* ---------- format ---------- */
console.log('== Format');
check('same header', A.cols.join(',') === B.cols.join(','),
  A.cols.join(',') === B.cols.join(',') ? `(${B.cols.length} columns)` : `old ${A.cols.length} columns, new ${B.cols.length}`);
check('same byte-order mark, line endings and final newline',
  A.bom === B.bom && A.crlf === B.crlf && A.trailingNewline === B.trailingNewline,
  `(BOM ${B.bom}, CRLF ${B.crlf}, final newline ${B.trailingNewline})`);
check('every row has one cell per column', !B.badWidth.length, B.badWidth.slice(0, 3).join(' | '));
check('no state and month appears twice', !B.dupes.length, B.dupes.slice(0, 5).join(' '));
check('51 jurisdictions, the same names as before',
  B.states.length === 51 && A.states.join('|') === B.states.join('|'),
  B.states.length === 51 ? '' : `found ${B.states.length}`);
check('every month has all 51 jurisdictions', B.rows.size === B.states.length * B.periods.length, `(${B.rows.size} rows)`);
const contiguous = B.periods.every((p, i) => i === 0 || key(p) === key(B.periods[i - 1]) + 1);
check('months run from January 2020 without a break', contiguous && B.periods[0] === '1/1/2020');
check('the new file starts where the old one starts and ends no earlier',
  A.periods[0] === B.periods[0] && key(B.periods.at(-1)) >= key(A.periods.at(-1)));
const numeric = [...B.rows.values()].every(c => c.slice(2).every(v => v === '' || Number.isFinite(+v)));
check('every filled cell is a number', numeric);

const cols = B.cols;
const ci = name => cols.indexOf(name);
const short = name => name.replace(' (thousands)', '').replace(' compared to pre-pandemic levels (%)', ' vs Feb 2020')
  .replace('Labor Force Participation Rate (LFPR) (%)', 'LFPR').replace(' (%)', '');
const LAUS = ['Population (thousands)', 'Labor Force (thousands)', 'Labor Force Participation Rate (LFPR) (%)',
  'Employment (thousands)', 'Unemployment (thousands)', 'Unemployment Rate (%)'];
const JOLTS = ['Job Openings (thousands)', 'Quits (thousands)', 'Quit Rate (%)', 'Hires (thousands)', 'Hire Rate (%)'];

/* ---------- added months ---------- */
const added = B.periods.filter(p => !A.periods.includes(p));
const removed = A.periods.filter(p => !B.periods.includes(p));
console.log(`\n== Months added: ${added.length ? added.map(label).join(', ') : 'none'}`);
if (removed.length) check('no month was dropped', false, removed.map(label).join(', '));
for (const p of added) {
  console.log(`  ${label(p)}: filled cells out of ${B.states.length}`);
  console.log('    ' + cols.slice(2).map((c, i) => `${short(c)} ${B.states.filter(s => B.rows.get(s + '|' + p)[i + 2] !== '').length}`).join(' · '));
}

/* ---------- revisions to months both files have ---------- */
console.log('\n== Revisions to months both files have');
const shared = B.periods.filter(p => A.periods.includes(p));
const perCol = new Map(), perMonth = new Map(), toFilled = [], toEmpty = [];
for (const p of shared) for (const s of B.states) {
  const a = A.rows.get(s + '|' + p), b = B.rows.get(s + '|' + p);
  if (!a || !b) continue;
  for (let i = 2; i < cols.length; i++) {
    const ai = A.cols.indexOf(cols[i]);
    if (ai < 0 || a[ai] === b[i]) continue;
    if (a[ai] === '' && b[i] !== '') { toFilled.push({ s, p, c: cols[i], v: b[i] }); continue; }
    if (a[ai] !== '' && b[i] === '') { toEmpty.push({ s, p, c: cols[i], v: a[ai] }); continue; }
    const e = perCol.get(cols[i]) ?? { n: 0, max: 0, ex: '' };
    const d = Math.abs(num(b[i]) - num(a[ai]));
    e.n++;
    if (d > e.max) { e.max = d; e.ex = `${s}, ${label(p)}: ${a[ai]} -> ${b[i]}`; }
    perCol.set(cols[i], e);
    perMonth.set(p, (perMonth.get(p) ?? 0) + 1);
  }
}
const totalChanged = [...perCol.values()].reduce((t, e) => t + e.n, 0);
console.log(`  ${totalChanged} cells changed value in ${perMonth.size} of ${shared.length} shared months`);
for (const [c, e] of perCol) console.log(`    ${short(c)}: ${e.n} cells, largest ${+e.max.toFixed(2)} (${e.ex})`);
const months = [...perMonth].sort((a, b) => key(a[0]) - key(b[0]));
if (months.length) {
  const byYear = new Map();
  for (const [p, n] of months) { const y = p.split('/')[2]; byYear.set(y, (byYear.get(y) ?? 0) + n); }
  console.log('    by year: ' + [...byYear].map(([y, n]) => `${y} ${n}`).join(' · '));
  console.log('    latest months: ' + months.slice(-6).map(([p, n]) => `${label(p)} ${n}`).join(' · '));
}
const summarize = list => {
  const g = new Map();
  for (const x of list) { const k = `${short(x.c)} | ${label(x.p)}`; g.set(k, (g.get(k) ?? 0) + 1); }
  return [...g].map(([k, n]) => `${k}: ${n}`).slice(0, 30).join('\n    ');
};
console.log(`  ${toFilled.length} cells were empty and now hold a value${toFilled.length ? '\n    ' + summarize(toFilled) : ''}`);
console.log(`  ${toEmpty.length} cells held a value and are now empty${toEmpty.length ? '\n    ' + summarize(toEmpty) : ''}`);
check('no published value disappeared', toEmpty.length === 0);
const basePeriod = '2/1/2020';
const baseChanged = B.states.filter(s => (A.rows.get(s + '|' + basePeriod) ?? []).join(',') !== (B.rows.get(s + '|' + basePeriod) ?? []).join(','));
console.log(`  February 2020 (the baseline every "vs Feb 2020" figure uses): ${baseChanged.length ? 'changed for ' + baseChanged.join(', ') : 'unchanged'}`);

/* ---------- gaps ---------- */
console.log('\n== Gaps in the new file (months where a column is empty for some jurisdictions)');
const runs = list => {           // [period, ...] -> "Jan 2026 to Sep 2026"
  const out = [];
  for (const p of list) {
    const last = out.at(-1);
    if (last && key(p) === key(last[1]) + 1) last[1] = p; else out.push([p, p]);
  }
  return out.map(([a, b]) => (a === b ? label(a) : `${label(a)} to ${label(b)}`)).join(', ');
};
const gapsOf = (file, c) => {
  const i = file.cols.indexOf(c), full = [], part = [];
  for (const p of file.periods) {
    const n = file.states.filter(s => file.rows.get(s + '|' + p)[i] === '').length;
    if (n === file.states.length) full.push(p); else if (n) part.push(p);
  }
  return { full, part };
};
for (const c of cols.slice(2)) {
  const g = gapsOf(B, c), o = A.cols.includes(c) ? gapsOf(A, c) : { full: [], part: [] };
  const text = [g.full.length ? `empty everywhere in ${runs(g.full)}` : '', g.part.length ? `partly empty in ${runs(g.part)}` : ''].filter(Boolean).join('; ') || 'complete';
  const was = [o.full.length ? `empty everywhere in ${runs(o.full)}` : '', o.part.length ? `partly empty in ${runs(o.part)}` : ''].filter(Boolean).join('; ') || 'complete';
  console.log(`  ${short(c)}: ${text}${text === was ? '' : `   [before: ${was}]`}`);
}
const lastFull = names => B.periods.filter(p => names.every(c => B.states.every(s => B.rows.get(s + '|' + p)[ci(c)] !== ''))).at(-1);
console.log(`  last month with every labor-force column filled: ${label(lastFull(LAUS))}`);
console.log(`  last month with every job-openings, hires and quits column filled: ${label(lastFull(JOLTS))}`);
check('the last month holds labor-force figures for every jurisdiction', lastFull(LAUS) === B.periods.at(-1));

/* ---------- plausibility ---------- */
console.log('\n== Plausibility of the labor-force figures');
const v = (s, p, c) => num(B.rows.get(s + '|' + p)?.[ci(c)]);
const odd = { identity: [], lfpr: [], ur: [], range: [], jump: [] };
for (const p of B.periods) for (const s of B.states) {
  const [pop, lf, lfpr, emp, un, ur] = LAUS.map(c => v(s, p, c));
  if (![pop, lf, lfpr, emp, un, ur].every(Number.isFinite)) continue;
  if (Math.abs(lf - emp - un) > 1) odd.identity.push(`${s} ${label(p)}: ${lf} vs ${emp}+${un}`);
  if (Math.abs(lf / pop * 100 - lfpr) > 0.35) odd.lfpr.push(`${s} ${label(p)}: ${lfpr} vs ${(lf / pop * 100).toFixed(2)}`);
  if (Math.abs(un / lf * 100 - ur) > 0.35) odd.ur.push(`${s} ${label(p)}: ${ur} vs ${(un / lf * 100).toFixed(2)}`);
  if (lfpr < 50 || lfpr > 75 || ur < 1 || ur > 35 || pop <= 0) odd.range.push(`${s} ${label(p)}: LFPR ${lfpr}, rate ${ur}`);
}
/* month-over-month moves, only for the months this refresh added or could have revised */
const recent = B.periods.slice(-Math.max(added.length + 1, 2));
for (const p of recent) {
  const prev = B.periods[B.periods.indexOf(p) - 1];
  for (const s of B.states) {
    const dPop = (v(s, p, LAUS[0]) / v(s, prev, LAUS[0]) - 1) * 100, dLf = (v(s, p, LAUS[1]) / v(s, prev, LAUS[1]) - 1) * 100;
    const dUr = v(s, p, LAUS[5]) - v(s, prev, LAUS[5]), dLfpr = v(s, p, LAUS[2]) - v(s, prev, LAUS[2]);
    if (Math.abs(dPop) > 0.5 || Math.abs(dLf) > 1.5 || Math.abs(dUr) > 0.6 || Math.abs(dLfpr) > 0.8)
      odd.jump.push(`${s} ${label(p)}: population ${dPop.toFixed(2)}%, labor force ${dLf.toFixed(2)}%, rate ${dUr.toFixed(1)} pt, LFPR ${dLfpr.toFixed(1)} pt`);
  }
}
check('labor force = employment + unemployment (within rounding)', !odd.identity.length, odd.identity.slice(0, 4).join(' | '));
check('participation rate matches labor force / population (within 0.35 pt)', !odd.lfpr.length, odd.lfpr.slice(0, 4).join(' | '));
check('unemployment rate matches unemployed / labor force (within 0.35 pt)', !odd.ur.length, odd.ur.slice(0, 4).join(' | '));
check('rates inside a believable range (LFPR 50-75, unemployment 1-35)', !odd.range.length, odd.range.slice(0, 4).join(' | '));
check(`no implausible one-month jump in ${recent.map(label).join(', ')}`, !odd.jump.length, odd.jump.slice(0, 6).join(' | '));

/* ---------- the newest month at a glance ---------- */
const last = B.periods.at(-1), before = B.periods.at(-2);
const sum = (p, c) => B.states.reduce((t, s) => t + v(s, p, c), 0);
const nat = p => ({ ur: sum(p, LAUS[4]) / sum(p, LAUS[1]) * 100, lfpr: sum(p, LAUS[1]) / sum(p, LAUS[0]) * 100 });
console.log(`\n== National figures recomputed from the state sums (thousands rounded, so the last digit may differ from the app's)`);
for (const p of [...new Set([A.periods.at(-1), before, last])]) {
  const n = nat(p);
  console.log(`  ${label(p)}: unemployment ${n.ur.toFixed(2)}%, participation ${n.lfpr.toFixed(2)}%`);
}
const ranked = B.states.map(s => [s, v(s, last, LAUS[5])]).sort((a, b) => a[1] - b[1]);
console.log(`  ${label(last)} unemployment rate: lowest ${ranked.slice(0, 2).map(([s, x]) => `${s} ${x}`).join(', ')}; highest ${ranked.slice(-2).reverse().map(([s, x]) => `${s} ${x}`).join(', ')}`);

console.log(`\n${failures.length ? failures.length + ' check(s) FAILED: ' + failures.join('; ') : 'All checks passed.'}`);
process.exitCode = failures.length ? 1 : 0;

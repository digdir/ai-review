// Writes a blind grading sheet for one experiment week: npm run grading-sample -- --repo digdir/genki --week 3 [--seed 3] [--max 15]; --nits 5 adds a Nit supplement to a drawn week
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { drawNits, drawSample, key, mixed, redraw, sheet, template, weekFindings } from './grading.mjs';

const ROOT = join(import.meta.dirname, '..');
const { values } = parseArgs({ options: { repo: { type: 'string' }, week: { type: 'string' }, seed: { type: 'string' }, max: { type: 'string' }, nits: { type: 'string' } } });
const repo = values.repo ?? '';
const week = Number(values.week);
const nits = values.nits ? Number(values.nits) : 0;
if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isInteger(week) || week < 1 || !Number.isInteger(nits) || nits < 0) throw new Error('usage: --repo owner/name --week N [--seed S] [--max 15] [--nits 5]');

const dataFile = join(ROOT, 'data', 'repos', `${repo}.json`);
const cache = join(ROOT, 'data', 'cache', repo);
if (!existsSync(dataFile) || !existsSync(cache)) throw new Error(`run npm run collect first: ${dataFile} or ${cache} is missing`);
const data = JSON.parse(readFileSync(dataFile, 'utf8'));
const records = readdirSync(cache)
  .filter((f) => f.startsWith('artifact-'))
  .map((f) => JSON.parse(readFileSync(join(cache, f), 'utf8')))
  .filter(Boolean);

const found = weekFindings(records, data, week);
const opts = { week, seed: values.seed ? Number(values.seed) : week, max: values.max ? Number(values.max) : 15 };
const dir = join(ROOT, 'grading', repo, `week-${week}`);
const keyFile = join(dir, 'key.json');
let sample;
if (nits) {
  if (!existsSync(keyFile)) throw new Error(`no key for week ${week}: draw the sample before its Nit supplement`);
  const drawn = redraw(found, JSON.parse(readFileSync(keyFile, 'utf8')), opts);
  if (!drawn) throw new Error(`week ${week}: the sample no longer matches ${keyFile}: give the --seed and --max it was drawn with`);
  const extra = drawNits(found, { week, after: drawn.length, n: nits });
  writeFileSync(join(dir, 'nits.json'), JSON.stringify(key(extra), null, 2) + '\n');
  sample = mixed([...drawn, ...extra], week);
} else {
  sample = drawSample(found, opts);
  mkdirSync(dir, { recursive: true });
  writeFileSync(keyFile, JSON.stringify(key(sample), null, 2) + '\n');
}
writeFileSync(join(dir, 'sheet.md'), sheet(sample, { repo, week }));
writeFileSync(join(dir, 'grades-template.json'), JSON.stringify(template(sample), null, 2) + '\n');
console.log(`${repo} week ${week}: ${found.length} findings, ${sample.length} in the sample${nits ? ` with ${nits} Nits added` : ''}, written to ${dir}`);

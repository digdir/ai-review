// Writes one grading page for a single grader, the protocol minimum in grading/<repo>/required.json first: npm run grading-html -- --repo digdir/genki [--weeks 3,4,5] [--optional 1,2] [--out grading/digdir/genki/grade.html] [--suggestions a.json,b.json]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { mixed, pickRequired, weekFindings, weekSample } from './grading.mjs';
import { changeOf, item, page, suggestionsFor } from './grading-page.mjs';
import { github } from './judge.mjs';

const ROOT = join(import.meta.dirname, '..');
const { values } = parseArgs({ options: { repo: { type: 'string' }, weeks: { type: 'string' }, optional: { type: 'string' }, out: { type: 'string' }, suggestions: { type: 'string' } } });
const repo = values.repo ?? '';
const list = (s, d) => (s ?? d).split(',').filter(Boolean).map(Number);
const required = list(values.weeks, '3,4,5');
const optional = list(values.optional, '1,2');
if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || ![...required, ...optional].every((w) => Number.isInteger(w) && w > 0)) throw new Error('usage: --repo owner/name [--weeks 3,4,5] [--optional 1,2] [--out file.html]');

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const dataFile = join(ROOT, 'data', 'repos', `${repo}.json`);
const cache = join(ROOT, 'data', 'cache', repo);
if (!existsSync(dataFile) || !existsSync(cache)) throw new Error(`run npm run collect first: ${dataFile} or ${cache} is missing`);
const data = read(dataFile);
const records = readdirSync(cache).filter((f) => f.startsWith('artifact-')).map((f) => read(join(cache, f))).filter(Boolean);
const gh = github((args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }), repo);

const prOfId = new Map();
const changes = [];
const changeIds = new Map();
const pulls = new Map();
const pull = (pr) => {
  if (!pulls.has(pr)) pulls.set(pr, JSON.parse(execFileSync('gh', ['api', `repos/${repo}/pulls/${Number(pr)}`, '--jq', '{title, body}'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })));
  return pulls.get(pr);
};
function changeIndex(f) {
  if (!f.base || !f.head || !f.pr) return null;
  const k = `${f.pr}|${f.base}...${f.head}`;
  if (!changeIds.has(k)) {
    changeIds.set(k, changes.length);
    changes.push({ pr: f.pr, ...changeOf({ pr: f.pr, ...pull(f.pr), files: gh.compare(f.base, f.head) }) });
  }
  return changeIds.get(k);
}

function week(w, mustHave) {
  const keyFile = join(ROOT, 'grading', repo, `week-${w}`, 'key.json');
  if (!existsSync(keyFile)) {
    if (mustHave) throw new Error(`no key for week ${w}: draw the sample first with npm run grading-sample -- --repo ${repo} --week ${w}`);
    console.warn(`week ${w}: no sample, left out`);
    return [];
  }
  const nitsFile = join(dirname(keyFile), 'nits.json');
  const sample = weekSample(weekFindings(records, data, w), read(keyFile), existsSync(nitsFile) ? read(nitsFile) : null, { week: w });
  if (!sample) throw new Error(`week ${w}: the sample no longer matches ${keyFile} or its nits.json`);
  return mixed(sample, w).map((f) => {
    const patch = f.base && f.head ? (gh.compare(f.base, f.head).find((x) => x.filename === f.path)?.patch ?? null) : null;
    const text = f.head ? gh.fileAt(f.head, f.path) : null;
    prOfId.set(f.id, f.pr);
    return item({ ...f, week: w }, { repo, patch, text, cx: changeIndex(f) });
  });
}

const label = (ws) => (ws.length === 1 ? `week ${ws[0]}` : `weeks ${ws.slice(0, -1).join(', ')} and ${ws.at(-1)}`);
const main = required.flatMap((w) => week(w, true));
const extra = optional.flatMap((w) => week(w, false));
const minimumFile = join(ROOT, 'grading', repo, 'required.json');
if (!existsSync(minimumFile)) writeFileSync(minimumFile, JSON.stringify({ seed: 50, important: 35, ids: pickRequired(main) }, null, 2) + '\n');
const minimum = read(minimumFile).ids;
const byId = new Map(main.map((i) => [i.id, i]));
const unknown = minimum.filter((id) => !byId.has(id));
if (unknown.length) throw new Error(`${minimumFile} names ids that are not in the sample: ${unknown.join(', ')}`);
if (values.suggestions) {
  const suggested = suggestionsFor(values.suggestions.split(',').filter(Boolean).map(read), (id) => prOfId.get(id));
  const stray = [...suggested.keys()].filter((id) => !minimum.includes(id));
  if (stray.length) console.warn(`suggestions for ids outside the required list, left out: ${stray.join(', ')}`);
  for (const id of minimum) if (suggested.has(id)) byId.get(id).suggested = suggested.get(id);
  console.log(`suggestions for ${minimum.filter((id) => suggested.has(id)).length} of ${minimum.length} required findings`);
}
const sections = [
  { title: `Required (${minimum.length})`, items: minimum.map((id) => byId.get(id)) },
  { title: `Rest of ${label(required)}, optional`, optional: true, items: main.filter((i) => !minimum.includes(i.id)) },
];
if (extra.length) sections.push({ title: `${label(optional)[0].toUpperCase()}${label(optional).slice(1)}, optional`, optional: true, items: extra });

const out = values.out ?? join(ROOT, 'grading', repo, 'grade.html');
mkdirSync(dirname(out), { recursive: true });
const prOf = new Map([...changeIds].map(([k, cx]) => [cx, Number(k.split('|')[0])]));
const leaking = [...main, ...extra].filter((i) => i.cx != null && new RegExp(`(#|/pulls?/|/issues/)${prOf.get(i.cx)}(?!\\d)`).test(JSON.stringify([i, changes[i.cx]])));
if (leaking.length) throw new Error(`the own pull request number is still in ${leaking.map((i) => i.id).join(', ')}`);
writeFileSync(out, page({ repo, sections, storeAs: [...main, ...extra].map((i) => i.id), changes: changes.map(({ pr, ...c }) => c) }));
console.log(`${sections.map((s) => `${s.title}: ${s.items.length} findings`).join('; ')}; written to ${out}`);

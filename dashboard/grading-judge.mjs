// Grades every finding of a week with an LLM judge: npm run grading-judge -- --repo digdir/genki --week 3 [--model M] [--effort E] [--seed S] [--max 15] [--context wide|narrow] [--allow-failed N]; pilot options in docs/grading.md
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { AnthropicFoundry } from '@anthropic-ai/foundry-sdk';
import { readCache } from './cache.mjs';
import { weekFindings, weekSample, withJudge } from './grading.mjs';
import { CONTEXTS, EFFORT, MODEL, SYSTEM, contextFor, findingKey, github, judgeAll, leaks, prompt } from './judge.mjs';

const ROOT = join(import.meta.dirname, '..');
const { values } = parseArgs({
  options: {
    repo: { type: 'string' },
    week: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    seed: { type: 'string' },
    max: { type: 'string' },
    context: { type: 'string' },
    replicate: { type: 'string' },
    'allow-failed': { type: 'string' },
    'severity-override': { type: 'string' },
    ids: { type: 'string' },
    findings: { type: 'string' },
    out: { type: 'string' },
    'dry-run': { type: 'string' },
  },
});
const USAGE = 'usage: --repo owner/name (--week N | --findings file.json) [--model M] [--effort E] [--seed S] [--max 15] [--context wide|narrow] [--replicate k] [--allow-failed N] [--severity-override important|nit] [--ids file] [--out file.json] [--dry-run dir]';
const repo = values.repo ?? '';
const week = Number(values.week);
const model = values.model ?? process.env.GRADING_JUDGE_MODEL ?? MODEL;
const effort = values.effort ?? process.env.GRADING_JUDGE_EFFORT ?? EFFORT;
const context = values.context ?? 'wide';
const replicate = values.replicate ? Number(values.replicate) : 0;
const allowFailed = values['allow-failed'] ? Number(values['allow-failed']) : 0;
const override = values['severity-override'];
const dryRun = values['dry-run'];
if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || (!values.findings && (!Number.isInteger(week) || week < 1))) throw new Error(USAGE);
if (!CONTEXTS.includes(context)) throw new Error(`--context is one of ${CONTEXTS.join(', ')}`);
if (!Number.isInteger(replicate) || replicate < 0 || !Number.isInteger(allowFailed) || allowFailed < 0) throw new Error('--replicate and --allow-failed take a whole number');
if (override && !['important', 'nit'].includes(override)) throw new Error('--severity-override is important or nit');
const pilot = values.findings || values.ids || override || replicate || context !== 'wide';
if (pilot && !values.out && !dryRun) throw new Error('a pilot run (--findings, --ids, --severity-override, --replicate, --context narrow) writes to --out, never to inputs/ or judge.json');

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const dir = join(ROOT, 'grading', repo, `week-${week}`);
const sampleId = new Map();
let found;
if (values.findings) {
  found = read(values.findings);
  if (!Array.isArray(found)) throw new Error(`${values.findings} must hold a JSON array of findings`);
} else {
  const keyFile = join(dir, 'key.json');
  if (!existsSync(keyFile)) throw new Error(`no key for week ${week}: draw the sample first with npm run grading-sample -- --repo ${repo} --week ${week}`);
  const dataFile = join(ROOT, 'data', 'repos', `${repo}.json`);
  const records = join(ROOT, 'data', 'cache', repo);
  if (!existsSync(dataFile) || !existsSync(records)) throw new Error(`run npm run collect first: ${dataFile} or ${records} is missing`);
  found = weekFindings(
    readdirSync(records).filter((f) => f.startsWith('artifact-')).map((f) => read(join(records, f))).filter(Boolean),
    read(dataFile),
    week,
  );
  const nitsFile = join(dir, 'nits.json');
  const sample = weekSample(found, read(keyFile), existsSync(nitsFile) ? read(nitsFile) : null, { week, seed: values.seed ? Number(values.seed) : week, max: values.max ? Number(values.max) : 15 });
  if (!sample) throw new Error(`the sample does not match ${keyFile} or its nits.json: give the --seed and --max it was drawn with`);
  for (const s of sample) sampleId.set(`${s.pr}|${s.path}|${s.title}`, s.id);
}
const idOf = (f) => f.id ?? sampleId.get(`${f.pr}|${f.path}|${f.title}`) ?? null;
const population = Object.fromEntries([...new Set(found.map((f) => f.severity))].map((s) => [s, found.filter((f) => f.severity === s).length]));

let todo = found;
if (values.ids) {
  const text = readFileSync(values.ids, 'utf8');
  const wanted = new Set(text.trim().startsWith('[') ? JSON.parse(text) : text.split(/\s+/).filter(Boolean));
  todo = todo.filter((f) => wanted.has(idOf(f)) || wanted.has(findingKey(f)));
}
if (override) todo = todo.map((f) => ({ ...f, severity: override === 'important' ? 'Important' : 'Nit' }));

const gh = github((args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }), repo);
const contextOf = async (f) =>
  contextFor(f, { files: f.base && f.head ? gh.compare(f.base, f.head) : null, text: f.head ? gh.fileAt(f.head, f.path) : null, mode: context });

if (dryRun) {
  mkdirSync(dryRun, { recursive: true });
  writeFileSync(join(dryRun, 'system.txt'), SYSTEM + '\n');
  let chars = 0;
  let broken = 0;
  const hits = [];
  for (const [i, f] of todo.entries()) {
    const name = `${String(i + 1).padStart(3, '0')}-${idOf(f) ?? findingKey(f)}.txt`;
    try {
      const text = prompt(f, await contextOf(f));
      writeFileSync(join(dryRun, name), text + '\n');
      chars += text.length + SYSTEM.length;
      const refs = leaks(text);
      if (refs.length) hits.push(`${name}: ${[...new Set(refs)].join(', ')}`);
    } catch (e) {
      broken++;
      console.error(`${name}: no prompt: ${String(e?.message ?? e).split('\n')[0]}`);
    }
  }
  console.log(`${todo.length - broken} prompts in ${dryRun}, ${chars} characters, about ${Math.round(chars / 4)} tokens in all at four characters a token; no model was called`);
  console.log(hits.length ? `pull request references in ${hits.length} prompts:\n${hits.join('\n')}` : 'no pull request references (#123 or /pull/) in any prompt');
  process.exit(broken ? 1 : 0);
}

if (!process.env.ANTHROPIC_FOUNDRY_RESOURCE) throw new Error('set ANTHROPIC_FOUNDRY_RESOURCE to the review Foundry resource, as AZURE_REVIEW_FOUNDRY_RESOURCE in the repository');
let token = null;
const azureADTokenProvider = async () => {
  if (!token || token.until < Date.now()) {
    const value = execFileSync('az', ['account', 'get-access-token', '--scope', 'https://ai.azure.com/.default', '--query', 'accessToken', '-o', 'tsv'], { encoding: 'utf8' }).trim();
    token = { value, until: Date.now() + 30 * 60e3 };
  }
  return token.value;
};
const client = new AnthropicFoundry({ azureADTokenProvider, maxRetries: 10 });

const cacheDir = join(ROOT, 'grading', repo, 'judge-cache');
mkdirSync(cacheDir, { recursive: true });
const cache = {
  get: (k) => readCache(join(cacheDir, `${k}.json`)),
  set: (k, v) => writeFileSync(join(cacheDir, `${k}.json`), JSON.stringify(v, null, 2) + '\n'),
};

const { judged, refused, failed, spent } = await judgeAll(todo, { client, cache, contextOf, model, effort, context, replicate });
for (const x of refused) console.error(`refused: ${x.finding.path} "${x.finding.title}"${x.category ? ` (${x.category})` : ''}`);
for (const x of failed) console.error(`not graded: ${x.finding.path} "${x.finding.title}": ${x.error}`);
if (failed.length > allowFailed) {
  console.error(`${failed.length} of ${todo.length} not graded, ${allowFailed} allowed. Run the command again; graded findings are cached.`);
  process.exit(1);
}

const row = (f) => ({ id: idOf(f), key: findingKey(f), pr: f.pr ?? null, path: f.path, title: f.title, severity: f.severity });
const rows = judged.map((j) => ({ ...row(j), grade: j.grade, reason: j.reason }));
const costUsd = judged.reduce((s, j) => s + (j.cost_usd ?? 0), 0) + refused.reduce((s, x) => s + (x.cost_usd ?? 0), 0);
const result = {
  week: values.findings ? null : week,
  model,
  effort,
  context,
  replicate,
  severity_override: override ?? null,
  cost_usd: costUsd,
  population,
  findings: rows,
  refused: refused.map((x) => ({ ...row(x.finding), category: x.category })),
  missing: failed.map((x) => ({ ...row(x.finding), error: x.error })),
};
const summary = `${rows.length} graded, ${refused.length} refused, ${failed.length} missing, by ${model} (${context} context), USD ${spent.toFixed(2)} spent now, USD ${costUsd.toFixed(2)} in all`;

if (values.out) {
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, JSON.stringify(result, null, 2) + '\n');
  console.log(`${summary}; written to ${values.out}`);
  process.exit(0);
}

mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'judge.json'), JSON.stringify(result, null, 2) + '\n');
const out = join(ROOT, 'inputs', repo, 'grading.json');
mkdirSync(join(ROOT, 'inputs', repo), { recursive: true });
const next = withJudge(existsSync(out) ? read(out) : null, week, rows, { model, costUsd, refused: refused.length, missing: failed.length, population });
writeFileSync(out, JSON.stringify(next, null, 2) + '\n');
for (const x of failed) console.log(`missing from week ${week}: ${x.finding.path} "${x.finding.title}"`);
const c = next.judge.calibration;
const ci = c.binaryKappaCi ? ` (95 % CI ${c.binaryKappaCi[0].toFixed(2)} to ${c.binaryKappaCi[1].toFixed(2)})` : '';
console.log(`${repo} week ${week}: ${summary}`);
console.log(`against the agreed grades: ${c.n} compared, right-or-not kappa ${c.binaryKappa == null ? 'n/a' : c.binaryKappa.toFixed(2)}${ci}, precision judge ${c.judge == null ? 'n/a' : (c.judge * 100).toFixed(0)} % against human ${c.human == null ? 'n/a' : (c.human * 100).toFixed(0)} %`);

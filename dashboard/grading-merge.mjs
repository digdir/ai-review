// Adds one or two graders' grades for a week to inputs/<repo>/grading.json: npm run grading-merge -- --repo digdir/genki --week 3 --graders a.json [b.json --agreed agreed.json]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { intoGrading, mergeWeek, withJudge } from './grading.mjs';

const ROOT = join(import.meta.dirname, '..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { repo: { type: 'string' }, week: { type: 'string' }, graders: { type: 'string', multiple: true }, agreed: { type: 'string' } },
});
const repo = values.repo ?? '';
const week = Number(values.week);
const graderFiles = [...(values.graders ?? []), ...positionals];
if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isInteger(week) || week < 1) throw new Error('usage: --repo owner/name --week N --graders a.json [b.json] [--agreed agreed.json]');

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const keyFile = join(ROOT, 'grading', repo, `week-${week}`, 'key.json');
if (!existsSync(keyFile)) throw new Error(`no key for week ${week}: run npm run grading-sample first`);
const nitsFile = join(ROOT, 'grading', repo, `week-${week}`, 'nits.json');
const requiredFile = join(ROOT, 'grading', repo, 'required.json');
const graded = mergeWeek({ week, key: { ...read(keyFile), ...(existsSync(nitsFile) ? read(nitsFile) : {}) }, graders: graderFiles.map(read), agreed: values.agreed ? read(values.agreed) : [], required: existsSync(requiredFile) ? new Set(read(requiredFile).ids) : null });

const out = join(ROOT, 'inputs', repo, 'grading.json');
mkdirSync(join(ROOT, 'inputs', repo), { recursive: true });
const judgeFile = join(ROOT, 'grading', repo, `week-${week}`, 'judge.json');
const judged = existsSync(judgeFile) ? read(judgeFile) : null;
const merged = intoGrading(existsSync(out) ? read(out) : null, week, graded);
const next = judged ? withJudge(merged, week, judged.findings, { model: judged.model, costUsd: judged.cost_usd, refused: judged.refused?.length ?? 0, missing: judged.missing?.length ?? 0, population: judged.population ?? {} }) : merged;
writeFileSync(out, JSON.stringify(next, null, 2) + '\n');
console.log(`${repo} week ${week}: ${graded.length} grades, ${next.grades.length} in total, agreement ${next.agreement == null ? 'n/a' : next.agreement.toFixed(2)}`);
if (next.assisted) console.log(`graded from a suggestion: ${next.assisted.n}, approved ${next.assisted.approved}, changed ${next.assisted.changed}`);
const c = next.judge?.calibration;
if (c) console.log(`judge against the agreed grades${c.independent === false ? ' (not independent: human grades were LLM-assisted)' : ''}: ${c.n} compared, agreement ${c.agreement == null ? 'n/a' : (c.agreement * 100).toFixed(0)} %, right-or-not kappa ${c.binaryKappa == null ? 'n/a' : c.binaryKappa.toFixed(2)}${c.binaryKappaCi ? ` (95 % CI ${c.binaryKappaCi[0].toFixed(2)} to ${c.binaryKappaCi[1].toFixed(2)})` : ''}, precision judge ${c.judge == null ? 'n/a' : (c.judge * 100).toFixed(0)} % against human ${c.human == null ? 'n/a' : (c.human * 100).toFixed(0)} %`);

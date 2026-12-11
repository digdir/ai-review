import { isMain } from './pulls.mjs';

export const GRADES = ['right_worth', 'right_not_worth', 'wrong', 'unclear'];

export const RUBRIC = [
  ['right_worth', 'The claim holds, and a careful reviewer would want it changed before merge.'],
  ['right_not_worth', 'The claim holds, but changing it is not worth the time: taste, a corner that cannot happen, a cost higher than the gain.'],
  ['wrong', 'The claim does not hold. The code does not do what the finding says, or the rule it cites does not apply.'],
  ['unclear', 'You cannot tell from the diff and the code. Use it rarely.'],
];

export const PRINCIPLE = 'Judge the claim, not the wording. A right finding with a poor suggestion is still right. Severity is not graded; a right Nit is `right_worth` if you would want it fixed.';

export const EXAMPLES = [
  '"This route takes the tenant from the path instead of the verified token": check the route. If it does, `right_worth`.',
  '"Rename this variable for clarity": `right_not_worth` unless the name is actually misleading.',
  '"This test depends on today\'s date": check the test. If it uses a fixed clock, `wrong`.',
];
const WEEK = 7 * 864e5;
const SEVERITY = { important: 'Important', nit: 'Nit', preexisting: 'Pre-existing' };

export function weekBounds(start, week) {
  const from = Date.parse(`${start}T00:00:00Z`) + (week - 1) * WEEK;
  return { from, to: from + WEEK };
}

function random(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(xs, rnd) {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Every finding the review produced in the week, from the run records of both groups, once per pull request, file and title. */
export function weekFindings(records, data, week) {
  const { from, to: weekEnd } = weekBounds(data.config.start, week);
  const to = Math.min(weekEnd, data.config.end ? Date.parse(`${data.config.end}T00:00:00Z`) + 864e5 : Infinity);
  const seen = new Set();
  const out = [];
  for (const r of [...records].sort((a, b) => a.started_at.localeCompare(b.started_at))) {
    const t = Date.parse(r.started_at);
    if (r?.schema !== 'digdir.ai-review.run/v1' || t < from || t >= to || !r.pr_number) continue;
    for (const f of r.findings ?? []) {
      const key = `${r.pr_number}|${f.path}|${f.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        pr: r.pr_number,
        arm: r.arm,
        severity: SEVERITY[f.severity] ?? f.severity,
        category: f.category ?? null,
        title: f.title,
        path: f.path,
        lineStart: f.line_start ?? f.line_end ?? null,
        lineEnd: f.line_end ?? f.line_start ?? null,
        head: r.head_sha,
        base: r.base_sha,
        run: String(r.run_id),
        outcome: r.arm === 'shadow' ? 'silent' : outcomeOf(data, r.pr_number, f),
      });
    }
  }
  return out;
}

function outcomeOf(data, pr, f) {
  const posted = (data.prs.find((p) => p.n === pr)?.findings ?? []).filter(isMain);
  const sev = SEVERITY[f.severity] ?? f.severity;
  const same = posted.filter((x) => x.path === f.path && x.severity === sev);
  const exact = same.filter((x) => x.line != null && x.line === (f.line_end ?? f.line_start));
  const onPath = posted.filter((x) => x.path === f.path);
  const hit = exact.length === 1 ? exact[0] : same.length === 1 ? same[0] : onPath.length === 1 ? onPath[0] : null;
  const shared = new Set(same.map((x) => x.outcome));
  return hit?.outcome ?? (shared.size === 1 ? [...shared][0] : 'unknown');
}

/** Every Important finding plus a seeded random draw of the rest up to `max`, in a random order, with ids G-<week>-NN. */
export function drawSample(findings, { week, seed, max = 15 }) {
  const rnd = random(seed);
  const important = findings.filter((f) => f.severity === 'Important');
  const rest = shuffle(findings.filter((f) => f.severity !== 'Important'), rnd).slice(0, Math.max(0, max - important.length));
  return shuffle([...important, ...rest], rnd).map((f, i) => ({ id: `G-${week}-${String(i + 1).padStart(2, '0')}`, ...f }));
}

const matches = (sample, k) => sample.length === Object.keys(k).length && sample.every((s) => k[s.id]?.pr === s.pr && k[s.id]?.run === s.run && k[s.id]?.severity === s.severity);

/** The sample `key` was drawn as, redrawn from the week's findings, or null when it no longer matches. */
export function redraw(findings, k, { week, seed = week, max = 15 }) {
  const sample = drawSample(findings, { week, seed, max });
  return matches(sample, k) ? sample : null;
}

/** A seeded draw of `n` Nits as a supplement to the sample, numbered on from the `after` ids already drawn. */
export function drawNits(findings, { week, after, n = 5, seed = 1000 + week }) {
  return shuffle(findings.filter((f) => f.severity === 'Nit'), random(seed))
    .slice(0, n)
    .map((f, i) => ({ id: `G-${week}-${String(after + i + 1).padStart(2, '0')}`, ...f }));
}

/** The whole sample of a week, the drawn one and its Nit supplement, or null when either no longer matches its key. */
export function weekSample(findings, k, nits, { week, seed = week, max = 15 }) {
  const sample = redraw(findings, k, { week, seed, max });
  if (!sample) return null;
  if (!nits || !Object.keys(nits).length) return sample;
  const extra = drawNits(findings, { week, after: sample.length, n: Object.keys(nits).length });
  return matches(extra, nits) ? [...sample, ...extra] : null;
}

/** The sample in a seeded order of its own, so the supplement is not at the end. */
export const mixed = (sample, week) => shuffle(sample, random(7919 * week));

/** The protocol minimum: every Nit plus `important` Important findings spread over the weeks by their share, in a seeded order. */
export function pickRequired(sample, { important = 35, seed = 50 } = {}) {
  const rnd = random(seed);
  const imp = sample.filter((f) => f.severity === 'Important');
  const weeks = [...new Set(imp.map((f) => f.week))].sort((a, b) => a - b);
  const exact = weeks.map((w) => (important * imp.filter((f) => f.week === w).length) / imp.length);
  const quota = exact.map(Math.floor);
  const order = weeks.map((_, i) => i).sort((a, b) => exact[b] - quota[b] - (exact[a] - quota[a]) || a - b);
  for (let i = 0; quota.reduce((x, y) => x + y, 0) < Math.min(important, imp.length); i++) quota[order[i % order.length]]++;
  const picked = weeks.flatMap((w, i) => shuffle(imp.filter((f) => f.week === w), rnd).slice(0, quota[i]));
  return shuffle([...sample.filter((f) => f.severity === 'Nit'), ...picked], rnd).map((f) => f.id);
}

const lines = (f) => (f.lineStart == null ? '' : f.lineEnd && f.lineEnd !== f.lineStart ? `#L${f.lineStart}-L${f.lineEnd}` : `#L${f.lineStart}`);
export const where = (f) => `${f.path}${f.lineStart != null ? `:${f.lineStart}${f.lineEnd && f.lineEnd !== f.lineStart ? `-${f.lineEnd}` : ''}` : ''}`;

export const links = (f, repo) => ({
  change: f.head && f.base ? `https://github.com/${repo}/compare/${f.base}...${f.head}` : null,
  file: f.head ? `https://github.com/${repo}/blob/${f.head}/${f.path}${lines(f)}` : null,
});

/** The sheet a grader reads: the claim and the code at the time, never the group, the outcome or the thread. */
export function sheet(sample, { repo, week }) {
  const out = [
    `# Grading, ${repo}, week ${week}`,
    '',
    'Grade each finding from the claim and the change alone. Do not open the pull request or its threads.',
    '',
    ...RUBRIC.map(([g, when]) => `- \`${g}\`: ${when}`),
    '',
    PRINCIPLE,
    '',
    'Examples from genki:',
    '',
    ...EXAMPLES.map((e) => `- ${e}`),
    '',
    'Write your grades in a copy of `grades-template.json`.',
    '',
  ];
  for (const f of sample) {
    out.push(`## ${f.id}`, '', `**${f.severity}**${f.category ? `, ${f.category}` : ''}: ${f.title}`, '', `- Where: \`${where(f)}\``);
    const l = links(f, repo);
    if (l.change) out.push(`- The change: ${l.change}`);
    if (l.file) out.push(`- The file at the time: ${l.file}`);
    out.push('');
  }
  return out.join('\n');
}

export const key = (sample) => Object.fromEntries(sample.map((f) => [f.id, { pr: f.pr, arm: f.arm, outcome: f.outcome, severity: f.severity, category: f.category, run: f.run }]));
export const template = (sample) => sample.map((f) => ({ id: f.id, grade: '' }));

/** Cohen's kappa for two graders over the same items, null when there is nothing to compare. */
export function kappa(pairs, cats = GRADES) {
  if (!pairs.length) return null;
  const n = pairs.length;
  const po = pairs.filter(([a, b]) => a === b).length / n;
  const pe = cats.reduce((s, g) => s + (pairs.filter(([a]) => a === g).length / n) * (pairs.filter(([, b]) => b === g).length / n), 0);
  return pe === 1 ? 1 : (po - pe) / (1 - pe);
}

/** Joins one grader's sheet, or two graders' using the agreed grade where they differ, into graded findings for a week; with `required`, other ids count only where graded. */
export function mergeWeek({ week, key: k, graders, agreed = [], required = null }) {
  if (graders.length !== 1 && graders.length !== 2) throw new Error('give one or two graders');
  const maps = graders.map((list) => new Map(list.map((g) => [g.id, g.grade])));
  const ids = Object.keys(k).filter((id) => !required || required.has(id) || maps.every((m) => GRADES.includes(m.get(id))));
  maps.forEach((m, i) => {
    const missing = ids.filter((id) => !GRADES.includes(m.get(id)));
    if (missing.length) throw new Error(`grader ${i + 1}: no valid grade for ${missing.join(', ')}`);
  });
  const [a, b = a] = maps;
  const settled = new Map(agreed.map((g) => [g.id, g.grade]));
  const open = ids.filter((id) => a.get(id) !== b.get(id) && !GRADES.includes(settled.get(id)));
  if (open.length) throw new Error(`the graders differ and no agreed grade is given for ${open.join(', ')}`);
  const rows = graders.length === 1 ? new Map(graders[0].map((g) => [g.id, g])) : new Map();
  return ids.map((id) => {
    const grade = a.get(id) === b.get(id) ? a.get(id) : settled.get(id);
    const row = rows.get(id);
    const suggested = row?.assisted ? [row.suggested].flat().filter((g) => GRADES.includes(g)) : [];
    return {
      id,
      week,
      severity: k[id].severity,
      arm: k[id].arm,
      grade,
      graders: graders.length === 2 ? [a.get(id), b.get(id)] : [a.get(id)],
      ...(suggested.length ? { assisted: true, suggested: suggested.length === 1 ? suggested[0] : suggested, changed: !suggested.includes(grade) } : {}),
    };
  });
}

/** How many graded findings were graded from a suggestion, and how many of those the human changed; null when none was. */
export function assistance(grades) {
  const assisted = grades.filter((g) => g.assisted);
  return assisted.length ? { n: assisted.length, approved: assisted.filter((g) => !g.changed).length, changed: assisted.filter((g) => g.changed).length } : null;
}

/** Puts a week's grades into the grading file, replacing that week if it was there, and recomputes the agreement. */
export function intoGrading(existing, week, graded) {
  const grades = [...(existing?.grades ?? []).filter((g) => g.week !== week), ...graded].sort((x, y) => (x.week ?? 0) - (y.week ?? 0) || String(x.id).localeCompare(String(y.id)));
  const pairs = grades.filter((g) => g.graders?.length === 2).map((g) => g.graders);
  const next = { ...(existing ?? {}), grades, followup: existing?.followup ?? [], agreement: kappa(pairs), assisted: assistance(grades) };
  return next.judge ? { ...next, judge: { ...next.judge, calibration: calibrate(grades) } } : next;
}

const precision = (gs) => (gs.length ? gs.filter((g) => g === 'right_worth').length / gs.length : null);
const share = (pairs, pick) => (pairs.length ? pairs.filter(pick).length / pairs.length : null);
const binary = (pairs) => kappa(pairs.map(([a, b]) => [a === 'right_worth', b === 'right_worth']), [true, false]);

/** A seeded percentile bootstrap 95 % interval for the right-or-not kappa, null under two pairs. */
export function bootstrapKappa(pairs, { rounds = 2000, seed = 1 } = {}) {
  if (pairs.length < 2) return null;
  const rnd = random(seed);
  const ks = [];
  for (let i = 0; i < rounds; i++) ks.push(binary(pairs.map(() => pairs[Math.floor(rnd() * pairs.length)])));
  ks.sort((a, b) => a - b);
  return [ks[Math.floor(0.025 * (rounds - 1))], ks[Math.ceil(0.975 * (rounds - 1))]];
}

/** The judge against the agreed human grade on every sampled finding both have graded. */
export function calibrate(grades) {
  const both = grades.filter((g) => GRADES.includes(g.grade) && GRADES.includes(g.judge));
  const pairs = both.map((g) => [g.grade, g.judge]);
  const confusion = Object.fromEntries(GRADES.map((h) => [h, Object.fromEntries(GRADES.map((j) => [j, pairs.filter(([a, b]) => a === h && b === j).length]))]));
  const bySeverity = Object.fromEntries(
    [...new Set(both.map((g) => g.severity))].map((s) => {
      const ps = both.filter((g) => g.severity === s).map((g) => [g.grade, g.judge]);
      return [s, { n: ps.length, agreement: share(ps, ([a, b]) => a === b), human: precision(ps.map(([a]) => a)), judge: precision(ps.map(([, b]) => b)) }];
    }),
  );
  return {
    n: pairs.length,
    independent: !both.some((g) => g.assisted),
    agreement: share(pairs, ([a, b]) => a === b),
    kappa: kappa(pairs),
    binaryKappa: binary(pairs),
    binaryKappaCi: bootstrapKappa(pairs),
    human: precision(pairs.map(([a]) => a)),
    judge: precision(pairs.map(([, b]) => b)),
    unclear: { human: share(pairs, ([a]) => a === 'unclear'), judge: share(pairs, ([, b]) => b === 'unclear') },
    bySeverity,
    confusion,
  };
}

const counts = (rows) => Object.fromEntries(GRADES.map((g) => [g, rows.filter((j) => j.grade === g).length]));

/** Puts the judge's grades for a week into the grading file: counts for every finding by severity, and its grade on each sampled id. */
export function withJudge(existing, week, judged, { model, costUsd = null, refused = 0, missing = 0, population = {} }) {
  const bySample = new Map(judged.filter((j) => j.id).map((j) => [j.id, j.grade]));
  const grades = (existing?.grades ?? []).map((g) => (g.week === week && bySample.has(g.id) ? { ...g, judge: bySample.get(g.id) } : g));
  const severities = [...new Set([...Object.keys(population), ...judged.map((j) => j.severity).filter(Boolean)])].sort();
  const bySeverity = Object.fromEntries(
    severities.map((s) => {
      const rows = judged.filter((j) => j.severity === s);
      return [s, { findings: population[s] ?? rows.length, n: rows.length, ...counts(rows) }];
    }),
  );
  const entry = { week, model, n: judged.length, ...counts(judged), refused, missing, cost_usd: costUsd, bySeverity };
  const weeks = [...(existing?.judge?.weeks ?? []).filter((w) => w.week !== week), entry].sort((a, b) => a.week - b.week);
  return { ...(existing ?? {}), grades, followup: existing?.followup ?? [], judge: { weeks, calibration: calibrate(grades) } };
}

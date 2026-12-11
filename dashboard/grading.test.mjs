import { describe, expect, it } from 'vitest';
import { calibrate, drawNits, drawSample, intoGrading, kappa, key, mergeWeek, mixed, redraw, sheet, template, weekFindings, weekSample, withJudge } from './grading.mjs';

const data = {
  config: { repo: 'digdir/genki', start: '2026-11-09' },
  prs: [{ n: 430, findings: [{ path: 'a.ts', line: 12, severity: 'Important', outcome: 'fixed' }] }],
};
const record = (pr, arm, startedAt, findings, run = `r${pr}`) => ({
  schema: 'digdir.ai-review.run/v1', pr_number: pr, arm, started_at: startedAt, run_id: run, head_sha: `h${pr}`, base_sha: `b${pr}`, findings,
});
const f = (title, severity = 'nit', path = 'a.ts', line = 12) => ({ severity, title, path, line_start: line, line_end: line, category: 'correctness' });

describe('findings for a week', () => {
  it('takes findings from both groups in the week and maps the outcome of posted ones', () => {
    const found = weekFindings(
      [
        record(430, 'treated', '2026-11-24T09:00:00Z', [f('Tenant check missing', 'important')]),
        record(431, 'shadow', '2026-11-25T09:00:00Z', [f('Name is unclear')]),
        record(432, 'treated', '2026-11-17T09:00:00Z', [f('Last week')]),
      ],
      data,
      3,
    );
    expect(found.map((x) => [x.pr, x.arm, x.severity, x.outcome])).toEqual([
      [430, 'treated', 'Important', 'fixed'],
      [431, 'shadow', 'Nit', 'silent'],
    ]);
  });

  it('takes the outcome of several matching posted findings when they all agree, and says unknown when they do not', () => {
    const many = (outcomes) => ({ ...data, prs: [{ n: 430, findings: outcomes.map((outcome) => ({ path: 'a.ts', line: null, severity: 'Nit', outcome })) }] });
    const rs = [record(430, 'treated', '2026-11-24T09:00:00Z', [f('One')])];
    expect(weekFindings(rs, many(['fixed', 'fixed']), 3)[0].outcome).toBe('fixed');
    expect(weekFindings(rs, many(['fixed', 'open']), 3)[0].outcome).toBe('unknown');
  });

  it('a cross-model thread does not decide the outcome of a graded finding', () => {
    const rs = [record(430, 'treated', '2026-11-24T09:00:00Z', [f('One')])];
    const both = { ...data, prs: [{ n: 430, findings: [{ path: 'a.ts', line: null, severity: 'Nit', outcome: 'fixed' }, { path: 'a.ts', line: null, severity: 'Nit', outcome: 'open', reviewer: 'cross-model' }] }] };
    expect(weekFindings(rs, both, 3)[0].outcome).toBe('fixed');
  });

  it('counts a finding repeated by a second review of the same pull request once', () => {
    const rs = [record(430, 'treated', '2026-11-24T09:00:00Z', [f('Same')], 'r1'), record(430, 'treated', '2026-11-25T09:00:00Z', [f('Same')], 'r2')];
    expect(weekFindings(rs, data, 3).map((x) => x.run)).toEqual(['r1']);
  });
});

describe('the sample', () => {
  const findings = Array.from({ length: 30 }, (_, i) => ({ pr: 400 + i, severity: i < 4 ? 'Important' : 'Nit', title: `t${i}`, path: 'a.ts', arm: 'treated' }));

  it('keeps every Important finding and fills up to the maximum with others', () => {
    const s = drawSample(findings, { week: 3, seed: 7, max: 15 });
    expect(s).toHaveLength(15);
    expect(s.filter((x) => x.severity === 'Important')).toHaveLength(4);
  });

  it('draws the same sample for the same seed and numbers the ids by week', () => {
    const a = drawSample(findings, { week: 3, seed: 7 });
    expect(drawSample(findings, { week: 3, seed: 7 })).toEqual(a);
    expect(a[0].id).toBe('G-3-01');
    expect(drawSample(findings, { week: 3, seed: 8 }).map((x) => x.pr)).not.toEqual(a.map((x) => x.pr));
  });
});

describe('the Nit supplement', () => {
  const findings = Array.from({ length: 40 }, (_, i) => ({ pr: 400 + i, run: `r${i}`, severity: i < 20 ? 'Important' : i < 38 ? 'Nit' : 'Pre-existing', title: `t${i}`, path: 'a.ts', arm: 'treated' }));
  const drawn = drawSample(findings, { week: 3, seed: 3 });

  it('draws the same Nits for the same week, numbered on from the drawn sample', () => {
    const a = drawNits(findings, { week: 3, after: drawn.length });
    expect(drawNits(findings, { week: 3, after: drawn.length })).toEqual(a);
    expect(a.map((x) => x.severity)).toEqual(['Nit', 'Nit', 'Nit', 'Nit', 'Nit']);
    expect(a.map((x) => x.id)).toEqual(['G-3-21', 'G-3-22', 'G-3-23', 'G-3-24', 'G-3-25']);
    expect(drawNits(findings, { week: 4, after: drawn.length }).map((x) => x.pr)).not.toEqual(a.map((x) => x.pr));
  });

  it('leaves the drawn sample and its key as they were', () => {
    const k = key(drawn);
    const nits = key(drawNits(findings, { week: 3, after: drawn.length }));
    const all = weekSample(findings, k, nits, { week: 3 });
    expect(all.slice(0, drawn.length)).toEqual(redraw(findings, k, { week: 3 }));
    expect(all).toHaveLength(25);
    expect(weekSample(findings, k, null, { week: 3 })).toEqual(drawn);
  });

  it('refuses a supplement whose findings changed', () => {
    const k = key(drawn);
    const nits = key(drawNits(findings, { week: 3, after: drawn.length }));
    const id = Object.keys(nits)[0];
    expect(weekSample(findings, k, { ...nits, [id]: { ...nits[id], pr: 1 } }, { week: 3 })).toBeNull();
  });

  it('mixes the supplement into the sample in a seeded order', () => {
    const all = [...drawn, ...drawNits(findings, { week: 3, after: drawn.length })];
    const order = mixed(all, 3).map((x) => x.id);
    expect(mixed(all, 3).map((x) => x.id)).toEqual(order);
    expect(order.slice(-5)).not.toEqual(['G-3-21', 'G-3-22', 'G-3-23', 'G-3-24', 'G-3-25']);
  });

  it('merges the Nit grades with the drawn ones under their severity', () => {
    const k = key(drawn);
    const nits = key(drawNits(findings, { week: 3, after: drawn.length }));
    const grades = Object.keys({ ...k, ...nits }).map((id) => ({ id, grade: 'wrong' }));
    const graded = mergeWeek({ week: 3, key: { ...k, ...nits }, graders: [grades] });
    expect(graded).toHaveLength(25);
    expect(graded.filter((g) => g.severity === 'Nit').map((g) => g.id)).toEqual(Object.keys(nits));
  });
});

describe('the end of the experiment', () => {
  it('leaves out runs after the end date, so a later collect keeps the last week', () => {
    const rs = [record(430, 'treated', '2026-11-24T22:00:00Z', [f('In')]), record(431, 'treated', '2026-11-25T09:00:00Z', [f('After')])];
    expect(weekFindings(rs, { ...data, config: { ...data.config, end: '2026-11-24' } }, 3).map((x) => x.title)).toEqual(['In']);
    expect(weekFindings(rs, data, 3)).toHaveLength(2);
  });
});

describe('the sheet', () => {
  const [one] = drawSample(
    [{ pr: 431, arm: 'shadow', outcome: 'silent', severity: 'Nit', category: 'docs', title: 'Name is unclear', path: 'a.ts', lineStart: 3, lineEnd: 5, head: 'h1', base: 'b1', run: 'r1' }],
    { week: 3, seed: 1 },
  );

  it('shows the claim, the change at the time and the file, never the group, outcome or pull request', () => {
    const text = sheet([one], { repo: 'digdir/genki', week: 3 });
    expect(text).toContain('**Nit**, docs: Name is unclear');
    expect(text).toContain('https://github.com/digdir/genki/compare/b1...h1');
    expect(text).toContain('https://github.com/digdir/genki/blob/h1/a.ts#L3-L5');
    expect(text).not.toMatch(/shadow|silent|\/pull\/|431/);
  });

  it('keeps the group and outcome in the key and leaves the template blank', () => {
    expect(key([one])).toEqual({ 'G-3-01': { pr: 431, arm: 'shadow', outcome: 'silent', severity: 'Nit', category: 'docs', run: 'r1' } });
    expect(template([one])).toEqual([{ id: 'G-3-01', grade: '' }]);
  });
});

describe('merging grades', () => {
  const k = { 'G-3-01': { severity: 'Important', arm: 'treated' }, 'G-3-02': { severity: 'Nit', arm: 'shadow' } };
  const a = [{ id: 'G-3-01', grade: 'right_worth' }, { id: 'G-3-02', grade: 'wrong' }];
  const b = [{ id: 'G-3-01', grade: 'right_worth' }, { id: 'G-3-02', grade: 'unclear' }];

  it('gives kappa 1 for full agreement and 0 for agreement no better than chance', () => {
    expect(kappa([['wrong', 'wrong'], ['right_worth', 'right_worth']])).toBe(1);
    expect(kappa([['wrong', 'wrong'], ['wrong', 'right_worth'], ['right_worth', 'wrong'], ['right_worth', 'right_worth']])).toBe(0);
  });

  it('refuses to merge while the graders differ without an agreed grade, naming the findings', () => {
    expect(() => mergeWeek({ week: 3, key: k, graders: [a, b] })).toThrow('G-3-02');
  });

  it('refuses a grader sheet with a missing or unknown grade', () => {
    expect(() => mergeWeek({ week: 3, key: k, graders: [a, [{ id: 'G-3-01', grade: 'maybe' }]] })).toThrow('grader 2: no valid grade for G-3-01, G-3-02');
  });

  it('uses the agreed grade where the graders differ and keeps both raw grades', () => {
    const graded = mergeWeek({ week: 3, key: k, graders: [a, b], agreed: [{ id: 'G-3-02', grade: 'wrong' }] });
    expect(graded[1]).toEqual({ id: 'G-3-02', week: 3, severity: 'Nit', arm: 'shadow', grade: 'wrong', graders: ['wrong', 'unclear'] });
  });

  it('replaces a week that is merged again instead of adding it twice, and keeps the follow-up checks', () => {
    const graded = mergeWeek({ week: 3, key: k, graders: [a, a] });
    const once = intoGrading({ grades: [], followup: [{ correct: true }] }, 3, graded);
    const twice = intoGrading(once, 3, graded);
    expect(twice.grades).toHaveLength(2);
    expect(twice.followup).toEqual([{ correct: true }]);
    expect(twice.agreement).toBe(1);
  });
});

describe('calibrating the judge', () => {
  const human = [
    { id: 'G-3-01', week: 3, severity: 'Important', arm: 'treated', grade: 'right_worth', graders: ['right_worth', 'right_worth'] },
    { id: 'G-3-02', week: 3, severity: 'Nit', arm: 'shadow', grade: 'wrong', graders: ['wrong', 'wrong'] },
  ];
  const judged = [
    { id: 'G-3-01', grade: 'right_worth' },
    { id: 'G-3-02', grade: 'right_worth' },
    { id: null, grade: 'right_not_worth' },
    { id: null, grade: 'right_worth' },
  ];

  it('compares the judge with the agreed grade only where both have graded', () => {
    const c = calibrate([...human.map((g, i) => ({ ...g, judge: judged[i].grade })), { id: 'G-4-01', week: 4, grade: 'wrong' }]);
    expect(c).toMatchObject({ n: 2, agreement: 0.5, human: 0.5, judge: 1 });
    expect(c.confusion.wrong.right_worth).toBe(1);
    expect(c.confusion.right_worth.right_worth).toBe(1);
    expect(c.bySeverity).toEqual({ Important: { n: 1, agreement: 1, human: 1, judge: 1 }, Nit: { n: 1, agreement: 0, human: 0, judge: 1 } });
    expect(c.unclear).toEqual({ human: 0, judge: 0 });
  });

  it('gives a right-or-not kappa with a seeded bootstrap interval around it', () => {
    const grades = Array.from({ length: 40 }, (_, i) => ({ grade: i % 2 ? 'right_worth' : 'wrong', judge: i % 2 || i % 8 === 0 ? 'right_worth' : 'right_not_worth', severity: 'Nit' }));
    const c = calibrate(grades);
    expect(c.binaryKappa).toBeCloseTo(0.75);
    const [lo, hi] = c.binaryKappaCi;
    expect(lo).toBeLessThan(c.binaryKappa);
    expect(hi).toBeGreaterThan(c.binaryKappa);
    expect(calibrate(grades).binaryKappaCi).toEqual(c.binaryKappaCi);
    expect(calibrate([]).binaryKappaCi).toBeNull();
  });

  it('counts every judged finding for the week and puts the judge grade on the sampled ids', () => {
    const rows = judged.map((j, i) => ({ ...j, severity: i ? 'Nit' : 'Important' }));
    const g = withJudge({ grades: human, followup: [], agreement: 1 }, 3, rows, { model: 'claude-opus-5-5', costUsd: 0.4, refused: 1, missing: 2, population: { Important: 1, Nit: 6 } });
    expect(g.judge.weeks).toEqual([
      {
        week: 3, model: 'claude-opus-5-5', n: 4, right_worth: 3, right_not_worth: 1, wrong: 0, unclear: 0, refused: 1, missing: 2, cost_usd: 0.4,
        bySeverity: {
          Important: { findings: 1, n: 1, right_worth: 1, right_not_worth: 0, wrong: 0, unclear: 0 },
          Nit: { findings: 6, n: 3, right_worth: 2, right_not_worth: 1, wrong: 0, unclear: 0 },
        },
      },
    ]);
    expect(g.grades.map((x) => x.judge)).toEqual(['right_worth', 'right_worth']);
    expect(g.judge.calibration.n).toBe(2);
    expect(g.agreement).toBe(1);
  });

  it('replaces a week judged again and keeps the judge when the human grades are merged after it', () => {
    const first = withJudge(null, 3, judged, { model: 'm' });
    expect(withJudge(first, 3, judged, { model: 'm' }).judge.weeks).toHaveLength(1);
    expect(first.judge.calibration.n).toBe(0);
    const merged = intoGrading(first, 3, human);
    expect(merged.judge.weeks).toHaveLength(1);
    expect(withJudge(merged, 3, judged, { model: 'm' }).judge.calibration.n).toBe(2);
  });

  it('writes no group, outcome or pull request into the weekly judge counts', () => {
    const g = withJudge(null, 3, [{ id: null, pr: 431, arm: 'shadow', outcome: 'silent', grade: 'wrong' }], { model: 'm' });
    expect(JSON.stringify(g.judge.weeks)).not.toMatch(/shadow|silent|431/);
  });
});

import { describe, expect, it } from 'vitest';
import { calibrate, intoGrading, mergeWeek, pickRequired, withJudge } from './grading.mjs';
import { blind, changeOf, description, hunksFor, item, page, storageKey, suggestionsFor } from './grading-page.mjs';

const patch = ['@@ -1,3 +1,4 @@', ' a', '+b', ' c', ' d', '@@ -40,2 +41,3 @@', ' x', '+y', ' z'].join('\n');
const finding = {
  id: 'G-3-01', week: 3, pr: 431, arm: 'shadow', outcome: 'silent', run: 'r431', severity: 'Nit', category: 'docs', title: 'Off by one',
  path: 'src/a.ts', lineStart: 42, lineEnd: 42, base: 'b1', head: 'h1',
};
const embedded = (html) => JSON.parse(/<script id="data" type="application\/json">(.*?)<\/script>/s.exec(html)[1]);

describe('the grading page', () => {
  it('carries a script that parses', () => {
    const html = page({ repo: 'digdir/genki', sections: [{ title: 'Week 3', items: [] }] });
    const js = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
    expect(() => new Function(js)).not.toThrow();
  });

  it('keeps only the hunks that cover the finding lines', () => {
    expect(hunksFor(patch, 42, 42)).toBe(['@@ -40,2 +41,3 @@', ' x', '+y', ' z'].join('\n'));
    expect(hunksFor(patch, 20, 20)).toBeNull();
    expect(hunksFor(null, 1, 1)).toBeNull();
  });

  it('shows the sheet fields and the code, never the pull request, group, outcome or run', () => {
    const shown = item(finding, { repo: 'digdir/genki', patch, text: 'line\n' });
    expect(Object.keys(shown).sort()).toEqual(['category', 'change', 'cx', 'file', 'hunk', 'id', 'lineEnd', 'lineStart', 'patch', 'severity', 'text', 'title', 'week', 'where']);
    expect(shown).toMatchObject({ where: 'src/a.ts:42', change: 'https://github.com/digdir/genki/compare/b1...h1', file: 'https://github.com/digdir/genki/blob/h1/src/a.ts#L42' });
    const html = page({ repo: 'digdir/genki', sections: [{ title: 'Week 3', items: [shown] }] });
    expect(html).not.toMatch(/shadow|silent|431|treated|r431/);
  });

  it('puts the required weeks before the optional ones and escapes code that closes the script', () => {
    const one = item({ ...finding, title: '</script><b>' }, { repo: 'digdir/genki' });
    const two = item({ ...finding, id: 'G-1-01', week: 1 }, { repo: 'digdir/genki' });
    const html = page({ repo: 'digdir/genki', sections: [{ title: 'Weeks 3, 4 and 5', items: [one] }, { title: 'Weeks 1 and 2, optional', optional: true, items: [two] }] });
    const { items } = embedded(html);
    expect(items.map((i) => [i.id, i.optional])).toEqual([['G-3-01', false], ['G-1-01', true]]);
    expect(items[0].title).toBe('</script><b>');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
  });
});

describe('merging one grader against the judge', () => {
  const k = { 'G-3-01': { severity: 'Important', arm: 'treated' }, 'G-3-02': { severity: 'Nit', arm: 'shadow' } };

  it('merges the page export, ignoring notes and the ids of other weeks', () => {
    const exported = [{ id: 'G-3-01', grade: 'right_worth', note: 'checked the route' }, { id: 'G-3-02', grade: 'wrong' }, { id: 'G-1-01', grade: '' }];
    expect(mergeWeek({ week: 3, key: k, graders: [exported] })).toEqual([
      { id: 'G-3-01', week: 3, severity: 'Important', arm: 'treated', grade: 'right_worth', graders: ['right_worth'] },
      { id: 'G-3-02', week: 3, severity: 'Nit', arm: 'shadow', grade: 'wrong', graders: ['wrong'] },
    ]);
  });

  it('refuses a single sheet with an ungraded finding of the week', () => {
    expect(() => mergeWeek({ week: 3, key: k, graders: [[{ id: 'G-3-01', grade: 'wrong' }]] })).toThrow('grader 1: no valid grade for G-3-02');
  });

  it('reports no agreement between graders and compares the human with the judge instead', () => {
    const graded = mergeWeek({ week: 3, key: k, graders: [[{ id: 'G-3-01', grade: 'right_worth' }, { id: 'G-3-02', grade: 'wrong' }]] });
    const rows = [{ id: 'G-3-01', grade: 'right_worth', severity: 'Important' }, { id: 'G-3-02', grade: 'right_worth', severity: 'Nit' }];
    const merged = withJudge(intoGrading(null, 3, graded), 3, rows, { model: 'm' });
    expect(merged.agreement).toBeNull();
    expect(merged.judge.calibration).toMatchObject({ n: 2, agreement: 0.5, human: 0.5, judge: 1 });
  });

  it('refuses three graders', () => {
    expect(() => mergeWeek({ week: 3, key: k, graders: [[], [], []] })).toThrow('one or two graders');
  });
});

describe('the protocol minimum', () => {
  const sample = [
    ...[[3, 27], [4, 48], [5, 29]].flatMap(([w, n]) => Array.from({ length: n }, (_, i) => ({ id: `G-${w}-${String(i + 1).padStart(2, '0')}`, week: w, severity: 'Important' }))),
    ...[3, 4, 5].flatMap((w) => Array.from({ length: 5 }, (_, i) => ({ id: `G-${w}-N${i}`, week: w, severity: 'Nit' }))),
  ];

  it('takes every Nit and 35 Important findings spread over the weeks by their share, the same each time', () => {
    const ids = pickRequired(sample);
    expect(pickRequired(sample)).toEqual(ids);
    expect(ids).toHaveLength(50);
    expect(new Set(ids).size).toBe(50);
    expect(ids.filter((id) => id.includes('N'))).toHaveLength(15);
    expect([3, 4, 5].map((w) => ids.filter((id) => id.startsWith(`G-${w}-`) && !id.includes('N')).length)).toEqual([9, 16, 10]);
    expect(pickRequired(sample, { seed: 51 })).not.toEqual(ids);
  });

  it('keeps grades saved under the earlier order when the sections move', () => {
    const a = item({ ...finding, id: 'G-3-01' }, { repo: 'digdir/genki' });
    const b = item({ ...finding, id: 'G-3-02' }, { repo: 'digdir/genki' });
    const html = page({ repo: 'digdir/genki', sections: [{ title: 'Required (1)', items: [b] }, { title: 'Rest', optional: true, items: [a] }], storeAs: ['G-3-01', 'G-3-02'] });
    expect(embedded(html).store).toBe(storageKey('digdir/genki', ['G-3-01', 'G-3-02']));
    expect(storageKey('digdir/genki', ['G-3-01', 'G-3-02'])).not.toBe(storageKey('digdir/genki', ['G-3-02', 'G-3-01']));
    expect(html).toContain('Cannot tell within about two minutes');
  });

  it('merges only the graded findings when the required ones are all graded', () => {
    const k = { 'G-3-01': { severity: 'Important', arm: 'treated' }, 'G-3-02': { severity: 'Important', arm: 'shadow' }, 'G-3-28': { severity: 'Nit', arm: 'treated' } };
    const sheet = [{ id: 'G-3-01', grade: 'wrong' }, { id: 'G-3-02', grade: '' }, { id: 'G-3-28', grade: 'right_worth' }];
    expect(mergeWeek({ week: 3, key: k, graders: [sheet], required: new Set(['G-3-28']) }).map((g) => g.id)).toEqual(['G-3-01', 'G-3-28']);
    expect(() => mergeWeek({ week: 3, key: k, graders: [sheet], required: new Set(['G-3-02']) })).toThrow('grader 1: no valid grade for G-3-02');
    expect(() => mergeWeek({ week: 3, key: k, graders: [sheet] })).toThrow('G-3-02');
  });
});

describe('the pull request context', () => {
  it('removes references to the finding\'s own pull request and keeps others', () => {
    expect(blind('Fixes #431, see #4310, #43 and https://github.com/digdir/genki/pull/431/files', 431)).toBe('Fixes #\u2026, see #4310, #43 and https://github.com/digdir/genki/pull/\u2026/files');
  });

  it('drops comments and paragraphs about the review from the description', () => {
    const body = 'Adds a preview of the theme.\n\n<!-- template -->\nAddressed the review comments.\n\nSee https://github.com/digdir/genki/pull/431#discussion_r1\n\nClaude found nothing.\n\nCloses #431 after #12.';
    expect(description(body, 431)).toBe('Adds a preview of the theme.\n\nCloses #\u2026 after #12.');
    expect(description('Addressed the findings.', 431)).toBeNull();
  });

  it('puts the title, description and every file of the change on the page without the own number', () => {
    const cx = changeOf({ pr: 431, title: 'Tenant check (#431)', body: 'Part of #431 and #12.', files: [{ filename: 'src/a.ts', status: 'modified', additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n+// #431' }, { filename: 'b.md', patch: null }] });
    expect(cx.files.map((x) => [x.name, x.status, x.patch])).toEqual([['src/a.ts', 'modified', '@@ -1 +1 @@\n+// #\u2026'], ['b.md', 'modified', null]]);
    const shown = item({ ...finding, pr: 431 }, { repo: 'digdir/genki', patch: '@@ -40,2 +41,3 @@\n+see #431', text: '#431\n', cx: 0 });
    const html = page({ repo: 'digdir/genki', sections: [{ title: 'Required (1)', items: [shown] }], changes: [cx] });
    expect(html).not.toMatch(/431|shadow|silent/);
    expect(embedded(html).changes[0]).toMatchObject({ title: 'Tenant check (#\u2026)', body: 'Part of #\u2026 and #12.' });
  });
});

describe('LLM-assisted grading', () => {
  const k = { 'G-3-01': { severity: 'Important', arm: 'treated' }, 'G-3-02': { severity: 'Nit', arm: 'shadow' }, 'G-3-03': { severity: 'Nit', arm: 'treated' } };
  const exported = [
    { id: 'G-3-01', grade: 'right_worth', suggested: 'right_worth', assisted: true },
    { id: 'G-3-02', grade: 'wrong', suggested: 'right_worth', note: 'the clock is fixed', assisted: true },
    { id: 'G-3-03', grade: 'unclear', suggested: 'wrong' },
  ];

  it('reads two suggestion files by id, keeps only the shown fields and blinds the own pull request', () => {
    const one = [{ id: 'G-3-01', grade: 'wrong', confidence: 0.8, claim: 'Fixed in #431', reasoning: 'r', evidence: [{ url: 'https://github.com/digdir/genki/pull/431', quote: 'q', point: 'p' }], outcome: 'silent' }];
    const two = [{ id: 'G-3-01', grade: 'wrong', confidence: 'high', claim: 'c', reasoning: 'r2', evidence: [] }];
    const got = suggestionsFor([one, two], () => 431).get('G-3-01');
    expect(got).toHaveLength(2);
    expect(Object.keys(got[0]).sort()).toEqual(['claim', 'confidence', 'evidence', 'grade', 'reasoning']);
    expect(got[0].claim).toBe('Fixed in #\u2026');
    expect(got[0].evidence[0].url).toBe('https://github.com/digdir/genki/pull/\u2026');
    expect(() => suggestionsFor([[{ id: 'G-3-01', grade: 'maybe' }]])).toThrow('grade must be one of');
  });

  it('keeps on each grade whether it came from a suggestion and whether the human changed it', () => {
    const graded = mergeWeek({ week: 3, key: k, graders: [exported] });
    expect(graded.map((g) => [g.id, g.assisted ?? false, g.changed ?? null])).toEqual([['G-3-01', true, false], ['G-3-02', true, true], ['G-3-03', false, null]]);
    expect(intoGrading(null, 3, graded).assisted).toEqual({ n: 2, approved: 1, changed: 1 });
  });

  it('marks the judge comparison as not independent when a compared grade was assisted', () => {
    const graded = mergeWeek({ week: 3, key: k, graders: [exported] });
    expect(calibrate(graded.map((g) => ({ ...g, judge: 'wrong' }))).independent).toBe(false);
    expect(calibrate(graded.filter((g) => !g.assisted).map((g) => ({ ...g, judge: 'wrong' }))).independent).toBe(true);
  });

  it('shows the suggestion only on the page items that carry one', () => {
    const shown = { ...item(finding, { repo: 'digdir/genki' }), suggested: [{ grade: 'wrong', confidence: 1, claim: 'c', reasoning: 'r', evidence: [] }] };
    const html = page({ repo: 'digdir/genki', sections: [{ title: 'Required (1)', items: [shown] }] });
    expect(embedded(html).items[0].suggested[0].grade).toBe('wrong');
    expect(html).toContain('function approve()');
  });
});

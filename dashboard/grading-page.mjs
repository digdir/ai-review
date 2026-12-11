import { EXAMPLES, GRADES, PRINCIPLE, RUBRIC, links, where } from './grading.mjs';

const hunkStart = (h) => {
  const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(h);
  return m ? [Number(m[1]), Number(m[1]) + Math.max(0, Number(m[2] ?? 1) - 1)] : null;
};

/** The hunks of a file's patch that cover the finding's lines, null when none does. */
export function hunksFor(patch, start, end) {
  if (patch == null) return null;
  const lo = start ?? 1;
  const hi = end ?? start ?? 1;
  const hit = patch.split(/\n(?=@@ )/).filter((h) => {
    const r = hunkStart(h);
    return !!r && r[0] <= hi && r[1] >= lo;
  });
  return hit.length ? hit.join('\n') : null;
}

/** Replaces every reference to pull request `pr` (`#431`, `/pull/431`) so a text cannot name the finding's own pull request. */
export const blind = (text, pr) => (text == null || pr == null ? text : String(text).replace(new RegExp(`(#|/pulls?/|/issues/)${Number(pr)}(?!\\d)`, 'g'), '$1\u2026'));

const ABOUT_REVIEW = /\b(review|finding|claude|addressed)|discussion_r\d|pullrequestreview/i;

/** The description as the grader may read it: no HTML comments, no paragraph about the review, no reference to its own pull request. */
export const description = (body, pr) =>
  blind(
    String(body ?? '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .split(/\n\s*\n/)
      .filter((p) => p.trim() && !ABOUT_REVIEW.test(p))
      .join('\n\n')
      .trim(),
    pr,
  ) || null;

/** The change a grader reads around a finding: the pull request's title and description and every file's diff, blind to its number. */
export const changeOf = ({ pr, title, body, files }) => ({
  title: blind(title ?? '', pr),
  body: description(body, pr),
  files: (files ?? []).map((x) => ({ name: x.filename, status: x.status ?? 'modified', add: x.additions ?? 0, del: x.deletions ?? 0, patch: blind(x.patch ?? null, pr) })),
});

/** Suggested grades by id from one or more files, each suggestion cut to the fields the page shows and blind to its pull request. */
export function suggestionsFor(lists, prOf = () => null) {
  const out = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) throw new Error('a suggestions file must hold a JSON array');
    for (const x of list) {
      if (!GRADES.includes(x?.grade)) throw new Error(`suggestion for ${x?.id}: grade must be one of ${GRADES.join(', ')}`);
      const pr = prOf(x.id);
      const text = (v) => (v == null ? null : blind(String(v), pr));
      const s = {
        grade: x.grade,
        confidence: x.confidence ?? null,
        claim: text(x.claim),
        reasoning: text(x.reasoning),
        evidence: (x.evidence ?? []).map((e) => ({ url: text(e?.url), quote: text(e?.quote), point: text(e?.point) })),
      };
      out.set(x.id, [...(out.get(x.id) ?? []), s]);
    }
  }
  return out;
}

/** What the page shows for one sampled finding: the sheet's fields and the code, never the pull request, group, outcome or thread. */
export function item(f, { repo, patch = null, text = null, cx = null }) {
  const l = links(f, repo);
  return {
    id: f.id,
    week: f.week,
    severity: f.severity,
    category: f.category ?? null,
    title: f.title,
    where: where(f),
    change: l.change,
    file: l.file,
    lineStart: f.lineStart ?? null,
    lineEnd: f.lineEnd ?? f.lineStart ?? null,
    hunk: blind(hunksFor(patch, f.lineStart, f.lineEnd), f.pr),
    patch: blind(patch, f.pr),
    text: blind(text, f.pr),
    cx,
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const code = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

/** The browser storage key for a set of ids in a given order, as the first pages computed it. */
export const storageKey = (repo, ids) => `ai-review-grading:${repo}:${[...ids.join(',')].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7)}`;

/** One self-contained grading page: the required section first, then the optional ones; `storeAs` keeps grades saved under an earlier order. */
export function page({ repo, sections, storeAs = null, changes = [] }) {
  const items = sections.flatMap((s) => s.items.map((i) => ({ ...i, section: s.title, optional: !!s.optional })));
  const store = storageKey(repo, storeAs ?? items.map((i) => i.id));
  const data = JSON.stringify({ repo, store, grades: GRADES, items, changes }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Grading, ${esc(repo)}</title>
<style>${CSS}</style>
</head>
<body>
<header>
  <strong>Grading, ${esc(repo)}</strong>
  <span id="progress"></span>
  <select id="jump" aria-label="Go to finding"></select>
  <label>Initials <input id="initials" size="5" autocomplete="off"></label>
  <button id="export" type="button">Export</button>
</header>
<main>
  <ol id="guide">
    <li>Is the claim true in the code shown?</li>
    <li>If it is true, is it worth fixing before merge?</li>
    <li>Cannot tell within about two minutes: grade <code>unclear</code> and move on.</li>
  </ol>
  <details id="rubric">
    <summary>How to grade</summary>
    <p>Grade each finding from the claim and the change alone. Do not open the pull request or its threads.</p>
    <ul>${RUBRIC.map(([g, when]) => `<li><code>${g}</code>: ${esc(when)}</li>`).join('')}</ul>
    <p>${code(PRINCIPLE)}</p>
    <p>Examples from genki:</p>
    <ul>${EXAMPLES.map((e) => `<li>${code(e)}</li>`).join('')}</ul>
    <p>Keys: 1 to 4 grade, left and right arrows move. Grades are saved in this browser as you go; Export downloads them for <code>npm run grading-merge</code>.</p>
  </details>
  <article id="card"></article>
  <nav>
    <button id="prev" type="button">&larr; Previous</button>
    <button id="next" type="button">Next &rarr;</button>
  </nav>
</main>
<script id="data" type="application/json">${data}</script>
<script>${JS}</script>
</body>
</html>
`;
}

const CSS = `
:root { color-scheme: light dark; --fg: #1f2328; --muted: #59636e; --bg: #fff; --line: #d1d9e0; --add: #dafbe1; --del: #ffebe9; --hit: #fff8c5; --hunk: #ddf4ff; --pick: #0969da; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --muted: #9198a1; --bg: #0d1117; --line: #3d444d; --add: #12361f; --del: #3c1618; --hit: #3b2f00; --hunk: #0c2d4b; --pick: #4493f8; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--bg); }
header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; padding: .5rem 1rem; background: var(--bg); border-bottom: 1px solid var(--line); }
#progress { color: var(--muted); margin-right: auto; }
#guide { max-width: 46rem; margin: 0 0 .5rem; padding: .5rem 1rem .5rem 2rem; border: 1px solid var(--line); border-radius: 6px; }
main { max-width: 72rem; margin: 0 auto; padding: 1rem; }
.text { max-width: 46rem; }
h2 { margin: .5rem 0 0; }
.section { color: var(--muted); font-size: .9rem; }
.claim { font-size: 1.15rem; max-width: 46rem; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .85rem; }
pre { margin: 0; padding: .25rem 0; overflow-x: auto; border: 1px solid var(--line); border-radius: 6px; }
pre span { display: block; padding: 0 .5rem; white-space: pre; }
pre span::before { content: attr(data-n); display: inline-block; width: 3.5em; margin-right: 1em; text-align: right; color: var(--muted); user-select: none; }
.add { background: var(--add); } .del { background: var(--del); } .hh { background: var(--hunk); color: var(--muted); } .hit { background: var(--hit); }
.add.hit { border-left: 4px solid #d4a72c; }
.grades { display: flex; flex-wrap: wrap; gap: .5rem; margin: 1rem 0 .5rem; }
.grades button { padding: .5rem .75rem; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.grades button[aria-pressed="true"] { border-color: var(--pick); background: var(--pick); color: #fff; }
.body { white-space: pre-wrap; border-left: 3px solid var(--line); padding-left: .75rem; }
.suggest { max-width: 46rem; margin: 1rem 0; padding: .5rem 1rem; border: 1px solid var(--pick); border-radius: 6px; }
.suggest pre span::before { content: none; }
.warn { color: #cf222e; min-height: 1.5em; margin: .25rem 0; }
.approve { padding: .5rem .75rem; border: 1px solid var(--pick); border-radius: 6px; background: var(--pick); color: #fff; cursor: pointer; }
textarea { width: 100%; max-width: 46rem; min-height: 3rem; font: inherit; }
details { margin: .75rem 0; }
summary { cursor: pointer; color: var(--muted); }
nav { display: flex; justify-content: space-between; margin: 1.5rem 0; }
button { font: inherit; }
`;

const JS = `
const { store: KEY, grades: GRADES, items: ITEMS, changes: CHANGES } = JSON.parse(document.getElementById('data').textContent);
const state = Object.assign({ grades: {}, pos: 0, initials: '' }, JSON.parse(localStorage.getItem(KEY) || '{}'));
const save = () => localStorage.setItem(KEY, JSON.stringify(state));
for (const f of ITEMS) if (f.suggested && state.grades[f.id]?.grade && !state.grades[f.id].how) state.grades[f.id].how = 'own';
const agreed = (f) => { const gs = [...new Set((f.suggested || []).map((x) => x.grade))]; return gs.length === 1 ? gs[0] : null; };
const needsReason = (f) => { const g = state.grades[f.id] || {}; return !!f.suggested && g.how !== 'own' && !!g.grade && (g.how === 'changed' || !agreed(f)) && !(g.note || '').trim(); };
const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const k of kids) if (k != null) e.append(k);
  return e;
};

function diffLines(patch, lo, hi) {
  const pre = el('pre');
  let n = null;
  for (const line of patch.split('\\n')) {
    const m = /^@@ -\\d+(?:,\\d+)? \\+(\\d+)/.exec(line);
    if (m) { n = Number(m[1]); pre.append(el('span', { class: 'hh', 'data-n': '' }, line)); continue; }
    const kind = line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : '';
    const num = kind === 'del' || n == null ? null : n++;
    const hit = num != null && lo != null && num >= lo && num <= hi;
    pre.append(el('span', { class: [kind, hit ? 'hit' : ''].join(' ').trim() || null, 'data-n': num ?? '' }, line));
  }
  return pre;
}

function codeLines(lines, from, to, lo, hi) {
  const pre = el('pre');
  for (let i = from; i <= to; i++) pre.append(el('span', { class: lo != null && i >= lo && i <= hi ? 'hit' : null, 'data-n': i }, lines[i - 1]));
  return pre;
}

function folded(label, build, open = false) {
  const d = el('details', {}, el('summary', {}, label));
  d.addEventListener('toggle', () => { if (d.open && d.children.length === 1) d.append(build()); });
  if (open) d.open = true;
  return d;
}

function render() {
  const f = ITEMS[state.pos];
  const g = state.grades[f.id] || {};
  const card = $('card');
  card.replaceChildren();
  card.append(
    el('div', { class: 'section' }, f.section + ' \\u00b7 ' + (state.pos + 1) + ' of ' + ITEMS.length),
    el('h2', {}, f.id),
    el('p', { class: 'claim' }, el('strong', {}, f.severity), (f.category ? ', ' + f.category : '') + ': ' + f.title),
  );
  const ul = el('ul', { class: 'text' }, el('li', {}, 'Where: ', el('code', {}, f.where)));
  if (f.change) ul.append(el('li', {}, 'The change: ', el('a', { href: f.change, target: '_blank', rel: 'noreferrer' }, 'compare')));
  if (f.file) ul.append(el('li', {}, 'The file at the time: ', el('a', { href: f.file, target: '_blank', rel: 'noreferrer' }, f.where)));
  card.append(ul);
  const row = el('div', { class: 'grades', role: 'group', 'aria-label': 'Grade' });
  GRADES.forEach((name, i) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(g.grade === name) }, (i + 1) + ' ' + name);
    b.onclick = () => grade(name);
    row.append(b);
  });
  const reason = !!f.suggested && g.how !== 'own' && !!g.grade && (g.how === 'changed' || !agreed(f));
  const note = el('textarea', { id: 'note', placeholder: reason ? 'Reason for your grade (required)' : 'Note (optional)', 'aria-label': 'Note' });
  note.value = g.note || '';
  note.oninput = () => { state.grades[f.id] = { ...state.grades[f.id], note: note.value }; save(); $('warn').textContent = ''; };
  card.append(row, note, el('p', { id: 'warn', class: 'warn' }));
  if (f.suggested) card.append(suggestionPanel(f, g));

  const lo = f.lineStart, hi = f.lineEnd ?? f.lineStart;
  const cx = f.cx == null ? null : CHANGES[f.cx];
  if (cx) {
    card.append(el('h3', {}, 'The pull request'), el('p', { class: 'text' }, el('strong', {}, cx.title || '(no title)')));
    if (cx.body) card.append(el('div', { class: 'text body' }, cx.body));
  }
  card.append(el('h3', {}, 'The diff around the lines'));
  if (f.hunk) card.append(diffLines(f.hunk, lo, hi));
  else card.append(el('p', { class: 'text' }, f.patch == null ? 'No diff for this file in the change.' : 'No hunk covers these lines; the whole diff of the file is below.'));

  card.append(el('h3', {}, 'The code around the lines'));
  if (f.text == null) card.append(el('p', { class: 'text' }, 'The file is not there after the change.'));
  else {
    const lines = f.text.replace(/\\n$/, '').split('\\n');
    const from = Math.max(1, (lo ?? 1) - 60), to = Math.min(lines.length, (hi ?? 1) + 60);
    card.append(codeLines(lines, from, to, lo, hi));
    card.append(folded('The whole file (' + lines.length + ' lines)', () => codeLines(lines, 1, lines.length, lo, hi)));
  }

  const path = f.where.replace(/:\\d+(-\\d+)?$/, '');
  if (cx && cx.files.length) {
    card.append(el('h3', {}, 'Files in the change (' + cx.files.length + ')'));
    for (const x of cx.files) {
      const label = x.status + ' ' + x.name + ' (+' + x.add + ' -' + x.del + ')';
      card.append(x.patch == null ? el('p', { class: 'text' }, label + ': no diff shown') : folded(label, () => diffLines(x.patch, x.name === path ? lo : null, hi), x.name === path));
    }
  } else if (f.patch != null && f.patch !== f.hunk) card.append(folded('The whole diff of ' + path, () => diffLines(f.patch, lo, hi)));
  $('jump').value = String(state.pos);
  progress();
}

function suggestionPanel(f, g) {
  const own = g.how === 'own';
  const box = el('section', { class: 'suggest' }, el('h3', {}, own ? 'Suggested grade (for comparison: you graded before it)' : 'Suggested grade'));
  for (const s of f.suggested) {
    box.append(el('p', {}, el('strong', {}, s.grade), s.confidence != null ? ', confidence ' + s.confidence : ''));
    if (s.claim) box.append(el('p', { class: 'text' }, 'Claim: ' + s.claim));
    if (s.reasoning) box.append(el('div', { class: 'text body' }, s.reasoning));
    if (s.evidence.length) {
      const ul = el('ul', { class: 'text' });
      for (const e of s.evidence) {
        const li = el('li', {}, e.point || '');
        if (e.quote) li.append(el('pre', {}, el('span', { 'data-n': '' }, e.quote)));
        if (e.url) li.append(el('a', { href: e.url, target: '_blank', rel: 'noreferrer' }, e.url));
        ul.append(li);
      }
      box.append(ul);
    }
  }
  const a = agreed(f);
  if (!own && a) {
    const b = el('button', { type: 'button', class: 'approve' }, 'Approve ' + a + ' (Enter)');
    b.onclick = approve;
    box.append(b);
  } else if (!own) box.append(el('p', { class: 'text' }, 'The suggestions differ: pick a grade and give a reason.'));
  return box;
}

function approve() {
  const f = ITEMS[state.pos];
  const a = agreed(f);
  if (f.suggested && a && state.grades[f.id]?.how !== 'own') grade(a);
  if (GRADES.includes(state.grades[f.id]?.grade)) go(1);
}

function progress() {
  const done = (xs) => xs.filter((i) => GRADES.includes(state.grades[i.id]?.grade)).length;
  const req = ITEMS.filter((i) => !i.optional), opt = ITEMS.filter((i) => i.optional);
  const sug = ITEMS.filter((i) => i.suggested);
  const how = (h) => sug.filter((i) => state.grades[i.id]?.how === h && state.grades[i.id]?.grade).length;
  const assist = sug.length ? ' (suggested: approved ' + how('approved') + ', changed ' + how('changed') + ', left ' + sug.filter((i) => !state.grades[i.id]?.grade).length + ')' : '';
  $('progress').textContent = 'Required ' + done(req) + ' of ' + req.length + assist + (opt.length ? ', optional ' + done(opt) + ' of ' + opt.length : '');
  [...$('jump').options].forEach((o, i) => { o.textContent = (GRADES.includes(state.grades[ITEMS[i].id]?.grade) ? '\\u2713 ' : '\\u00a0\\u00a0 ') + ITEMS[i].id; });
}

function grade(name) {
  const f = ITEMS[state.pos];
  const prev = state.grades[f.id] || {};
  const how = !f.suggested ? undefined : prev.how === 'own' ? 'own' : f.suggested.some((x) => x.grade === name) ? 'approved' : 'changed';
  state.grades[f.id] = { ...prev, grade: name, how };
  save();
  render();
  if (needsReason(f)) $('note').focus();
}

function held() {
  if (!needsReason(ITEMS[state.pos])) return false;
  $('warn').textContent = 'Give a reason in the note before moving on.';
  $('note').focus();
  return true;
}

function go(d) {
  const p = Math.min(ITEMS.length - 1, Math.max(0, state.pos + d));
  if (p === state.pos || held()) return;
  state.pos = p;
  save();
  render();
  window.scrollTo(0, 0);
}

ITEMS.forEach((f, i) => $('jump').append(el('option', { value: i }, f.id)));
$('jump').onchange = (e) => { if (held()) { e.target.value = String(state.pos); return; } state.pos = Number(e.target.value); save(); render(); };
$('prev').onclick = () => go(-1);
$('next').onclick = () => go(1);
$('initials').value = state.initials;
$('initials').oninput = (e) => { state.initials = e.target.value.trim(); save(); };
$('export').onclick = () => {
  const out = ITEMS.map((f) => {
    const g = state.grades[f.id] || {};
    const row = { id: f.id, grade: g.grade || '' };
    if (f.suggested) row.suggested = agreed(f) ?? f.suggested.map((x) => x.grade);
    if (g.note) row.note = g.note;
    if (f.suggested && g.grade && (g.how === 'approved' || g.how === 'changed')) row.assisted = true;
    return row;
  });
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(out, null, 2) + '\\n'], { type: 'application/json' })), download: 'grades-' + (state.initials.replace(/[^\\w-]/g, '') || 'grader') + '.json' });
  document.body.append(a);
  a.click();
  a.remove();
};
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target.tagName;
  if (t === 'TEXTAREA' || t === 'INPUT' || t === 'SELECT') { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.key >= '1' && e.key <= '4') grade(GRADES[Number(e.key) - 1]);
  else if (e.key === 'Enter') approve();
  else if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'ArrowLeft') go(-1);
});
if (state.pos >= ITEMS.length) state.pos = 0;
render();
`;

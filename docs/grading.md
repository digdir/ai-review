# Grading findings

Fix rates say what authors did with a finding, not whether it was right. Grading checks that: one person reads a sample of findings without knowing which group they came from or how they were answered, and says whether each was right and worth fixing. An LLM judge grades every finding the same way, and the human sample calibrates it. Together they answer the precision criterion in [the protocol](experiment.md#hand-grading).

## Who and when

- One grader for weeks 3 to 5, named in the change log. Until 2026-12-10 the plan was two graders; one grader plus the judge replaced them when the experiment ended early (see the change log).
- A sample is drawn for each of weeks 1 to 5. The grader grades weeks 3 to 5; weeks 1 and 2 are optional and outside the decision. Grading one takes a few minutes.
- The judge grades every finding of weeks 3 to 5.
- Data stops on the `end` date in `repos/digdir/genki.json` (2026-12-10), so collecting again later does not change week 5 or its sample.

## Draw the sample

```sh
npm run collect
npm run grading-sample -- --repo digdir/genki --week 3
```

This writes `grading/digdir/genki/week-3/`:

- `sheet.md`: the findings to grade, each with an id, its severity, the file and line, the text and a link to the diff. No group, no outcome, no thread.
- `grades-template.json`: one row per id with an empty grade. Each grader copies it to `grades-<initials>.json`.
- `key.json`: which pull request, group and outcome each id belongs to. Graders do not open it.

`grading/` is not committed, since the key would show graders the groups.

To grade in the browser instead of the sheet, build one page with every sample:

```sh
npm run grading-html -- --repo digdir/genki
```

This writes `grading/digdir/genki/grade.html`. It starts with the protocol minimum: a seeded 35 of the Important findings of weeks 3 to 5, spread over the weeks by their share, and every Nit of the supplement, 50 in all, listed in `grading/digdir/genki/required.json` (written once, then read). The rest of weeks 3 to 5 and weeks 1 and 2 follow as optional sections (`--weeks` and `--optional` change the weeks). It shows what the sheet shows, plus the diff hunk that covers the finding's lines and the code around them with the whole file folded, and nothing from the key or the judge. Keys 1 to 4 grade, the arrows move, and grades are saved in the browser as you go. Export downloads `grades-<initials>.json` with every id, for the merge below; a `note` field rides along and the merge ignores it. Send the grader the HTML file.

**Suggested grades.** Since 2026-12-10 the required 50 are graded with help from an LLM (`claude-opus-5-5`, the same model family as the reviewer and the judge). Give its suggestions with `--suggestions a.json,b.json`, each an array of `{id, grade, confidence, claim, reasoning, evidence: [{url, quote, point}]}`. Each required finding then shows the suggestion above the code. Enter or Approve accepts it; 1 to 4 picks another grade, and a reason in the note is required before moving on. Where two suggestions differ, the grader picks and gives a reason. A finding graded before the suggestions came keeps its grade and shows the suggestion only for comparison. Export adds `suggested` and `assisted: true` to each assisted grade.

Every Important finding of the week is in the sample, and the rest are drawn at random from both groups. When a week has more than 15 Important findings, as weeks 1 to 5 all did, the draw holds no Nits, so a seeded supplement of Nits is added to a week already drawn:

```sh
npm run grading-sample -- --repo digdir/genki --week 3 --nits 5
```

This keeps `key.json` as it was, writes the Nits to `nits.json` with the next ids, and rewrites the sheet and the template with both in a mixed order. The judge, the page and the merge read `nits.json` with the key, and the Nit grades count in the Nit stratum of the precision. Findings come from the run records, which hold the silent group's findings too, and the sheet shows only each finding's title so a posted comment cannot give its group away. The draw is seeded, so running it again gives the same sample.

## How to grade

Read the finding, then the lines it points to and the diff around them. Do not open the pull request's conversation: the replies and the outcome would decide for you.

| Grade             | When                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `right_worth`     | The claim holds, and a careful reviewer would want it changed before merge.                                              |
| `right_not_worth` | The claim holds, but changing it is not worth the time: taste, a corner that cannot happen, a cost higher than the gain. |
| `wrong`           | The claim does not hold. The code does not do what the finding says, or the rule it cites does not apply.                |
| `unclear`         | You cannot tell from the diff and the code. Use it rarely.                                                               |

Judge the claim, not the wording. A right finding with a poor suggestion is still right. Severity is not graded; a right Nit is `right_worth` if you would want it fixed.

**Examples from genki.**

- "This route takes the tenant from the path instead of the verified token": check the route. If it does, `right_worth`.
- "Rename this variable for clarity": `right_not_worth` unless the name is actually misleading.
- "This test depends on today's date": check the test. If it uses a fixed clock, `wrong`.

## Merge the grades

Run the judge for the week first (below), then merge the grader's file once per week:

```sh
npm run grading-merge -- --repo digdir/genki --week 3 --graders grading/digdir/genki/grades-ab.json
```

The merge reads only the ids in that week's key, so the one exported file serves every week. With `required.json` there, an ungraded required finding is refused and other ungraded findings are left out; precision in each severity is read from the graded ones. Each grade keeps whether it was assisted and whether the grader changed the suggestion, and `grading.json` counts them under `assisted`. It writes the week into `inputs/digdir/genki/grading.json`, puts the judge's grade on each sampled id and prints how the human and the judge agree. Running it again for the same week replaces that week. Commit `inputs/digdir/genki/grading.json`; the `grading/` folder stays local.

With two graders, give both files to `--graders` and the ids they settled together in `--agreed agreed.json`; the merge then also reports the kappa between them.

## The LLM judge

A model grades every finding of weeks 3 to 5, from both groups, not just the sample. It is supporting evidence: the hand-graded precision decides the criterion, and the judge's figure is shown beside it. It runs after the sample is drawn and refuses to run for a week without `key.json`:

```sh
az login
export ANTHROPIC_FOUNDRY_RESOURCE=genki-review-ai
npm run grading-judge -- --repo digdir/genki --week 3
```

**What it sees.** The finding's severity, category, title, file and lines; the list of files in the change and the whole diff between the pull request's base and head, up to about 40,000 tokens, with the finding's file first and the hunk that covers its lines kept when a patch is cut; and the file after the change, whole when it is under 1,500 lines, otherwise 200 lines either side of the finding. Never the pull request number, the group, the outcome, the thread or the replies. A pull request number can still sit inside the code or the diff; the dry run below lists them. The diff and the file are wrapped in `<diff>`, `<files>` and `<file>` tags, and the instructions say that tagged text is data. `--context narrow` gives the earlier view instead: the diff of the finding's file and 40 lines either side.

It grades with the table in [How to grade](#how-to-grade), the paragraph under it and the three examples, word for word (a test checks it, and the sheet is written from the same text). It answers with structured output: a reason of one line, then one of the four grades.

**The model.** `claude-opus-5-5`, the review's own model, on the review's Foundry resource `genki-review-ai`, at effort `high`, with adaptive thinking and room for 64,000 tokens out, streamed. Change it with `--model` and `--effort`, or `GRADING_JUDGE_MODEL` and `GRADING_JUDGE_EFFORT`. A model change is logged as kind `model`. The script signs in with your Azure CLI login, so you need the Cognitive Services User role on the resource.

**What it writes.**

- `grading/digdir/genki/judge-cache/`: one answer per finding, keyed on the model, the effort, the output limit, the thinking setting, the context mode, the judge version, the instructions and what the judge read. Running the command again reads the cache and pays nothing; only findings that are new or whose input changed are sent. A cached answer that is not a grade or a refusal is ignored and asked again.
- `grading/digdir/genki/week-3/judge.json`: every finding with its pull request, grade and reason, and the refused and missing findings. Local, like the key.
- `inputs/digdir/genki/grading.json`: the week's counts per grade, by severity and in all, the number of findings in each severity, the refused and missing counts, its cost, and the judge's grade on each sampled id. Commit it. The counts show no group.

**Refusals and failures.** A refusal is its own outcome: the finding is counted as refused, not graded, and the week is still written. Operations shows the refused count with the week. If the model fails on a finding (a rate limit, a cut answer) or GitHub fails to give the code, the script names it, keeps the rest in the cache and writes nothing. Only a 404 counts as a file that is not there after the change; any other GitHub error fails the finding, so no answer read from incomplete code is cached. Run it again. `--allow-failed N` writes the week anyway when at most N findings failed, and lists them as missing.

**Calibration.** On the sampled findings, the judge's grade is compared with the human grade. When the human grades were LLM-assisted, the comparison is marked not independent (`independent: false`) and is not reported as evidence: the share where they are the same, Cohen's kappa on right and worth fixing against the rest with a bootstrap 95 % interval, the four-grade kappa, the agreement within each severity, how often each side graded `unclear`, a confusion matrix, and precision on those findings by each. Operations shows all of it under Grading.

**Precision.** The hand-graded precision is estimated by severity: the share right and worth fixing in each severity, weighted by that severity's share of the week's findings, which the judge counts. A week the judge has not counted is read unweighted, and the dashboard says so. The judge's precision over every finding is shown next to it and does not decide the criterion.

**Cost.** Not measured yet. With the whole file and the whole diff, a finding is likely 10,000 to 60,000 tokens in and 1,500 to 2,500 out with thinking, about USD 0.05 to 0.30 with `claude-opus-5-5` at USD 4 in and 20 out per million tokens. The review produces 100 to 200 distinct findings a week, so a week may cost USD 5 to 60. These figures are unverified until the pilot measures them; the dry run gives the input size first. Each run prints what it spent. It runs on the review's Foundry resource, so it is part of the Azure cost of the resource group and counts against the same budget.

### Pilot

Before week 3 counts, check the judge on a week that is already sampled. A pilot run never writes to `inputs/` or `judge.json`: it needs `--out`.

- `--dry-run <folder>` writes every prompt and the instructions to the folder without calling the model, prints their size, and lists any `#123` or `/pull/` in them.
- `--replicate k` runs again with k in the cache key, to see how stable the grades are.
- `--severity-override important|nit` shows every finding with that severity, to see whether severity moves the grade.
- `--context narrow` grades with the earlier, narrower view, to compare with the default.
- `--ids <file>` grades only the listed findings: sample ids such as `G-3-04`, or the `key` from `judge.json`.
- `--findings <file>` grades findings from a JSON file instead of the run records, for planted cases with a known grade. Each has `severity`, `category`, `title`, `path`, `lineStart`, `lineEnd`, `base` and `head`, and an `id` of your own.

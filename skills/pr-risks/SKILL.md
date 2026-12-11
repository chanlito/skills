---
name: pr-risks
description: Rank a change Low, Medium or High risk from what it touches, and run the reviews that tier calls for. Use before opening or updating a pull request, or when asked how risky a change is or how much review it needs.
---

# PR risks

Risk comes from what a change touches, not from who or what wrote it. The tier decides how much proof and review a pull request gets, so a typo fix doesn't wait on a security review and a change to sign-in doesn't merge on green checks alone.

In the commands below, `$SKILL` is this skill's folder (for example `.claude/skills/pr-risks`). Run them with bun from the repo's root.

## 1. Read the lessons

`bun $SKILL/scripts/lessons.ts` prints what earlier changes taught this skill in this project. Follow them.

## 2. Find the tier

```sh
bun $SKILL/scripts/risk.ts
```

It compares the branch with the base (`origin/main` unless `skills.config.ts` says otherwise), lists the files that set the tier, and names the reviews it gets. The highest tier any file calls for wins.

| Tier       | Usually                                                             | Proof                                                                              | Reviews (defaults)                                                   |
| ---------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **Low**    | docs and content only                                               | the pre-push checks, plus screenshots for anything with a screen                   | none                                                                 |
| **Medium** | most changes, and anything that changes how agents work (AGENTS.md) | checks, plus screenshots for anything with a screen                                | code review, up to 2 rounds                                          |
| **High**   | deploy, CI, data, sign-in, payments                                 | checks, screenshots, and a note on what was tried, what wasn't, and how to undo it | code review up to 3 rounds, security review, a person reads the diff |

Screenshots don't wait on the tier: a change with a screen gets them whenever they can be taken (the pr-proof skill).

Then check what paths can't tell. A new sign-in, permission, payment, secret or outside service makes a change High, wherever it lives. Raise the tier when that applies, and never lower it below what the script says.

## 3. Run the reviews

The tier sets the most rounds; what each round finds decides how many you run.

Rank every finding before you act on it:

- **Important:** it breaks something that works, opens a security hole, doesn't do what the PR says, or breaks a written rule of the project. Fix it.
- **Nit:** a name, a style, a tidier way. Fix it only on a line this change already touches. A nit never starts another round.
- **Pre-existing:** it was there before this change. List it, and don't fix it here.

Fix a finding only when it shows how to see it fail (the input and the wrong result) or names the rule it breaks. One with neither is a guess: check it yourself or drop it, and count it as wrong.

1. **Round 1, always**, for Medium and High, in a fresh context: not the session that wrote the change, so the reviewer isn't anchored on the author's reasoning.
2. **Another round only if the last one changed code.** It reviews only the fixes since. Fixes to wording, comments or tests alone don't need one. Before that round, look through the whole change for the same kind of mistake the last round found, and fix those too. A round should find a new kind of problem, not the next one of the same kind.
3. **Stop when a round finds nothing Important.** If the last round allowed (2 for Medium, 3 for High) still finds Important problems, don't patch again: rethink the approach, or hand it to a person with what's left.
4. **One security review for High**, of what made it High: the files `risk.ts --json` lists, or the new sign-in, permission, payment, secret or outside service when you raised it by judgment. Run it again only if a fix touches those.

Pre-existing problems are listed in the PR's Review section, or become issues where the project files them. They are not part of this PR. An agent's approval never counts as a person's.

Record each round on a line of its own under the PR's `## Review` heading, in this shape, so the rounds can be counted (step 4):

```
Round 1 (/code-review high): 5 important, 2 nits, 1 pre-existing. Fixed 5, wrong 1, left 2.
Round 2 (/code-review high): nothing found.
```

The brackets say what ran the round. Every finding ends as fixed, wrong (it wasn't a problem) or left (a nit or a pre-existing problem you didn't fix), so the two halves add up. Only a line that starts with `Round` and keeps this shape is counted, so don't put a round on the checkbox's line or fold it into a sentence. Under the lines, say in a sentence or two what the Important ones were.

Put the tier near the top of the PR, like `**Tier:** High`, and add the label (`risk:low`, `risk:medium` or `risk:high` by default). The label already shows on the PR and the reason is in the config, so don't repeat them in the body. The pr-writing skill fills in the tier.

## 4. Count what the reviews did

```sh
bun $SKILL/scripts/stats.ts
```

It reads the Review section of the repo's merged PRs (with `gh api`, so the gh CLI has to be signed in) and prints:

- the share that passed in one round, and the PRs that used every round their tier allows,
- how many findings were fixed, wrong or left, and what ran the rounds,
- the Medium and High PRs merged with no round line, and the PRs with a line that starts with a round but isn't in the shape (those aren't counted, so fix the line and run it again),
- where the bugs behind fix PRs escaped from (the "Escaped from" line the pr-writing skill puts on a fix).

`--since 2026-01-31` and `--limit 300` choose the PRs, `--base dev` reads PRs into another branch, and `--json` is for scripts.

A reviewer that flags everything looks thorough and buries what matters, so judge the reviews by these numbers: more PRs through in one round, fewer wrong findings, fewer bugs escaping.

## 5. Improve this skill

Before calling the work done, ask what this change taught about risk:

- **The tier was wrong** (a path that should have been High, or a Low that needed review): add the paths in `skills.config.ts` under `tiers`, under a comment saying why. That's a change to the project, so it goes in the PR. A path most projects would want belongs in the defaults upstream, in chanlito/skills.
- **A review missed something it should have caught**, or a step here was wrong, slow or missing: add a lesson with `bun $SKILL/scripts/lessons.ts add "<what to do>" --pr <number>`.
- **A person corrected how you rank or review:** add a lesson, in their words.
- **A lesson is now covered by the config or turned out wrong:** `bun $SKILL/scripts/lessons.ts drop <n>`.
- **You're changing how reviews are done** (a step, a lesson, the words in `tiers.reviews`): run `stats.ts` before and after, one change at a time, and keep the change only if the numbers got better.

Each lesson is one line about what to do, not the story of what went wrong. Where they're kept depends on `lessons` in `skills.config.ts`: in this clone only (`local`, the default), committed and reviewed in PRs (`commit`), or nowhere (`off`). A fix that would help every project belongs upstream, in chanlito/skills.

## Settings

`skills.config.ts` at the repo root, all optional:

- `base`: the branch to compare with.
- `tiers.high`, `tiers.medium`, `tiers.low`: globs, added to the defaults (CI, deploy, secrets, migrations, auth, dependencies, agent config; see `scripts/config.ts`). Anything not Low is Medium; `medium` lifts files that would otherwise be Low.
- `tiers.defaults`: `false` to use only your own lists.
- `tiers.reasons`, `tiers.reviews`: the words for each tier.
- `tiers.label`: the label, with `{tier}`, or `""` for none.

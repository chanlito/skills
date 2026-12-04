---
name: delete-comment
description: Sweep the comments that already sit in a repo or folder. Sort each one as tautology, stale, excuse or decision record; file an issue for each excuse, move each decision into an ADR, strip them all with a same-program proof, and ban new ones with a lint baseline that only goes down. Use when asked to delete, sweep or sort existing comments, or to shrink eslint-comments-baseline.json. For the comments a change adds, use no-comments.
---

# Delete comment

A comment is a claim nothing checks. This skill empties a repo or a folder of them without losing what the few good ones knew. Every comment gets one of four **categories**, and each category has one action:

| Category            | The comment                                                             | Action                                    |
| ------------------- | ----------------------------------------------------------------------- | ----------------------------------------- |
| **Tautology**       | repeats what the code, its names or its tests already show              | delete                                    |
| **Stale**           | describes code or history that is gone or no longer matters             | delete                                    |
| **Excuse**          | licenses a shortcut a careful engineer would otherwise fix              | delete, and file an issue for the fix     |
| **Decision record** | holds an important, non-obvious choice whose reason the code can't show | delete, and move the decision into an ADR |

Every category ends with the comment gone, so a script does the deleting wherever a parser can prove the program is unchanged, and names the files where none can, for you to do by hand. The judgement is in the sorting, and in the issues and ADRs written before the comment disappears. The **no-comments** skill is for the comments a change adds; this one is for the ones already in the code.

In the commands below, `$SKILL` is this skill's folder (for example `.claude/skills/delete-comment`). Run them with bun from the repo's root. `$WORK` is a scratch folder for one sweep: the scripts default to one named after the repo inside a folder under the system temp folder that only you can read, and `--work $WORK` picks another.

The scripts parse JavaScript and TypeScript with the project's own `@typescript-eslint/typescript-estree`. Without it, plain JavaScript falls back to the project's `espree`, and anything else stops with the dev dependency to add. Shell files need bash 5.2 or later (its `--pretty-print` is the proof; an older bash leaves them untouched), and YAML and Python files need `python3`, with PyYAML for YAML.

## 1. Read the lessons

`bun $SKILL/scripts/lessons.ts` prints what earlier sweeps taught this skill in this project. Follow them.

## 2. List the comments

Work on a branch cut from the base (`chore/remove-comments-<area>`), with the project's dependencies installed.

```sh
bun $SKILL/scripts/list.ts              # every comment in the repo
bun $SKILL/scripts/list.ts src/pay      # or only these files and folders
bun $SKILL/scripts/list.ts --baseline   # or only the files the lint baseline still allows comments in
```

It prints, per language, how many comments there are to sort, how many a tool reads (those stay), and how many lines the repo sheds. It writes the comments as **batches** in `$WORK/shards/`: each lists its files and every comment block by first line. Files in `comments.ignore` are skipped, and so are the generated and vendored globs in `eslint.comments.config.mjs`, this skill's own folder, and anything a symlink leads to outside the repo. Other installed skills are tracked files like any other: add their folder to `comments.ignore` unless they are yours to edit. Listing again replaces the batches and their sorting, and leaves `$WORK/result/` alone. Tell the person the counts before going on. When it prints `nothing to sort`, report that and stop.

The batches leave out what will stay anyway (step 5): tool comments, a comment that is the only content of an empty block, and every comment of a shell script that reads its own file. `strip.ts` names the last two; file one issue that lists them.

The lint rule (step 6) covers JavaScript and TypeScript. Shell, YAML, Python, SQL, CSS, Kotlin, Dockerfiles and config have no rule, so their comments grow back between sweeps: a plain run with no `--baseline` finds them. In shell, YAML, SQL, Dockerfiles and config only whole comment lines are found: a comment after code on the same line stays, so look for those by eye.

## 3. Sort every comment

Each batch is sorted by the rules in [`sorting.md`](sorting.md) into `$WORK/sorted/<batch>.json`, and `bun $SKILL/scripts/check-sort.ts <batch>` must print `OK`.

- **One to three batches:** sort them yourself, one at a time, reading every file whole.
- **More:** give each batch to a fresh subagent whose instructions are `sorting.md`, the batch id, `$SKILL` and `$WORK`. Subagents cost tokens, so say how many batches there are and get a yes first, unless the person already asked for agents. A sorter judges better with no memory of why a comment was written, so never sort a file you wrote in this session.

Then build the ledger, **before** anything is deleted, because it copies each comment's text from the files:

```sh
bun $SKILL/scripts/ledger.ts
```

It writes `$WORK/result/ledger.csv` (every comment, its category and its text), `excuses.json` and `decisions.json`. Done when it prints `every batch is sorted`.

## 4. Save what must not be lost

Do this while the comments are still in the code.

- **Each excuse record** becomes an issue in the project's tracker, joins an open one that already tracks its fix, or is dropped with a reason: [`issues.md`](issues.md).
- **Each decision record** is written into an ADR, is already covered by one, or is dropped with a reason: [`adr.md`](adr.md).

Done when every record id in the two JSON files has one of those outcomes written down. Keep the tally for the pull request.

## 5. Strip and prove

```sh
bun $SKILL/scripts/strip.ts [paths…]   # the same paths or --baseline as step 2; --dry says what it would do
# run the project's formatter on the changed files
bun $SKILL/scripts/prove.ts            # compares every changed file with HEAD; pass another base to compare with it
```

`strip.ts` removes every comment a tool doesn't read, and writes a file only when a parser proves it still means the same: JavaScript and TypeScript must parse to the same tree, shell to the same commands, YAML to the same data, Python to the same tree. A comment line that turns out to be inside a string or a heredoc stays, and the file is reported; so is every file left untouched.

SQL, CSS, Kotlin, Java, Gradle, Dockerfiles and config have no parser here, so `strip.ts` never writes them. It prints them under `by hand`, each with its count of sorted comments. Open each one and delete those comments yourself: the batches from step 2 give their lines. Where the line says `find its comments by eye`, this skill's reader met something it can't tell from a comment (a Groovy slashy string, a backslash before a quote in SQL, a string that never ends), so that file has no batch: read it whole and sort what you find.

`prove.ts` reads each changed file again after the formatter ran and compares it with the base the same way. It exits non-zero and names the file when more than comments changed; undo that file and look. For the by-hand languages it compares with this skill's own reader (`scripts/meaning.ts`), which is a check on your edit and not a proof, so it lists those files: read their diff. No proof sees a program that reads source files as text, such as a test that greps for a comment's words: search for the words of what you delete when the repo has such tests.

What stays, and why (the scripts report each one):

- **Tool comments.** In JavaScript and TypeScript, what the project's lint rule calls a tool comment (`isToolComment`): lint and type directives, triple-slash references, test-environment and JSX pragmas, bundler magic comments, source maps, licence headers, a shebang, JSDoc types in plain JavaScript. Other languages have their own short lists in `scripts/other.ts`: `# shellcheck`, `# yaml-language-server:`, `# yamllint`, `# hadolint`, `# renovate:` and the like; Python's shebang, coding line, `# type:`, `noqa`, `nosec`, `pragma:` and `pylint:`, `fmt:`, `isort:`, `mypy:`, `pyright:` and `ruff:` lines; SQL statement breakpoints, `--+` hints, Liquibase and sqlfluff lines, and any `--` with no space after it; stylelint, ktlint, detekt and checkstyle switches; a Dockerfile's `# syntax=` line. In every language, a comment that matches `comments.keep`.
- **Licence headers:** a comment that carries a copyright line, an SPDX identifier, `@license` or "Licensed under", with the comment lines around it.
- **A comment that is the only content of an empty block**, such as a silent `catch`: deleting it trips `no-empty`. Sort it as an excuse; the fix is a handler named after the reason.
- **A shell script that reads its own file.** One that names its own path (`$0`, `BASH_SOURCE`) beside a command that reads files, or saves that path in a variable, may print its comments as help, so it is left whole and named under `by hand`. File an issue to hold the help in a string; delete by hand only the comments the script can't reach.
- **Comment lines inside a string**, a heredoc or a workflow's `run:` script.

The scripts take `isToolComment` from the project's copy of the rule (`comments.rule`, or `tools/eslint/no-comments.cjs` or `.js`), and from this skill's `rule/no-comments.cjs` when the project has none, so the stripper and the lint rule never disagree. `list.ts` and `strip.ts` say which one they used.

Then look for words that now point at nothing: `grep -rn "comment" --include='*.md'`, and fix each doc that sends a reader to a comment that is gone.

## 6. Ban them, with a baseline that only goes down

The lint rule bans every comment a tool doesn't read. ESLint's bulk suppressions (ESLint 9.24 or later) count the ones left per file in `eslint-comments-baseline.json`: a new comment fails, and so does a count that is now too high until it is lowered. ESLint alone would accept a count someone raised, so the `lint:comments` script runs it through `lint-comments.cjs`, which also fails when the baseline's total, or the count of a file that was already there, is above what it was where the branch left the base branch. With the rule in place:

```sh
npm run lint:comments -- --prune-suppressions
```

Commit the baseline with the deletions. `{}` means the repo has none left.

A project with no `lint:comments` script gets the rule first, from this skill's `rule/` folder:

1. Copy `rule/no-comments.cjs` and `rule/lint-comments.cjs` to `tools/eslint/`, and their tests (`rule/*.test.mjs`) beside them (they run with `node --test` and need `eslint`).
2. Copy `rule/eslint.comments.config.mjs` to the repo's root. It uses `@typescript-eslint/parser` when the project has it, and lints only JavaScript when it doesn't. Add the project's generated and vendored globs to its `GENERATED` and `VENDORED` lists, and every pattern in `comments.keep` to the rule's `KEEP` list, which is matched the same way (against each line of a comment, without its leading `*`), so the rule keeps what the stripper keeps. A project with TypeScript files needs `@typescript-eslint/parser`: the config refuses to run without it.
3. Add the script to `package.json`:
   ```json
   "lint:comments": "node tools/eslint/lint-comments.cjs --base=origin/main"
   ```
   `--base` is the branch pull requests merge into. Every other argument goes to ESLint.
4. Create the baseline: `npm run lint:comments -- --suppress-rule local/no-comments`.
5. Run `npm run lint:comments` in CI, in the pre-push hook, and in `checks` in `skills.config.ts`. In CI the checkout needs the base branch, which the script fetches when it is missing.

Lower it after every sweep with `npm run lint:comments -- --prune-suppressions`.

## 7. Check and open the pull request

Run the project's checks, commit the deletions apart from the ADRs and the rule, and open the pull request with the **pr-writing** skill. One pull request per repo; when one repo's change has to land before another's, say which merges first. The body carries:

- the four counts and the lines shed, from the ledger and `git diff --shortstat`;
- the `prove.ts` line, as printed;
- the issues filed and the ADRs added or extended, linked;
- what was kept and why, and the baseline before and after.

Attach the ledger CSV where the person can open it. Under the merge danger, say that every open pull request will conflict where it touched a stripped line, and will fail `lint:comments` after merging the base until its own new comments are gone.

## 8. Improve this skill

Before calling the work done, ask what this sweep taught:

- **The scripts stripped a comment this project needs**, or listed comments a tool writes: add the pattern to `comments.keep` (and to the rule's `KEEP` list), or the files to `comments.ignore`, in `skills.config.ts`, under a comment saying why. That's a change to the project, so it goes in the PR. A pattern most projects would want belongs in the defaults upstream, in chanlito/skills.
- **A step here was wrong, slow or missing**, or a sorter kept getting a category wrong: add a lesson with `bun $SKILL/scripts/lessons.ts add "<what to do>" --pr <number>`.
- **A person corrected a category, an issue or an ADR:** add a lesson, in their words.
- **A lesson is now covered by the config or turned out wrong:** `bun $SKILL/scripts/lessons.ts drop <n>`.

Each lesson is one line about what to do, not the story of what went wrong. Where they're kept depends on `lessons` in `skills.config.ts`: in this clone only (`local`, the default), committed and reviewed in PRs (`commit`), or nowhere (`off`). A fix that would help every project belongs upstream, in chanlito/skills.

## Settings

`skills.config.ts` at the repo root, all optional:

- `comments.ignore`: globs of files whose comments are left alone, added to the defaults (generated and vendored code; see `scripts/config.ts`).
- `comments.keep`: regular expressions for comments a tool or a project rule reads, like `"^i18n:"`. They count as tool comments and stay.
- `comments.rule`: the project's copy of the lint rule, when it isn't at `tools/eslint/no-comments.cjs`. Its `isToolComment` decides what stays.
- `checks`: add `npm run lint:comments` once the rule is in.

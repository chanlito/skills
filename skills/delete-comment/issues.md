# Turning excuse records into issues

The comment that excused each shortcut is about to be deleted, so the issue is the only place the debt is written down. Your input is `$WORK/result/excuses.json`: each record has an `id`, a `title` (the fix), the `hack` (what the code does today), the `fix`, an `area`, and `sites` (file and the first line of each comment, still in the code).

Follow the project's own conventions for issues and labels first: its `CONTRIBUTING.md`, `AGENTS.md`, issue templates or docs say where issues go and how they are labelled. What follows fills the gaps.

## The three outcomes for a record

Look at each site first, so you can name the function, constant, component or test, and can tell whether the shortcut is still there. When the record cites an issue, read its state and title (`gh issue view <n> --json state,title`).

- **issue.** The record goes into one new issue. This is the outcome for most records.
- **tracked.** An **open** issue already exists whose purpose is this fix, and you read it. Note its number. A closed issue, or an open one about something else that mentions it in passing, is not tracking it.
- **dropped.** Rare: the code no longer has the shortcut, or what the record calls a hack is the right answer to an outside constraint we cannot change. Note why in a few words.

Keep a list of `record id → outcome` as you go; step 4 of the skill is done when every id is on it.

## Which issues

- **One issue per fix a person would make in one pull request.** Records that share a fix become one issue (the same role list copied by hand in six files). Small debts in one area that would be cleaned together become one issue with a task list. A hack with a real consequence (wrong money, a security or audit gap, lost data, a silent failure) gets an issue of its own.
- **An issue belongs to the repo its fix lands in.** When the fix needs another repo to change first, file it there, and the body says what this repo then does.

## Each issue

- **Title:** the fix as an imperative, at most 80 characters, no full stop, in the form the project's titles take.
- **Labels:** the project's own, such as its triage, size or severity labels. Use only labels that exist (`gh label list`); make none up.
- **Body:**

```md
## Today

What the code does today and why that is a shortcut, in two to five plain sentences. Keep every concrete fact the record gives: figures, dates, device names, error codes, issue numbers, what an outside system does.

## The fix

What a proper fix looks like, in one to four sentences. When the fix waits on something (an API change, a release, an answer from someone outside the team), say what.

## Where

- `src/path/file.ts` (`functionName`)

## Done when

- [ ] One checkable outcome per line.

---

_From the code comment sweep of <date>: this issue replaces a comment that excused the shortcut beside the code._
```

Name symbols, since line numbers go stale the moment the comments are stripped. Write other issues as `#231`, or `owner/repo#231` in another repo, so they link. State only what the record and the code show; where a detail may no longer hold, say what to check.

Create each the way the project files issues; on GitHub, `gh issue create --title <title> --body-file <file> --label <label>`. Leave two or three seconds between them: GitHub slows a burst of new issues.

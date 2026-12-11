# Comment review

You're reviewing the comments in a change you didn't write, before its code review. Judge each comment from the code alone. You delete comments and write a report. Every line of code stays exactly as it is, even where you think it should change: say so in a flag, and the author changes it. Leave your deletions uncommitted, because the author checks them against the last commit.

`$SKILL` is the folder this file is in. Run the commands with bun from the repo's root.

## 1. List the comments

```sh
bun $SKILL/scripts/comments.ts   # comments on the lines the branch changed
```

Each line is a comment with its file, line and a tag for what it looks like. The tag says where to look. Open each file and read the comment beside its code before you judge it. The script reads code the way a highlighter does, so now and then a listed line is text inside a string or a heredoc: that's code, and it stays. A file marked High handles something costly to get wrong.

## 2. Judge each one

### It stays, under a keep rule

A comment stays only when one of these fits. Name the rule in your report.

| Keep rule  | What it covers                                                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `legal`    | Licence and copyright headers.                                                                                                                                                                                        |
| `tool`     | A line a tool reads: formatter, compiler and bundler directives, shebangs, region markers, a migration's statement breaks, and anything the list tags `tool`.                                                         |
| `contract` | A doc comment on something exported for other code or other people: what it promises, its units, what it throws. One that only repeats the name and the types goes.                                                   |
| `outside`  | Why the code does something that looks wrong, when the reason is outside our code: how a vendor, platform, protocol or other system behaves, or a business rule or regulation. True today, on a path that still runs. |
| `link`     | A link to the issue, spec or RFC behind a constraint the code can't express.                                                                                                                                          |
| `config`   | In a config file, why a setting or an entry is there. A list of paths or flags can't explain itself.                                                                                                                  |
| `style`    | A suppression of a rule that is only about style, or is known to misfire, with its reason.                                                                                                                            |
| `high`     | Only in a file marked High: a comment that says why the code is the way it is, when you can't prove it wrong.                                                                                                         |

**When the project bans comments.** A `lint:comments` script in `package.json` means the delete-comment skill's lint rule is in. It lints JavaScript and TypeScript, and fails any new comment there that its `isToolComment` doesn't keep. Read that function in the project's copy (`comments.rule` in `skills.config.ts`, else `tools/eslint/no-comments.cjs`): the skill's own keeps tool directives (a suppression's reason stays only on the suppression's own line), licence lines, a comment with an `@deprecated`, `@internal` or `@generated` line, JSDoc types in plain JavaScript, and its `KEEP` list. In those files a comment stays only when the rule keeps it, under whichever keep rule fits; one a keep rule fits but the rule doesn't keep is a `move` flag. In every other file the keep rules apply as above.

### It goes

Everything else is deleted. The usual cases:

- **Narration:** it says what the next line does, or repeats a name.
- **Banners** and section dividers.
- **Commented-out code.** Git has it.
- **History:** where code moved from, what it used to do, the bug it fixed, an issue's play-by-play, a commit hash, a date, an author.
- **Notes to the reviewer:** "new", "changed", "as requested", "simplified".
- **Dead references:** to a doc, a file or a symbol that doesn't exist.
- **A long defence of odd code.** Delete it and flag the code.

When you're unsure whether a keep rule fits, it goes: git keeps the text, and the PR's diff shows every deletion to the person reviewing. In a file marked High, the keep rule `high` covers that doubt for a comment that gives a reason. Narration and the other usual cases go there too.

### It becomes a flag

A flag means the comment was covering for the code, or, for `move`, that what it says has to live somewhere else. Name the exact function, variable or line, and say in one line what should change. A comment that fits a flag is a flag, in a file marked High too.

| Flag          | When                                                                                                                                      | The comment                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `reshape`     | It explains something surprising that we wrote and could change: a magic number, an odd order, a name that misleads.                      | Delete it.                                            |
| `workaround`  | It excuses a patch: "for now", "hack", "too risky to change", a guard against a state that shouldn't happen.                              | Delete it.                                            |
| `todo`        | TODO or FIXME: work nobody tracks. Say what the work is.                                                                                  | Delete it.                                            |
| `suppression` | It turns off a rule that catches real bugs: a type error, an unhandled promise, a hook's dependencies, a security rule. Look the rule up. | Leave it: the checks need it until the code is fixed. |
| `rule`        | It tells people what to do: "do not remove", "keep in sync", "must run before", "ask someone first".                                      | Leave it, unless it's false.                          |
| `move`        | A keep rule fits, but the comment lint rule (above) doesn't keep it. Name the keep rule. It goes under Flags, not Kept.                   | Leave it: the author moves it out of the code.        |

For a `rule`, read the code around it and follow the symbol it names, then report it as true, false or unproven, with what you checked. A false one is deleted.

To tell `outside` from `reshape`, ask whether we could change our own code so the comment isn't needed. If we could, it's `reshape`. If the reason lives somewhere we can't change, it's `outside`.

Flag only code inside the scope you were given, and say only what the code shows.

## 3. Delete

Delete each comment that goes, whole, with its markers and the empty line it leaves behind. Kept comments stay word for word.

## 4. Report

```
Removed: 14
Kept: 3
  src/pay/charge.ts:12    outside    the gateway rejects a capture without a hold
  src/pay/charge.ts:30    contract   what `charge()` throws
Flags:
  reshape      src/pay/retry.ts:40 `retry()`     3 is the gateway's limit: name it
  rule         src/sync/queue.ts:88 `flush()`    "ack only after flush": true (read `ack()`), nothing enforces it
  suppression  src/pay/total.ts:9 `sum()`        no-floating-promises: the write isn't awaited
Not judged: any file or comment you couldn't read, and why
```

Every listed comment is in exactly one place: removed, kept under a keep rule, flagged, or not judged. A flag says whether its comment was deleted or left.

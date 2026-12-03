# Sorting comments

You are sorting every comment in one **batch** of a codebase. Every comment will be deleted from the code afterwards by a script. Your job is to decide, for each comment, what it was, and to save what must not be lost. You change no file in the repo. You write one JSON file.

`$SKILL` is the delete-comment skill's folder and `$WORK` the sweep's scratch folder; whoever handed you the batch gives you both. Run the commands with bun from the repo's root. When `$WORK` was not named, the scripts use their default and you pass no `--work`.

## Steps

1. Read your manifest: `$WORK/shards/<batch>.json`. It lists the files of your batch and, for each file, its comment blocks: `line` (first line), `endLine`, and `head` (its first words). A block is one comment, or a run of `//` (or `#`, `--`) lines directly under one another. `root` is the repo's folder; file paths are relative to it. Leave that folder as it is: no edits, no formatting, no stash, no checkout.
2. Read every file in the manifest, whole. Where a file entry has `readLines: [from, to]`, your part of that file is only that range: read that range, and look outside it only when a comment needs it.
3. List the repo's existing ADRs once: `ls <root>/docs/adr/`, or wherever the project keeps them (it may have none).
4. Sort every block into exactly one category (below). Judge each from the code around it, not from how careful it sounds.
5. Write `$WORK/sorted/<batch>.json` in the format below.
6. Run `bun $SKILL/scripts/check-sort.ts <batch>` (add `--work $WORK` when you were given one). Fix what it reports and run it again until it prints `OK`.

## The four categories

**T, Tautology.** The comment repeats what the code already shows: it narrates the next lines, names a section, restates an identifier, a type, a test's name or what its assertions show, or explains something a reader gets from the code, its names and its tests. A doc comment that says in words what the signature says is T. Most comments in tests are T: the test name and assertions carry it.

**S, Stale.** The comment describes something that is no longer true or no longer matters: it names a symbol, file, flag, script or behaviour that is gone or changed (check with a quick grep in `<root>` when a comment names one), tells the history of a change ("used to", "previously", "now moved", "replaces the old…"), tracks finished work, or is commented-out code.

**E, Excuse.** The comment licenses a shortcut in our own code that a careful engineer would otherwise fix: a workaround, something "temporary" or "for now", a TODO/FIXME/HACK, a known gap left open, logic duplicated and "kept in sync by hand", a rule nothing enforces ("do not remove", "must run before", "keep in sync with"), a cast, `any` or suppression explained away, a magic number explained in place of a named constant, a swallowed error, a test that is skipped or weakened with a reason. The test: read the code without the comment. If you would call it a hack or a debt, the comment was its excuse.

**D, Decision Record.** The comment records a deliberate, important, non-obvious choice whose reason the code cannot show, and without which a competent maintainer would likely undo it or get it wrong: a constraint from an outside system (a payment provider, a partner's API, the database, the identity provider, the platform or a library's behaviour), a business or compliance rule, a money, security or audit invariant, a rejected alternative, a trade-off. It must be a real decision with a reason, not a description.

The importance test for D: if someone undid the choice, would it fail **silently, late or expensively** (wrong money, data shown to the wrong reader, lost data, a request an outside system refuses, a bug that shows only on one device or in production)? Then it is D. If undoing it would fail at once and loudly (a compile error, a red test in the same file, a failed CI step), or would cost nothing much (a layout taste, a naming choice, a tooling convenience, a schedule minute), the code and its checks carry it: T.

Tie-breaks:

- T or D: if the reason is visible in the code, names or tests, it is T. If losing it would let someone reintroduce a bug or reverse a choice, it is D. When truly unsure, choose D.
- E or D: a shortcut around something we could fix in our own code is E. The right answer to an outside constraint we cannot change is D.
- A comment that is part history and part reason: sort it by the part that still matters. Pure history is S.
- One block that holds a tautology and a decision: D (record only the decision).

Do not sort by length or tone. Long, careful comments are often T. A directive a tool reads, a comment that is the only content of an empty block, and the comments of a shell script that reads its own file are not in your manifest; if a block in your manifest turns out to be one (for example `eslint-disable`), put it in T.

## What to write for E and D

The comment disappears, so the record must stand alone. Write for a reader who has the code and your record and nothing else.

- Plain, specific sentences. Keep every concrete fact the comment gave: issue and PR numbers (`#262`), ADR numbers (`ADR-0008`), device names, dates, figures, error codes, what an outside system does. Do not invent facts; take them from the comment and the code.
- Fold blocks that state the same decision or the same hack into one record with several `sites`, also across files of your batch. Do not fold different decisions together.
- `area`: a short path-like topic that would group this record with related ones, for example `pay/refunds`, `orders/checkout`, `ci`, `auth/session`.

For **E**: `title` (the fix, as an imperative, at most 12 words), `hack` (what the code does today and why that is a shortcut, 1 to 3 sentences), `fix` (what a proper fix looks like, 1 to 3 sentences).

For **D**: `title` (the decision, at most 14 words), `decision` (what was chosen, 1 to 3 sentences), `why` (the reason or constraint, and the alternative it rules out when the comment gives one, 1 to 4 sentences), `refs` (issue, PR and ADR numbers the comment cites, as written), `existingAdr` (the file name or number of an existing ADR when the comment cites one or the listing plainly shows one that records this decision; otherwise null).

## Output format

```json
{
  "shard": "shop-012",
  "T": { "src/pay/money.ts": [12, 40, 77], "src/pay/money.test.ts": [3] },
  "S": [
    {
      "file": "src/pay/money.ts",
      "line": 103,
      "note": "names roundHalfUp(), which no longer exists"
    }
  ],
  "E": [
    {
      "sites": [{ "file": "src/pay/fx.ts", "lines": [210, 260] }],
      "title": "Read the exchange rate from settings",
      "hack": "The EUR per USD rate is the literal 0.92 in two functions, with a comment saying finance will confirm it later.",
      "fix": "Move the rate to one named setting read at boot, and cover the conversion with a test that changes it.",
      "area": "pay/fx"
    }
  ],
  "D": [
    {
      "sites": [
        { "file": "src/pay/money.ts", "lines": [5] },
        { "file": "src/pay/refund.ts", "lines": [18] }
      ],
      "title": "Amounts are integer minor units end to end",
      "decision": "Every amount is stored and passed as an integer count of minor units; no float touches money.",
      "why": "The payment provider rejects a refund whose parts do not sum exactly to the charge, and float rounding broke that sum (#212).",
      "refs": ["#212"],
      "existingAdr": null,
      "area": "pay/money"
    }
  ]
}
```

Every number is the block's first `line` from the manifest. Every block of every file in the manifest appears exactly once across `T`, `S`, `E` and `D`. A file with no T blocks may be left out of `T`. Write compact JSON; do not pretty-print the `T` arrays one number per line.

## Finishing

Your final answer is the summary: the batch id, the four counts, whether the validator printed `OK`, and one line on anything odd (a file you could not read, a block that was not a comment).

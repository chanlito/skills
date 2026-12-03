# Moving decision records into ADRs

The comment that held each decision is about to be deleted, so the ADR is the only place it will live. Your input is `$WORK/result/decisions.json`: each record has an `id`, a `title`, the `decision`, the `why`, `refs` (the issues, pull requests and ADRs its comment cited), `existingAdr`, an `area`, and `sites` (file and the first line of each comment, still in the code).

## Where a record goes

ADRs live in `docs/adr/`, or wherever the project already keeps them (its `AGENTS.md`, `CONTRIBUTING.md` or an existing ADR says). List that folder. Its file names are the index: each ADR holds the decisions of one theme (`0031-payment-retries.md`).

- **An ADR for the theme exists:** add the decision under its `## Decisions`, beside the ones it is closest to.
- **None fits:** start a new ADR, numbered one above the highest, named for the theme a maintainer would look for (a feature, a flow, an outside system, a cross-cutting rule such as money arithmetic or audit). A test's decision goes with the feature it tests.
- **More than about 60 records:** group them by `area` into themes of 12 to 40 first, one ADR each, and give each theme to a fresh subagent with this file and its records.

## The three outcomes for a record

- **written.** The record becomes a decision in an ADR. Records that state the same decision (the same choice for the same reason, often from a file and its test) fold into one decision that keeps every fact and every site. This is the outcome for nearly every record.
- **covered.** An existing ADR already states this decision **and** its reason, not merely the topic. You must have read that passage (when `existingAdr` or `refs` name an ADR, open it at the decision cited). When the ADR states the rule but the record adds a fact it lacks (an edge case, a figure, the bug that forced it), the record is **written**, and its text cites the decision it refines.
- **dropped.** Rare: read with its code, the record holds no choice and no reason. Note why in a few words.

Keep a list of `record id → outcome` as you go; step 4 of the skill is done when every id is on it.

## The ADR

Follow the project's own ADR format when it has one. Otherwise:

```md
# ADR-0031: Payment retries

- **Status:** Accepted
- **Date:** <today>
- **Scope:** `src/pay/retry/`, the charge routes in `src/orders/`, and their tests.
- **Source:** These decisions lived as comments beside the code until <today>, when comments were removed from the code. Each was made when its code was written; the issues, pull requests and ADRs behind one are linked beside it.

Cite a decision here by this ADR's number and the decision's heading.

## Context

Three to six sentences: what this part of the system does, and the outside facts that shape it (what the payment provider does, what the platform does, what the business requires).

## Decisions

### A failed charge is retried once, with the same idempotency key

What was chosen, in one to three sentences. Then why: the constraint or the bug behind it, and the alternative it rules out when the record gives one.

_Where:_ `src/pay/retry/charge.ts` (`retryCharge`), `src/pay/retry/charge.test.ts`. _See:_ [#459](https://github.com/owner/repo/issues/459), [ADR-0015](0015-fake-at-the-transport.md).
```

- **Headings:** each decision is a `###` heading that states the decision as a short sentence or clause, in sentence case, at most 16 words, with no full stop, backticks or links. Nothing deeper than `###`. Related decisions sit together, and the ones a maintainer most needs come first.
- **Body:** two to six plain sentences in the present tense. Keep every concrete fact the record gives: figures, dates, device names, error codes, what an outside system does, the bug that forced the choice. Add no facts and no advice of your own, and keep a rule a rule. A decision never mentions its comment, the record or the sweep.
- **Where:** the files the decision lives in, as paths from the repo root, each with the function, constant, component or test named in brackets (the site's line shows it). Line numbers go stale, so name the symbol instead.
- **See:** the record's `refs`, linked to the project's tracker; left out when there are none. An ADR of the same repo is a relative link to its file.
- **Style:** plain, specific sentences a tired maintainer can follow. Commas, colons and new sentences where a dash would go. A domain code or abbreviation is spelled out the first time it appears.

**Companions.** An ADR that records a design agreed before the code (often with numbered decisions of its own) keeps its text as it is. A decision that refines it goes in the themed ADR and links to it, by its number and, when it numbers its decisions, the decision's number.

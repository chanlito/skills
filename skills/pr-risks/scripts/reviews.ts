// Reads what a PR's description says about its reviews: the round lines in
// its Review section, its tier and, on a fix, where the bug escaped from.
// stats.ts adds them up over a repo's merged PRs.
//
// A round is "Round", its number, what ran it in brackets, a colon, what it
// found, then what became of that:
//
//   Round 1 (/code-review high): 5 important, 2 nits, 1 pre-existing. Fixed 5, wrong 1, left 2.
//   Round 2 (/code-review high): nothing found.
//
// Only that shape counts. A sentence that mentions a round is not one.

import type { Tier } from './config';

export type Pr = {
  number: number;
  title: string;
  body: string | null;
  merged_at: string | null;
};

export type Round = {
  n: number;
  /** What ran it, from the brackets: "/code-review high". */
  by: string;
  important: number;
  nits: number;
  preExisting: number;
  fixed: number;
  wrong: number;
  left: number;
};

export type Escape = {
  /** "pr" when the line names the PR that let the bug through. */
  kind: 'pr' | 'not ours' | 'always there';
  from: string[];
  /** Whether a review could have caught it, when the line says. */
  catchable: boolean | null;
};

/** The most rounds each tier allows (SKILL.md, step 3). */
export const MOST_ROUNDS: Record<Tier, number> = { Low: 0, Medium: 2, High: 3 };

const ROUND_START =
  /\bRound\s+(\d+)\b\**\s*(?:\(((?:[^()]|\([^()]*\))*)\))?\**\s*:/gi;
const FOUND = /\d+\s+(?:important|nits?|pre-existing)\b|\bnothing found\b/i;
const OUTCOME = /\b(?:fixed|wrong|left)\s+\d/i;
const ESCAPED =
  /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(?:\[[ xX]\][ \t]+)?\**Escaped from\b[^:\n]*:(.*)$/im;
const PR_REF =
  /[\w.-]+\/[\w.-]+#\d+|(?<![\w#])#\d+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

const withoutHtmlComments = (body: string | null) =>
  (body ?? '').replace(/<!--[\s\S]*?-->/g, '');

/** The lines under the Review heading, up to the next heading of its level. */
export function reviewSection(body: string | null) {
  const lines = withoutHtmlComments(body).split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{2,6}\s+Review\s*$/i.test(l));
  if (start < 0) return [];
  const level = /^#+/.exec(lines[start])![0].length;
  const next = new RegExp(`^#{1,${level}}\\s`);
  const section: string[] = [];
  let fenced = false;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced && next.test(line)) break;
    section.push(line);
  }
  return section;
}

const count = (text: string, re: RegExp) => Number(re.exec(text)?.[1] ?? 0);

/** The rounds a description records, in the order they were written. */
export function rounds(body: string | null): Round[] {
  const found: Round[] = [];
  for (const line of reviewSection(body)) {
    const starts = [...line.matchAll(ROUND_START)];
    starts.forEach((m, i) => {
      const rest = line.slice(
        m.index + m[0].length,
        starts[i + 1]?.index ?? line.length,
      );
      if (!FOUND.test(rest)) return;
      const outcomeAt = rest.search(OUTCOME);
      const what = outcomeAt < 0 ? rest : rest.slice(0, outcomeAt);
      const became = outcomeAt < 0 ? '' : rest.slice(outcomeAt);
      found.push({
        n: Number(m[1]),
        by: (m[2] ?? '').trim(),
        important: count(what, /(\d+)\s+important\b/i),
        nits: count(what, /(\d+)\s+nits?\b/i),
        preExisting: count(what, /(\d+)\s+pre-existing\b/i),
        fixed: count(became, /\bfixed\s+(\d+)/i),
        wrong: count(became, /\bwrong\s+(\d+)/i),
        left: count(became, /\bleft\s+(\d+)/i),
      });
    });
  }
  return found;
}

export function tierOf(body: string | null): Tier | null {
  const m = /^\*\*Tier:\*\*[ \t]*(Low|Medium|High)\b/im.exec(
    withoutHtmlComments(body),
  );
  return m ? (m[1] as Tier) : null;
}

/** Whether a title's type is a bug fix: "fix: …" or "🐛 fix(scope): …". */
export function isFix(title: string) {
  return /^[^\p{L}]*fix(\([^)]*\))?!?:/iu.test(title);
}

/** Where a fix says its bug escaped from, or null when it doesn't say. */
export function escaped(body: string | null): Escape | null {
  const said = ESCAPED.exec(withoutHtmlComments(body))?.[1].trim();
  if (!said) return null;
  const refs = said.match(PR_REF) ?? [];
  // "Not ours" and "always there" win over a number on the line: that
  // number is an issue or a PR the sentence only mentions.
  const kind = /\bnot ours\b/i.test(said)
    ? 'not ours'
    : /\balways there\b/i.test(said)
      ? 'always there'
      : refs.length
        ? 'pr'
        : null;
  if (!kind) return null;
  const caught = /caught it\W*(yes|no)\b/i.exec(said)?.[1].toLowerCase();
  return {
    kind,
    from: kind === 'pr' ? refs : [],
    catchable: caught ? caught === 'yes' : null,
  };
}

/** The merged PRs among these, newest merge first, cut to a day and a count. */
export function newestMerged<T extends Pr>(
  prs: T[],
  limit: number,
  since: string,
) {
  return prs
    .filter((p) => p.merged_at && (!since || p.merged_at >= since))
    .sort((a, b) => (a.merged_at! < b.merged_at! ? 1 : -1))
    .slice(0, limit);
}

/**
 * Whether a list read newest-update-first already holds every PR the answer
 * needs. A PR is merged no later than its last update, so nothing still
 * unread was merged after the oldest update read so far.
 */
export function seenEnough(
  prs: Pr[],
  limit: number,
  since: string,
  oldestUpdate: string,
) {
  if (since && oldestUpdate < since) return true;
  const kept = newestMerged(prs, limit, since);
  return kept.length >= limit && kept[limit - 1].merged_at! >= oldestUpdate;
}

export type Stats = ReturnType<typeof stats>;

/** The numbers for a list of PRs; the ones never merged are left out. */
export function stats(prs: Pr[]) {
  const merged = prs.filter((p) => p.merged_at);
  const findings = {
    important: 0,
    nits: 0,
    preExisting: 0,
    fixed: 0,
    wrong: 0,
    left: 0,
  };
  const by = new Map<string, number>();
  const from = new Map<string, number>();
  const add = (tally: Map<string, number>, key: string) =>
    tally.set(key, (tally.get(key) ?? 0) + 1);
  const passes = { one: 0, two: 0, more: 0 };
  const atCap: number[] = [];
  const noLine: number[] = [];
  const unbalanced: number[] = [];
  const escapes = {
    fixes: 0,
    named: 0,
    notOurs: 0,
    alwaysThere: 0,
    catchable: 0,
    notCatchable: 0,
  };
  let counted = 0;

  for (const pr of merged) {
    const tier = tierOf(pr.body);
    const lines = rounds(pr.body);
    if (lines.length) {
      counted++;
      const most = Math.max(...lines.map((r) => r.n));
      if (most <= 1) passes.one++;
      else if (most === 2) passes.two++;
      else passes.more++;
      if (tier && tier !== 'Low' && most >= MOST_ROUNDS[tier])
        atCap.push(pr.number);
      for (const r of lines) {
        add(by, r.by || 'not said');
        findings.important += r.important;
        findings.nits += r.nits;
        findings.preExisting += r.preExisting;
        findings.fixed += r.fixed;
        findings.wrong += r.wrong;
        findings.left += r.left;
      }
      const addsUp = (r: Round) =>
        r.important + r.nits + r.preExisting === r.fixed + r.wrong + r.left;
      if (!lines.every(addsUp)) unbalanced.push(pr.number);
    } else if (tier === 'Medium' || tier === 'High') noLine.push(pr.number);

    if (!isFix(pr.title)) continue;
    escapes.fixes++;
    const e = escaped(pr.body);
    if (!e) continue;
    escapes.named++;
    if (e.kind === 'not ours') escapes.notOurs++;
    if (e.kind === 'always there') escapes.alwaysThere++;
    for (const ref of e.from) add(from, ref);
    if (e.catchable === true) escapes.catchable++;
    if (e.catchable === false) escapes.notCatchable++;
  }

  const days = merged.map((p) => p.merged_at!.slice(0, 10)).sort();
  return {
    prs: merged.length,
    first: days[0] ?? '',
    last: days.at(-1) ?? '',
    counted,
    passes,
    atCap,
    noLine,
    findings,
    unbalanced,
    by: Object.fromEntries(by),
    escapes: { ...escapes, from: Object.fromEntries(from) },
  };
}

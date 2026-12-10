// Reads what a PR's description says about its reviews: the round lines in
// its Review section, its tier and, on a fix, where the bug escaped from.
// stats.ts adds them up over a repo's merged PRs.
//
// A round line starts with "Round" and its number, as a list item or on its
// own, and counts what the round found and what became of it:
//
//   Round 1 (/code-review high): 5 important, 2 nits, 1 pre-existing. Fixed 5, wrong 1, left 2.
//   Round 2 (/code-review high): nothing found.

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

const BULLET_CHECKBOX_BOLD = String.raw`^\s*(?:[-*+]\s+)?(?:\[[ xX]\]\s+)?\**`;
const ROUND = new RegExp(
  String.raw`${BULLET_CHECKBOX_BOLD}Round\s+(\d+)\b\**\s*(?:\(([^)]*)\))?(.*)$`,
  'i',
);
const ESCAPED = new RegExp(
  String.raw`${BULLET_CHECKBOX_BOLD}Escaped from\b[^:\n]*:(.*)$`,
  'im',
);
const PR_REF =
  /(?:[\w.-]+\/[\w.-]+)?#\d+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

const withoutHtmlComments = (body: string | null) =>
  (body ?? '').replace(/<!--[\s\S]*?-->/g, '');

/** The lines under "## Review", up to the next heading of that level. */
export function reviewSection(body: string | null) {
  const lines = withoutHtmlComments(body).split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Review\s*$/i.test(l));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,2}\s/.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}

const count = (text: string, re: RegExp) => Number(re.exec(text)?.[1] ?? 0);

/** The round lines of a description, in the order they were written. */
export function rounds(body: string | null): Round[] {
  const found: Round[] = [];
  for (const line of reviewSection(body)) {
    const m = ROUND.exec(line);
    if (!m) continue;
    const rest = m[3];
    found.push({
      n: Number(m[1]),
      by: (m[2] ?? '').trim(),
      important: count(rest, /(\d+)\s+important\b/i),
      nits: count(rest, /(\d+)\s+nits?\b/i),
      preExisting: count(rest, /(\d+)\s+pre-existing\b/i),
      fixed: count(rest, /\bfixed\s+(\d+)/i),
      wrong: count(rest, /\bwrong\s+(\d+)/i),
      left: count(rest, /\bleft\s+(\d+)/i),
    });
  }
  return found;
}

export function tierOf(body: string | null): Tier | null {
  const m = /^\*\*Tier:\*\*\s*(Low|Medium|High)\b/im.exec(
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
  const from = said.match(PR_REF) ?? [];
  const kind = from.length
    ? 'pr'
    : /not ours/i.test(said)
      ? 'not ours'
      : /always there/i.test(said)
        ? 'always there'
        : null;
  if (!kind) return null;
  const caught = /caught it\W*(yes|no)\b/i.exec(said)?.[1].toLowerCase();
  return { kind, from, catchable: caught ? caught === 'yes' : null };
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
  const by: Record<string, number> = {};
  const passes = { one: 0, two: 0, more: 0 };
  const atCap: number[] = [];
  const noLine: number[] = [];
  const unbalanced: number[] = [];
  const escapes = {
    fixes: 0,
    named: 0,
    from: {} as Record<string, number>,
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
      let found = 0;
      let ended = 0;
      for (const r of lines) {
        by[r.by || 'not said'] = (by[r.by || 'not said'] ?? 0) + 1;
        findings.important += r.important;
        findings.nits += r.nits;
        findings.preExisting += r.preExisting;
        findings.fixed += r.fixed;
        findings.wrong += r.wrong;
        findings.left += r.left;
        found += r.important + r.nits + r.preExisting;
        ended += r.fixed + r.wrong + r.left;
      }
      if (found !== ended) unbalanced.push(pr.number);
    } else if (tier === 'Medium' || tier === 'High') noLine.push(pr.number);

    if (!isFix(pr.title)) continue;
    escapes.fixes++;
    const e = escaped(pr.body);
    if (!e) continue;
    escapes.named++;
    if (e.kind === 'not ours') escapes.notOurs++;
    if (e.kind === 'always there') escapes.alwaysThere++;
    for (const ref of e.from) escapes.from[ref] = (escapes.from[ref] ?? 0) + 1;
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
    by,
    escapes,
  };
}

// Every other language. Shell, YAML and Python have a parser that proves
// the file means the same without its comments, so they are stripped. SQL,
// CSS, Kotlin, Java, Gradle, Dockerfiles and config have none here: their
// comments are found for sorting and removed by hand, and this skill's
// reader only checks the result.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { kept } from './files';
import {
  confMeaning,
  cStyleMeaning,
  dockerfileMeaning,
  sqlMeaning,
} from './meaning';

export type Kind =
  'shell' | 'yaml' | 'python' | 'sql' | 'css' | 'cstyle' | 'hash';
export type Removed = { line: number; endLine: number; whole: boolean };
export type Stripped = {
  kind: Kind;
  text: string;
  removed: Removed[];
  proof: string;
  failed: boolean;
  byHand: boolean;
};

const OWN_PATH = /(?<!\\)\$\{?(0\b|BASH_SOURCE)/;
const OWN_FOLDER_OR_NAME =
  /\b(dirname|basename)\s+(--\s+)?"?\$\{?(0|BASH_SOURCE(\[0\])?)\}?"?|\$\{(0|BASH_SOURCE(\[0\])?)(%|##)[^}]*\}/g;
const READS_A_FILE =
  /\b(sed|awk|grep|head|tail|tac|cat|nl|cut|tr|wc|sort|read|mapfile|readarray|source|xargs|perl|python3?|ruby|node|bun)\b|<(?![\w.-]+>)|(^|[\s;&|(])\.\s/;
const NAMES_A_VARIABLE =
  /^\s*((readonly|local|export|declare|typeset)\s+(-\w+\s+)*)?\w+=/;
const READS_ITS_OWN_FILE =
  'the script reads its own file or saves its own path, so its comments may be data';
const LICENCE =
  /Copyright\s*(\([cC]\)|©|\d{4})|SPDX-License-Identifier|Licensed under\b|@license\b|@preserve\b/;
const HEREDOC = /<<(-?)\s*(['"]?)\\?([A-Za-z_][A-Za-z0-9_]*)\2/;
const PYTHON_TOOL =
  /^#\s*(type:|nosec\b|pylint:|fmt:|isort:|mypy:|pyright:|ruff:)|\bnoqa\b|pragma:/;
const PYTHON_CODING = /^#.*coding[:=]/;
const BASH_TOO_OLD =
  'FAILED: proving a shell file needs bash 5.2 or later (bash --pretty-print)';
const HASH_TOOL =
  /^\s*#\s*(shellcheck\s|yaml-language-server:|yamllint\s|hadolint\s|renovate:|checkov:|trivy:|tfsec:|kics-scan\s|cspell:|prettier-ignore\b|dprint-ignore\b|editorconfig-checker-|nosec\b|noqa\b|pragma:)/;
const SQL_TOOL =
  /^\s*--\s*(sqlfluff:|noqa\b|liquibase\b|changeset\b|rollback\b|precondition)/i;
const C_TOOL =
  /^[\s*]*(!|stylelint-|csslint\s|prettier-ignore\b|ktlint-(disable|enable)\b|noinspection\s|@formatter:|detekt:|checkstyle:|CHECKSTYLE:|spotless:|NOSONAR\b|NOLINT\b|[#@]\s*sourceMappingURL=)/;

function outsideSingleQuotes(line: string) {
  let out = '';
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === "'") {
      if (c === "'") quote = '';
    } else if (c === '\\') {
      out += line.slice(i, i + 2);
      i++;
    } else if (c === '"') {
      quote = quote ? '' : '"';
      out += c;
    } else if (c === "'" && !quote) {
      quote = "'";
    } else {
      out += c;
    }
  }
  return quote ? line : out;
}

export function readsItsOwnFile(text: string) {
  return text
    .replace(/\\\n/g, ' ')
    .split('\n')
    .some((line) => {
      if (/^\s*#/.test(line)) return false;
      const bare = outsideSingleQuotes(line).replace(OWN_FOLDER_OR_NAME, '');
      return (
        OWN_PATH.test(bare) &&
        (READS_A_FILE.test(line) || NAMES_A_VARIABLE.test(bare))
      );
    });
}

function licenceHeader(lines: string[], marker: RegExp) {
  const header = new Set<number>();
  let i = lines[0]?.startsWith('#!') ? 1 : 0;
  while (i < lines.length && lines[i].trim() === '') i++;
  const first = i;
  while (i < lines.length && marker.test(lines[i])) i++;
  if (lines.slice(first, i).some((line) => LICENCE.test(line)))
    for (let n = first; n < i; n++) header.add(n);
  return header;
}

export function kindOf(file: string, text: string): Kind | null {
  const ext = extname(file);
  const name = basename(file);
  if (
    ext === '.sh' ||
    file.startsWith('.husky/') ||
    (!ext && /^#!.*\b(ba|z)?sh\b/.test(text.split('\n', 1)[0]))
  )
    return 'shell';
  if (ext === '.yml' || ext === '.yaml') return 'yaml';
  if (ext === '.py') return 'python';
  if (ext === '.sql') return 'sql';
  if (ext === '.css') return 'css';
  if (['.kt', '.java', '.gradle', '.kts'].includes(ext)) return 'cstyle';
  if (
    ext === '.conf' ||
    name === 'Dockerfile' ||
    name.startsWith('Dockerfile.')
  )
    return 'hash';
  return null;
}

function tidy(lines: string[], removed: Set<number>) {
  const out: string[] = [];
  let besideRemoved = false;
  lines.forEach((line, i) => {
    if (removed.has(i)) {
      besideRemoved = true;
      return;
    }
    const blank = line.trim() === '';
    const lastBlank = !out.length || out[out.length - 1].trim() === '';
    if (blank && besideRemoved && lastBlank) {
      besideRemoved = false;
      return;
    }
    besideRemoved = false;
    out.push(line);
  });
  return out.join('\n');
}

const asBlocks = (indexes: Set<number>): Removed[] =>
  [...indexes]
    .sort((a, b) => a - b)
    .map((i) => ({ line: i + 1, endLine: i + 1, whole: true }));

const commentText = (line: string, marker: string) =>
  line.trim().slice(marker.length);

function hashLines(
  text: string,
  keep: RegExp[],
  toolLine: (line: string, i: number) => boolean,
) {
  const lines = text.split('\n');
  const removed = new Set<number>();
  const licence = licenceHeader(lines, /^\s*#/);
  lines.forEach((line, i) => {
    if (!/^\s*#/.test(line)) return;
    if (i === 0 && line.startsWith('#!')) return;
    if (licence.has(i) || HASH_TOOL.test(line) || toolLine(line, i)) return;
    if (kept(commentText(line, '#'), keep)) return;
    removed.add(i);
  });
  return { lines, removed };
}

function shellLines(text: string, keep: RegExp[]) {
  const lines = text.split('\n');
  const removed = new Set<number>();
  let heredoc: { tabs: boolean; word: string } | null = null;
  const licence = licenceHeader(lines, /^\s*#/);
  lines.forEach((line, i) => {
    if (heredoc) {
      const probe = heredoc.tabs ? line.replace(/^\t+/, '') : line;
      if (probe === heredoc.word) heredoc = null;
      return;
    }
    if (/^\s*#/.test(line)) {
      if (i === 0 && line.startsWith('#!')) return;
      if (licence.has(i) || HASH_TOOL.test(line)) return;
      if (kept(commentText(line, '#'), keep)) return;
      removed.add(i);
      return;
    }
    const opener = line.match(HEREDOC);
    if (opener && !/<<</.test(line))
      heredoc = { tabs: opener[1] === '-', word: opener[3] };
  });
  return { lines, removed };
}

function cStyle(
  text: string,
  keep: RegExp[],
  {
    lineComments,
    tripleQuotes,
  }: { lineComments: boolean; tripleQuotes: boolean },
) {
  let out = '';
  let i = 0;
  const comments: { line: number; endLine: number }[] = [];
  const lineAt = (index: number) => text.slice(0, index).split('\n').length;
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (tripleQuotes && text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3);
      const stop = end === -1 ? text.length : end + 3;
      out += text.slice(i, stop);
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n')
        j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, Math.min(j + 1, text.length));
      i = j + 1;
    } else if (two === '/*' || (lineComments && two === '//')) {
      const close =
        two === '/*' ? text.indexOf('*/', i + 2) : text.indexOf('\n', i);
      const stop =
        close === -1 ? text.length : two === '/*' ? close + 2 : close;
      const body = text.slice(i + 2, two === '/*' ? stop - 2 : stop);
      const licence =
        LICENCE.test(body) && text.slice(0, i).trim() === '' && two === '/*';
      if (licence || C_TOOL.test(body) || kept(body, keep)) {
        out += text.slice(i, stop);
      } else {
        comments.push({
          line: lineAt(i),
          endLine: lineAt(stop === 0 ? 0 : stop - 1),
        });
        out += '\u0000';
      }
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  const lines = out.split('\n');
  const gone = new Set<number>();
  const cleaned = lines.map((line, index) => {
    if (!line.includes('\u0000')) return line;
    const rest = line.replace(/\u0000/g, '');
    if (rest.trim() === '') {
      gone.add(index);
      return '';
    }
    return rest.replace(/[ \t]+$/, '');
  });
  const original = text.split('\n');
  const wholeLine = (comment: { line: number }) => {
    const first = original[comment.line - 1];
    return first.slice(0, first.search(/\/[/*]/)).trim() === '';
  };
  return {
    text: tidy(cleaned, gone),
    removed: comments.map((comment) => ({
      ...comment,
      whole: wholeLine(comment),
    })),
  };
}

const PY_COMMENTS = `
import sys, io, tokenize, json
src = sys.stdin.read()
found = []
for tok in tokenize.generate_tokens(io.StringIO(src).readline):
    if tok.type == tokenize.COMMENT:
        found.append([tok.start[0], tok.start[1], tok.string])
json.dump(found, sys.stdout)
`;
const PY_AST =
  'import sys, ast\nprint(ast.dump(ast.parse(sys.stdin.read())))\n';
const YAML_DUMP =
  'import sys, yaml\nprint(yaml.safe_dump(list(yaml.safe_load_all(sys.stdin.read())), sort_keys=False))\n';

function python(script: string, input: string) {
  const run = spawnSync('python3', ['-I', '-c', script], {
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  if (run.error)
    throw new Error(`python3 is needed here: ${run.error.message}`);
  if (run.status !== 0) throw new Error(run.stderr.slice(0, 400));
  return run.stdout;
}

function pythonStrip(text: string, keep: RegExp[]) {
  const lines = text.split('\n');
  const licence = licenceHeader(lines, /^\s*#/);
  const cut = new Map<number, number>();
  const found = JSON.parse(python(PY_COMMENTS, text)) as [
    number,
    number,
    string,
  ][];
  for (const [row, col, comment] of found) {
    if (row === 1 && comment.startsWith('#!')) continue;
    if (row <= 2 && PYTHON_CODING.test(comment)) continue;
    if (PYTHON_TOOL.test(comment) || licence.has(row - 1)) continue;
    if (kept(comment.slice(1), keep)) continue;
    cut.set(row - 1, col);
  }
  const removed = new Set<number>();
  const blocks: Removed[] = [];
  const out = lines.map((line, i) => {
    const col = cut.get(i);
    if (col === undefined) return line;
    const rest = line.slice(0, col).trimEnd();
    blocks.push({ line: i + 1, endLine: i + 1, whole: rest === '' });
    if (rest === '') removed.add(i);
    return rest;
  });
  return { text: tidy(out, removed), removed: blocks };
}

function bashOn(flag: string, text: string) {
  const dir = mkdtempSync(join(tmpdir(), 'delete-comment-'));
  const path = join(dir, 'script.sh');
  writeFileSync(path, text);
  const run = spawnSync('bash', [flag, path], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  rmSync(dir, { recursive: true, force: true });
  return run;
}

let prettyPrint: boolean | undefined;
const bashCanPrettyPrint = () =>
  (prettyPrint ??= bashOn('--pretty-print', 'true\n').status === 0);

function shellCommands(text: string) {
  const run = bashOn('--pretty-print', text);
  if (run.status !== 0) return null;
  return run.stdout
    .split('\n')
    .filter((line) => line.trim() !== '')
    .join('\n');
}

function blockByBlock(
  lines: string[],
  removed: Set<number>,
  same: (candidate: string) => boolean,
) {
  const blocks: number[][] = [];
  for (const i of [...removed].sort((a, b) => a - b)) {
    const last = blocks[blocks.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i);
    else blocks.push([i]);
  }
  const safe = new Set<number>();
  let left = 0;
  for (const block of blocks) {
    const trial = new Set([...safe, ...block]);
    if (same(tidy(lines, trial))) for (const i of block) safe.add(i);
    else left += block.length;
  }
  return { removed: safe, left };
}

export function stripOther(
  file: string,
  text: string,
  keep: RegExp[] = [],
): Stripped | null {
  const kind = kindOf(file, text);
  if (!kind) return null;
  let result: { text: string; removed: Removed[] };
  let proof = 'only whole comment lines removed';
  if (kind === 'shell') {
    if (readsItsOwnFile(text))
      return {
        kind,
        text,
        removed: [],
        proof: READS_ITS_OWN_FILE,
        failed: false,
        byHand: true,
      };
    const shell = shellLines(text, keep);
    let removed = shell.removed;
    const before = bashCanPrettyPrint() ? shellCommands(text) : null;
    if (!bashCanPrettyPrint()) {
      proof = BASH_TOO_OLD;
    } else if (before === null) {
      proof = 'FAILED: bash cannot parse it';
    } else if (before === shellCommands(tidy(shell.lines, removed))) {
      proof = 'bash parses to the same commands';
    } else {
      const narrowed = blockByBlock(
        shell.lines,
        removed,
        (candidate) => shellCommands(candidate) === before,
      );
      removed = narrowed.removed;
      proof = `bash parses to the same commands (${narrowed.left} comment line(s) inside strings left alone)`;
    }
    result = { text: tidy(shell.lines, removed), removed: asBlocks(removed) };
  } else if (kind === 'yaml') {
    const yaml = hashLines(text, keep, () => false);
    let removed = yaml.removed;
    const before = python(YAML_DUMP, text);
    if (python(YAML_DUMP, tidy(yaml.lines, removed)) === before) {
      proof = 'YAML parses to the same data';
    } else {
      const narrowed = blockByBlock(
        yaml.lines,
        removed,
        (candidate) => python(YAML_DUMP, candidate) === before,
      );
      removed = narrowed.removed;
      proof = `YAML parses to the same data (${narrowed.left} comment line(s) inside scripts left alone)`;
    }
    result = { text: tidy(yaml.lines, removed), removed: asBlocks(removed) };
  } else if (kind === 'python') {
    result = pythonStrip(text, keep);
    proof =
      python(PY_AST, text) === python(PY_AST, result.text)
        ? 'Python parses to the same tree'
        : 'FAILED: Python parses differently';
  } else if (kind === 'sql' || kind === 'hash') {
    const lines = text.split('\n');
    let removed: Set<number>;
    if (kind === 'sql') {
      removed = new Set<number>();
      const licence = licenceHeader(lines, /^\s*--/);
      lines.forEach((line, i) => {
        if (!/^\s*--(\s|$)/.test(line) || SQL_TOOL.test(line)) return;
        if (licence.has(i)) return;
        if (!kept(commentText(line, '--'), keep)) removed.add(i);
      });
    } else {
      const dockerfile = basename(file).startsWith('Dockerfile');
      removed = hashLines(
        text,
        keep,
        (line, i) =>
          dockerfile && i < 3 && /^#\s*(syntax|escape|check)=/.test(line),
      ).removed;
    }
    const meaning = (candidate: string) => meaningOf(file, kind, candidate);
    let before: string;
    try {
      before = meaning(text);
    } catch (error) {
      return failed(
        kind,
        text,
        `FAILED: can't read it (${(error as Error).message})`,
      );
    }
    const same = (candidate: string) => {
      try {
        return meaning(candidate) === before;
      } catch {
        return false;
      }
    };
    proof = `${kind === 'sql' ? 'SQL' : 'it'} reads as the same tokens`;
    if (!same(tidy(lines, removed))) {
      const narrowed = blockByBlock(lines, removed, same);
      removed = narrowed.removed;
      proof += ` (${narrowed.left} comment line(s) left alone, inside a string or a heredoc)`;
    }
    result = { text: tidy(lines, removed), removed: asBlocks(removed) };
  } else {
    result = cStyle(text, keep, {
      lineComments: kind === 'cstyle',
      tripleQuotes: kind === 'cstyle',
    });
    let same = false;
    try {
      same = meaningOf(file, kind, text) === meaningOf(file, kind, result.text);
    } catch (error) {
      return failed(
        kind,
        text,
        `FAILED: can't read it (${(error as Error).message})`,
      );
    }
    proof = same
      ? 'it reads as the same tokens'
      : 'FAILED: removing its comments would change what it reads as';
  }
  if (text.endsWith('\n') && !result.text.endsWith('\n')) result.text += '\n';
  return {
    kind,
    ...result,
    proof,
    failed: proof.startsWith('FAILED'),
    byHand: NO_PARSER.has(kind),
  };
}

const NO_PARSER = new Set<Kind>(['sql', 'css', 'cstyle', 'hash']);

function failed(kind: Kind, text: string, proof: string): Stripped {
  return { kind, text, removed: [], proof, failed: true, byHand: true };
}

function meaningOf(file: string, kind: Kind, text: string) {
  const ext = extname(file);
  let found: string[];
  if (kind === 'sql') found = sqlMeaning(text);
  else if (kind === 'css')
    found = cStyleMeaning(text, {
      lineComments: false,
      nest: false,
      triple: false,
      tripleEscapes: false,
      templates: false,
      css: true,
    });
  else if (kind === 'cstyle')
    found = cStyleMeaning(text, {
      lineComments: true,
      nest: ext === '.kt' || ext === '.kts',
      backticks: ext === '.kt' || ext === '.kts',
      triple: true,
      tripleEscapes: ext === '.java' || ext === '.gradle',
      templates: ext !== '.java',
      groovy: ext === '.gradle',
    });
  else if (basename(file).startsWith('Dockerfile'))
    found = dockerfileMeaning(text);
  else found = confMeaning(text);
  return found.join('\u0000');
}

export function noParserProves(file: string, text: string) {
  const kind = kindOf(file, text);
  if (!kind) return false;
  return NO_PARSER.has(kind) || (kind === 'shell' && readsItsOwnFile(text));
}

export function sameMeaning(file: string, before: string, after: string) {
  const kind = kindOf(file, before);
  if (!kind) return null;
  if (kind === 'shell') {
    if (!bashCanPrettyPrint()) throw new Error(BASH_TOO_OLD.slice(8));
    const commands = shellCommands(before);
    if (commands === null) throw new Error('bash cannot parse it');
    return commands === shellCommands(after);
  }
  if (kind === 'yaml')
    return python(YAML_DUMP, before) === python(YAML_DUMP, after);
  if (kind === 'python')
    return python(PY_AST, before) === python(PY_AST, after);
  return meaningOf(file, kind, before) === meaningOf(file, kind, after);
}

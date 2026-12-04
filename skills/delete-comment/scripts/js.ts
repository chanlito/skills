// JavaScript and TypeScript: parse with the project's own parser, sort out the
// comments a tool reads, cut the rest, and prove the program is the same.

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, root } from './config';
import { kept as projectKeeps } from './files';

export const JS_EXT = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  '.jsx',
]);
const PLAIN_JS = /\.[cm]?jsx?$/;
const READS_ITS_OWN_SOURCE =
  /readFileSync\(\s*(fileURLToPath\(\s*)?(import\.meta\.url|__filename|process\.argv\[1\])/;

type Position = { line: number; column: number };
export type Comment = {
  type: string;
  value: string;
  range: [number, number];
  loc: { start: Position; end: Position };
};
type Node = { type: string; range: [number, number]; [key: string]: unknown };
export type Ast = Node & { body: Node[]; comments: Comment[] };
export type Parse = (text: string, file: string) => Ast;
type ToolComment = (comment: Comment, filename: string) => boolean;

const TS_PARSER = '@typescript-eslint/typescript-estree';
const SHIPPED_RULE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'rule',
  'no-comments.cjs',
);

const fromProject = () => createRequire(join(root(), 'package.json'));

function installed(name: string) {
  for (let dir = root(); ; dir = dirname(dir)) {
    const folder = join(dir, 'node_modules', name);
    if (existsSync(join(folder, 'package.json'))) return folder;
    if (dirname(dir) === dir) return null;
  }
}

function optional(name: string) {
  const folder = installed(name);
  if (!folder) return null;
  try {
    return createRequire(join(folder, 'package.json'))(name) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

export function parserFor() {
  const ts = optional(TS_PARSER);
  const espree = ts ? null : optional('espree');
  const tsParse = ts?.parse as
    ((text: string, options: object) => Ast) | undefined;
  const espreeParse = espree?.parse as
    ((text: string, options: object) => Ast) | undefined;
  const parse: Parse = (text, file) => {
    const ext = extname(file);
    const jsx = ext !== '.ts' && ext !== '.mts' && ext !== '.cts';
    if (tsParse)
      return tsParse(text, { comment: true, loc: true, range: true, jsx });
    if (!espreeParse || !PLAIN_JS.test(file))
      throw new Error(`no parser for ${file}`);
    const options = (sourceType: string) => ({
      comment: true,
      loc: true,
      range: true,
      ecmaVersion: 'latest',
      sourceType,
      ecmaFeatures: { jsx: true },
    });
    if (ext === '.cjs') return espreeParse(text, options('commonjs'));
    if (ext === '.mjs') return espreeParse(text, options('module'));
    try {
      return espreeParse(text, options('module'));
    } catch {
      return espreeParse(text, options('commonjs'));
    }
  };
  const missing = (files: string[]) => {
    const code = files.filter((file) => JS_EXT.has(extname(file)));
    if (tsParse || !code.length) return null;
    if (espreeParse && code.every((file) => PLAIN_JS.test(file))) return null;
    return espreeParse
      ? `This repo has TypeScript and no TypeScript parser: add ${TS_PARSER} (and typescript) as dev dependencies.`
      : `This repo has no JavaScript parser: add ${TS_PARSER} (and typescript) as dev dependencies, or espree for plain JavaScript.`;
  };
  return {
    parse,
    missing,
    name: tsParse ? TS_PARSER : espreeParse ? 'espree' : 'none',
  };
}

export type LicenceLines = (comments: Comment[]) => Set<Comment>;

export function toolCommentTest(): {
  test: ToolComment;
  licenceLines?: LicenceLines;
  from: string;
} {
  const top = root();
  const set = config().comments.rule;
  const candidates = set
    ? [set]
    : ['tools/eslint/no-comments.cjs', 'tools/eslint/no-comments.js'];
  const found = candidates.find((candidate) =>
    existsSync(isAbsolute(candidate) ? candidate : join(top, candidate)),
  );
  if (!found && !set) {
    const shipped = createRequire(SHIPPED_RULE)(SHIPPED_RULE) as {
      isToolComment: ToolComment;
      licenceLines: LicenceLines;
    };
    return {
      test: shipped.isToolComment,
      licenceLines: shipped.licenceLines,
      from: "the skill's rule/no-comments.cjs",
    };
  }
  const name = found ?? set;
  let rule: { isToolComment?: unknown; licenceLines?: unknown } = {};
  try {
    if (found)
      rule = fromProject()(isAbsolute(found) ? found : join(top, found));
  } catch (error) {
    console.error(`Can't load ${name}: ${(error as Error).message}`);
    process.exit(2);
  }
  if (typeof rule.isToolComment !== 'function') {
    console.error(
      `${name} ${found ? 'exports no isToolComment' : "doesn't exist"}: the scripts need the rule's own test for a tool comment. Export it, or fix comments.rule.`,
    );
    process.exit(2);
  }
  return {
    test: rule.isToolComment as ToolComment,
    licenceLines:
      typeof rule.licenceLines === 'function'
        ? (rule.licenceLines as LicenceLines)
        : undefined,
    from: name,
  };
}

function walk(
  node: unknown,
  visit: (node: Node, parent: Node | null) => void,
  parent: Node | null = null,
) {
  if (!isNode(node)) return;
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (['parent', 'loc', 'range', 'comments', 'tokens'].includes(key))
      continue;
    const child = node[key];
    if (Array.isArray(child)) for (const item of child) walk(item, visit, node);
    else walk(child, visit, node);
  }
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { type?: unknown }).type === 'string' &&
  Array.isArray((value as { range?: unknown }).range);

function onlyContentOfAnEmptyBlock(ast: Ast) {
  const keep = new Set<Comment>();
  const comments = [...ast.comments].sort((a, b) => a.range[0] - b.range[0]);
  const firstFrom = (start: number) => {
    let low = 0;
    let high = comments.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (comments[mid].range[0] < start) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const inside = (node: Node) => {
    for (let i = firstFrom(node.range[0]); i < comments.length; i++) {
      if (comments[i].range[0] >= node.range[1]) break;
      if (comments[i].range[1] <= node.range[1]) keep.add(comments[i]);
    }
  };
  walk(ast, (node, parent) => {
    if (
      node.type === 'BlockStatement' &&
      (node.body as unknown[]).length === 0 &&
      !(parent && /Function|MethodDefinition/.test(parent.type))
    )
      inside(node);
    if (
      node.type === 'SwitchStatement' &&
      (node.cases as unknown[]).length === 0
    )
      inside(node);
  });
  return keep;
}

function emptyJsxContainers(ast: Ast) {
  const ranges: [number, number][] = [];
  walk(ast, (node) => {
    if (
      node.type === 'JSXExpressionContainer' &&
      (node.expression as Node).type === 'JSXEmptyExpression'
    )
      ranges.push(node.range);
  });
  return ranges;
}

function headerComments(ast: Ast, text: string) {
  const header = new Set<Comment>();
  if (!READS_ITS_OWN_SOURCE.test(text)) return header;
  const firstCode = ast.body.length ? ast.body[0].range[0] : text.length;
  for (const comment of ast.comments)
    if (comment.range[1] <= firstCode) header.add(comment);
  return header;
}

export type Kept = { comment: Comment; why: string };

export function sortComments(
  ast: Ast,
  text: string,
  file: string,
  isToolComment: ToolComment,
  keep: RegExp[],
  licenceLines?: LicenceLines,
) {
  const licence = licenceLines?.(ast.comments) ?? new Set<Comment>();
  const emptyBlock = onlyContentOfAnEmptyBlock(ast);
  const header = headerComments(ast, text);
  const drop: Comment[] = [];
  const kept: Kept[] = [];
  for (const comment of ast.comments) {
    if (
      comment.type === 'Hashbang' ||
      comment.type === 'Shebang' ||
      licence.has(comment) ||
      isToolComment(comment, file) ||
      projectKeeps(comment.value, keep)
    )
      kept.push({ comment, why: 'tool' });
    else if (emptyBlock.has(comment))
      kept.push({ comment, why: 'only content of an empty block' });
    else if (header.has(comment))
      kept.push({ comment, why: 'the file prints its own header' });
    else drop.push(comment);
  }
  return { drop, kept };
}

export function removeComments(ast: Ast, text: string, drop: Comment[]) {
  const dropStarts = new Set(drop.map((comment) => comment.range[0]));
  const cuts: [number, number][] = [];
  const covered = new Set<number>();
  for (const [start, end] of emptyJsxContainers(ast)) {
    const inside = ast.comments.filter(
      (comment) => comment.range[0] >= start && comment.range[1] <= end,
    );
    if (
      inside.length &&
      inside.every((comment) => dropStarts.has(comment.range[0]))
    ) {
      cuts.push([start, end]);
      for (const comment of inside) covered.add(comment.range[0]);
    }
  }
  for (const comment of drop)
    if (!covered.has(comment.range[0])) cuts.push(comment.range);
  const mask = new Uint8Array(text.length);
  for (const [start, end] of cuts) mask.fill(1, start, end);
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    let j = text.indexOf('\n', i);
    if (j === -1) j = text.length;
    let touched = false;
    let line = '';
    for (let k = i; k < j; k++) {
      if (mask[k]) touched = true;
      else line += text[k];
    }
    if (!touched) out.push(text.slice(i, j));
    else if (line.trim() !== '') out.push(line.replace(/[ \t]+$/, ''));
    i = j + 1;
  }
  let result = out.join('\n');
  if (text.endsWith('\n') && !result.endsWith('\n')) result += '\n';
  return result.replace(/^\n+/, '');
}

function jsxText(value: string) {
  const lines = value.split(/\r\n|\n|\r/);
  const out: string[] = [];
  lines.forEach((line, i) => {
    let t = line.replace(/\t/g, ' ');
    if (i !== 0) t = t.replace(/^ +/, '');
    if (i !== lines.length - 1) t = t.replace(/ +$/, '');
    if (t) out.push(t);
  });
  return out.join(' ');
}

const POSITION = new Set([
  'loc',
  'range',
  'start',
  'end',
  'comments',
  'tokens',
  'parent',
]);

function withoutComments(node: unknown): unknown {
  if (Array.isArray(node)) {
    const items: Record<string, unknown>[] = [];
    for (const item of node) {
      if (
        isNode(item) &&
        item.type === 'JSXExpressionContainer' &&
        (item.expression as Node).type === 'JSXEmptyExpression'
      )
        continue;
      const clean = withoutComments(item) as Record<string, unknown>;
      if (clean && clean.type === 'JSXText') {
        if (clean.value === '') continue;
        const last = items[items.length - 1];
        if (last && last.type === 'JSXText') {
          last.value = `${last.value}${clean.value}`;
          continue;
        }
      }
      items.push(clean);
    }
    return items;
  }
  if (!node || typeof node !== 'object') return node;
  const typed = typeof (node as { type?: unknown }).type === 'string';
  const type = (node as { type?: string }).type;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (typed) {
      if (
        POSITION.has(key) &&
        ((key !== 'start' && key !== 'end') || typeof value === 'number')
      )
        continue;
      if (key === 'raw' && (type === 'Literal' || type === 'JSXText')) continue;
    }
    out[key] = withoutComments(value);
  }
  if (out.type === 'JSXText') out.value = jsxText(String(out.value));
  if (out.type === 'Literal' && typeof out.value === 'bigint')
    out.value = `${out.value}n`;
  return out;
}

export function sameProgram(
  parse: Parse,
  before: string,
  after: string,
  file: string,
) {
  return (
    JSON.stringify(withoutComments(parse(before, file))) ===
    JSON.stringify(withoutComments(parse(after, file)))
  );
}

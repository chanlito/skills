'use strict';

const DIRECTIVES = [
  /^\s*eslint-disable-(next-)?line\b/,
  /^\s*@ts-(expect-error|ignore|nocheck|check)\b/,
  /^\s*prettier-ignore\b/,
  /^\s*(biome-ignore|deno-lint-ignore|oxlint-(disable|enable)|stylelint-(disable|enable))\b/,
  /^\s*(istanbul|c8|v8) ignore\b/,
  /^\s*(NOSONAR|nosemgrep)\b/,
  /^\/\s*<(reference|amd-module|amd-dependency)\b/,
  /^[#@]\s*source(Mapping)?URL=/,
  /^\s*[#@]__(PURE|NO_SIDE_EFFECTS)__/,
  /^\s*(webpack|turbopack)[A-Z]\w+:/,
  /^\s*@vite-ignore\b/,
  /^\s*lingui-extract-ignore\b/,
  /^\s*#(end)?region\b(?!-)/,
  /^\s*cspell:/,
  /^\s*-\*-.*-\*-\s*$/,
];
const PRAGMAS = [
  /^@(jest|vitest)-environment\b/,
  /^@jsx(ImportSource|Runtime|Frag)?\b/,
  /^@(no)?flow(\s+strict(-local)?)?$/,
  /^@(deprecated|internal|generated)\b/,
];
const LICENCE =
  /^(@license|@preserve|SPDX-License-Identifier|Licensed under\b|Copyright\s*(\([cC]\)|©|\d{4}))/;
const KEEP = [];
const GLOBAL = '[\\w$]+(\\s*:\\s*\\w+)?';
const BLOCK_DIRECTIVES = [
  /^\s*eslint-(disable|enable|env)\b/,
  /^\s*eslint\s+[\w@/-]+\s*:/,
  /^\s*exported\s+[\w$]/,
  new RegExp(`^\\s*globals?\\s+${GLOBAL}(\\s*,\\s*${GLOBAL})*\\s*$`),
  /^!/,
];
const JSDOC_TYPE_TAG =
  /@(type|param|returns?|typedef|template|satisfies|import|callback|property)\b/;
const PLAIN_JAVASCRIPT = /\.[cm]?jsx?$/;

const linesOf = (comment) =>
  comment.value
    .split('\n')
    .map((line) => line.replace(/^\s*\*?\s*/, '').trimEnd());

function isToolComment(comment, filename) {
  if (comment.type === 'Shebang' || comment.type === 'Hashbang') return true;
  if (DIRECTIVES.some((directive) => directive.test(comment.value))) {
    return true;
  }
  const lines = linesOf(comment);
  for (const list of [PRAGMAS, KEEP, [LICENCE]]) {
    if (lines.some((line) => list.some((entry) => entry.test(line)))) {
      return true;
    }
  }
  if (comment.type !== 'Block') return false;
  if (BLOCK_DIRECTIVES.some((directive) => directive.test(comment.value))) {
    return true;
  }
  return (
    comment.value.startsWith('*') &&
    PLAIN_JAVASCRIPT.test(filename) &&
    JSDOC_TYPE_TAG.test(comment.value)
  );
}

function licenceLines(comments) {
  const kept = new Set();
  const lines = comments.filter((comment) => comment.type === 'Line');
  const joined = (i) =>
    lines[i].loc.start.line === lines[i - 1].loc.end.line + 1;
  lines.forEach((comment, i) => {
    if (!LICENCE.test(comment.value.trim())) return;
    kept.add(comment);
    for (let j = i; j > 0 && joined(j); j--) kept.add(lines[j - 1]);
    for (let j = i + 1; j < lines.length && joined(j); j++) kept.add(lines[j]);
  });
  return kept;
}

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  isToolComment,
  licenceLines,
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Ban comments, except the ones a tool reads (lint and type directives, JSDoc types in plain JavaScript) and licence headers.',
    },
    schema: [],
    messages: {
      banned:
        'No comments. Say it in the code (a name, a type, a test), record a decision in docs/adr/, or file an issue for a shortcut.',
    },
  },
  create(context) {
    return {
      Program() {
        const comments = context.sourceCode.getAllComments();
        const licence = licenceLines(comments);
        for (const comment of comments) {
          if (licence.has(comment)) continue;
          if (isToolComment(comment, context.filename)) continue;
          context.report({ loc: comment.loc, messageId: 'banned' });
        }
      },
    };
  },
};

'use strict';

const DIRECTIVES = [
  /^\s*eslint-(disable|enable|env)\b/,
  /^\s*@ts-(expect-error|ignore|nocheck|check)\b/,
  /^\s*prettier-ignore\b/,
  /^\s*(istanbul|c8|v8) ignore\b/,
  /^\/\s*<(reference|amd-module|amd-dependency)\b/,
  /^\s*\*?\s*@(jest|vitest)-environment\b/,
  /^\s*\*?\s*@jsx(ImportSource|Runtime|Frag)?\b/,
  /^\s*\*?\s*@(flow|generated)\b/,
  /^\s*[#@]__(PURE|NO_SIDE_EFFECTS)__/,
  /^\s*webpack[A-Z]\w+:/,
  /^\s*@vite-ignore\b/,
  /^\s*lingui-extract-ignore\b/,
  /^\s*#?\s*(end)?region\b/,
  /^[#@]\s*source(Mapping)?URL=/,
  /^\s*(biome-ignore|oxlint-disable|oxlint-enable|deno-lint-ignore|stylelint-disable|stylelint-enable)/,
  /\bNOSONAR\b|\bnosemgrep\b/,
  /^\s*cspell:/,
  /-\*-.*-\*-/,
  /^\s*\*?\s*(@license|@preserve|Copyright \(c\)|SPDX-License-Identifier)/,
];
const BLOCK_DIRECTIVES = [/^\s*globals?\s/, /^!/];
const JSDOC_TYPE_TAG =
  /@(type|param|returns?|typedef|template|satisfies|import|callback|property)\b/;
const PLAIN_JAVASCRIPT = /\.[cm]?jsx?$/;

function isToolComment(comment, filename) {
  if (comment.type === 'Shebang') return true;
  if (DIRECTIVES.some((directive) => directive.test(comment.value))) {
    return true;
  }
  if (
    comment.type === 'Block' &&
    BLOCK_DIRECTIVES.some((directive) => directive.test(comment.value))
  ) {
    return true;
  }
  return (
    comment.type === 'Block' &&
    comment.value.startsWith('*') &&
    PLAIN_JAVASCRIPT.test(filename) &&
    JSDOC_TYPE_TAG.test(comment.value)
  );
}

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  isToolComment,
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Ban comments, except the ones a tool reads (lint and type directives, JSDoc types in plain JavaScript).',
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
        for (const comment of context.sourceCode.getAllComments()) {
          if (isToolComment(comment, context.filename)) continue;
          context.report({ loc: comment.loc, messageId: 'banned' });
        }
      },
    };
  },
};

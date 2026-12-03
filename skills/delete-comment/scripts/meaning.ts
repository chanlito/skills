// What a SQL, CSS, Kotlin, Java, Gradle, Dockerfile or config file means,
// as the tokens left once its comments are set aside, with strings,
// heredocs and hints kept whole. It shares no code with the stripper, so
// it can catch the stripper's mistakes. It throws when it can't finish.

type Options = {
  lineComments: boolean;
  nest: boolean;
  triple: boolean;
  templates: boolean;
};

const unfinished = (what: string, at: number, text: string) =>
  new Error(
    `${what} that never ends, from line ${text.slice(0, at).split('\n').length}`,
  );

function tokens(
  text: string,
  read: (i: number, push: (token: string) => void) => number | null,
) {
  const out: string[] = [];
  let word = '';
  const flush = () => {
    if (word) out.push(word);
    word = '';
  };
  const push = (token: string) => {
    flush();
    out.push(token);
  };
  let i = 0;
  while (i < text.length) {
    const next = read(i, push);
    if (next === null) {
      if (/\s/.test(text[i])) flush();
      else word += text[i];
      i++;
    } else if (next < 0) {
      flush();
      i = -next;
    } else {
      word += text.slice(i, next);
      i = next;
    }
  }
  flush();
  return out;
}

function blockEnd(text: string, i: number, nest: boolean) {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text.startsWith('/*', j)) {
      depth = nest ? depth + 1 : 1;
      j++;
    } else if (text.startsWith('*/', j)) {
      depth--;
      j++;
      if (depth === 0) return j + 1;
    }
  }
  throw unfinished('A block comment', i, text);
}

function quotedEnd(
  text: string,
  i: number,
  quote: string,
  { backslash = true, doubled = false, templates = false } = {},
): number {
  for (let j = i + quote.length; j < text.length; j++) {
    if (backslash && text[j] === '\\') {
      j++;
    } else if (templates && text.startsWith('${', j)) {
      j = codeEnd(text, j + 2) - 1;
    } else if (text.startsWith(quote, j)) {
      if (doubled && text.startsWith(quote, j + quote.length)) {
        j += quote.length;
        continue;
      }
      return j + quote.length;
    }
  }
  throw unfinished('A string', i, text);
}

function codeEnd(text: string, i: number): number {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (c === '"' || c === "'")
      j = quotedEnd(text, j, c, { templates: true }) - 1;
    else if (c === '{') depth++;
    else if (c === '}' && depth-- === 0) return j + 1;
  }
  throw unfinished('A string template', i, text);
}

export function cStyleMeaning(text: string, options: Options) {
  return tokens(text, (i) => {
    if (options.lineComments && text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      return -(end < 0 ? text.length : end);
    }
    if (text.startsWith('/*', i)) return -blockEnd(text, i, options.nest);
    for (const triple of ['"""', "'''"])
      if (options.triple && text.startsWith(triple, i))
        return quotedEnd(text, i, triple, {
          backslash: false,
          templates: options.templates,
        });
    if (text[i] === '"' || text[i] === "'")
      return quotedEnd(text, i, text[i], { templates: options.templates });
    return null;
  });
}

export function sqlMeaning(text: string) {
  return tokens(text, (i, push) => {
    if (text.startsWith('--', i)) {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      if (text[i + 2] === '+') push(text.slice(i, stop).trim());
      return -stop;
    }
    if (text.startsWith('/*+', i)) {
      const stop = blockEnd(text, i, false);
      push(text.slice(i, stop));
      return -stop;
    }
    if (text.startsWith('/*', i)) return -blockEnd(text, i, true);
    const c = text[i];
    if (c === "'")
      return quotedEnd(text, i, "'", {
        doubled: true,
        backslash: /[eE]$/.test(text.slice(i - 1, i)),
      });
    if (c === '"' || c === '`')
      return quotedEnd(text, i, c, { doubled: true, backslash: false });
    const dollar = /^\$([A-Za-z_]\w*)?\$/.exec(text.slice(i, i + 64));
    if (dollar && !/[\w$]/.test(text[i - 1] ?? '')) {
      const end = text.indexOf(dollar[0], i + dollar[0].length);
      if (end < 0) throw unfinished('A dollar-quoted string', i, text);
      return end + dollar[0].length;
    }
    return null;
  });
}

export function confMeaning(text: string) {
  return tokens(text, (i) => {
    const c = text[i];
    if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) {
      const end = text.indexOf('\n', i);
      return -(end < 0 ? text.length : end);
    }
    if (c === '"' || c === "'") return quotedEnd(text, i, c);
    return null;
  });
}

export function dockerfileMeaning(text: string) {
  const out: string[] = [];
  const heredocs: { word: string; tabs: boolean }[] = [];
  let directives = true;
  for (const line of text.split('\n')) {
    const open = heredocs[0];
    if (open) {
      out.push(`\u0001${line}`);
      if ((open.tabs ? line.replace(/^\t+/, '') : line) === open.word)
        heredocs.shift();
      continue;
    }
    if (/^\s*#/.test(line)) {
      if (directives && /^#\s*\w+\s*=/.test(line)) out.push(line.trim());
      else directives = false;
      continue;
    }
    directives = false;
    if (line.trim() === '') continue;
    out.push(line.trim());
    for (const m of line.matchAll(/<<(-?)(["']?)([A-Za-z_]\w*)\2/g))
      heredocs.push({ tabs: m[1] === '-', word: m[3] });
  }
  if (heredocs.length)
    throw new Error(`A heredoc ${heredocs[0].word} that never ends`);
  return out;
}

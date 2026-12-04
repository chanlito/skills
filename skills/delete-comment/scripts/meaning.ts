// What a SQL, CSS, Kotlin, Java, Gradle, Dockerfile or config file means,
// as the tokens left once its comments are set aside, with strings,
// heredocs and hints kept whole. It is a reader, not a parser: it checks
// an edit made by hand and never decides what gets written. It throws
// when it can't finish.

type Options = {
  lineComments: boolean;
  nest: boolean;
  triple: boolean;
  tripleEscapes: boolean;
  templates: boolean;
  css?: boolean;
  groovy?: boolean;
  backticks?: boolean;
};

const lineOf = (text: string, at: number) =>
  text.slice(0, at).split('\n').length;
const unknown = (what: string, at: number, text: string) =>
  new Error(
    `${what} on line ${lineOf(text, at)}, which this reader can't tell from a comment`,
  );

const unfinished = (what: string, at: number, text: string) =>
  new Error(`${what} that never ends, from line ${lineOf(text, at)}`);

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
    if (options.groovy && text.startsWith('$/', i))
      throw unknown('A dollar-slashy string', i, text);
    if (options.groovy && text[i] === '\\' && text[i + 1] === '/')
      throw unknown('An escaped slash', i, text);
    if (options.backticks && text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      const line = text.indexOf('\n', i);
      if (end < 0 || (line >= 0 && line < end))
        throw unfinished('A backtick name', i, text);
      return end + 1;
    }
    if (options.lineComments && text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      return -(end < 0 ? text.length : end);
    }
    if (text.startsWith('/*', i)) {
      const before = text.slice(Math.max(0, i - 40), i);
      if (options.groovy && /([=(,~:[]|\breturn)\s*$/.test(before))
        throw unknown('What may be a slashy string', i, text);
      return -blockEnd(text, i, options.nest);
    }
    if (options.css && /^url\($/i.test(text.slice(i, i + 4))) {
      let j = i + 4;
      while (/\s/.test(text[j] ?? '')) j++;
      if (text[j] !== '"' && text[j] !== "'") {
        const end = text.indexOf(')', j);
        if (end < 0) throw unfinished('A url()', i, text);
        return end + 1;
      }
    }
    for (const triple of ['"""', "'''"])
      if (options.triple && text.startsWith(triple, i))
        return quotedEnd(text, i, triple, {
          backslash: options.tripleEscapes,
          templates: options.templates,
        });
    if (text[i] === '"' || text[i] === "'")
      return quotedEnd(text, i, text[i], { templates: options.templates });
    return null;
  });
}

const Q_CLOSE: Record<string, string> = {
  '[': ']',
  '(': ')',
  '{': '}',
  '<': '>',
};

export function sqlMeaning(text: string) {
  return tokens(text, (i, push) => {
    if (text.startsWith('--', i)) {
      const next = text[i + 2];
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      if (next === '+') {
        push(text.slice(i, stop).trim());
        return -stop;
      }
      if (next === undefined || /\s/.test(next)) return -stop;
      return i + 2;
    }
    if (text.startsWith('/*+', i)) {
      const stop = blockEnd(text, i, false);
      push(text.slice(i, stop));
      return -stop;
    }
    if (text.startsWith('/*', i)) return -blockEnd(text, i, true);
    const c = text[i];
    const q = /^[nN]?[qQ]'/.exec(text.slice(i, i + 3));
    if (q && !/[\w$]/.test(text[i - 1] ?? '')) {
      const open = text[i + q[0].length] ?? '';
      const close = Q_CLOSE[open] ?? open;
      const end = text.indexOf(`${close}'`, i + q[0].length + 1);
      if (!open || end < 0) throw unfinished('A q-quoted string', i, text);
      return end + 2;
    }
    if (c === "'" || c === '"' || c === '`') {
      const escapes = c === "'" && /[eE]$/.test(text.slice(i - 1, i));
      const end = quotedEnd(text, i, c, { doubled: true, backslash: escapes });
      if (!escapes && text.slice(i, end).includes(`\\${c}`))
        throw unknown('A backslash before a quote', i, text);
      return end;
    }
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
  return tokens(text, (i, push) => {
    const c = text[i];
    if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      const start = text.lastIndexOf('\n', i - 1) + 1;
      if (text.slice(start, i).trim() !== '')
        push(text.slice(i, stop).trimEnd());
      return -stop;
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
    out.push(line.trimEnd());
    for (const m of line.matchAll(/<<(-?)(["']?)([A-Za-z_]\w*)\2/g))
      heredocs.push({ tabs: m[1] === '-', word: m[3] });
  }
  if (heredocs.length)
    throw new Error(`A heredoc ${heredocs[0].word} that never ends`);
  return out;
}

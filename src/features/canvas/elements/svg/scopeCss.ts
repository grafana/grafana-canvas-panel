type IdRenamer = (id: string) => string | undefined;

interface CssBlock {
  prelude: string;
  body?: string;
}

const NESTED_AT_RULES = new Set(['media', 'supports', 'container', 'layer']);
const OPAQUE_AT_RULES = new Set(['keyframes', '-webkit-keyframes', 'font-face', 'property', 'counter-style']);
const URL_REF = /url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g;

/**
 * Restricts every selector in an inline SVG <style> to the given scope selector.
 * Inline SVG styles otherwise apply to the whole Grafana page.
 */
export function scopeCss(css: string, scope: string, renameId: IdRenamer): string {
  return splitBlocks(stripComments(css))
    .map((block) => scopeBlock(block, scope, renameId))
    .filter(Boolean)
    .join('\n');
}

export function rewriteUrlRefs(value: string, renameId: IdRenamer): string {
  return value.replace(URL_REF, (match, quote: string, id: string) => {
    const renamed = renameId(id);
    return renamed ? `url(${quote}#${renamed}${quote})` : match;
  });
}

function scopeBlock(block: CssBlock, scope: string, renameId: IdRenamer): string {
  const { prelude, body } = block;
  if (body === undefined) {
    // Statement at-rules (@import, @charset, @namespace) can load external content or affect the page.
    return '';
  }

  if (prelude.startsWith('@')) {
    const name = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase() ?? '';
    if (NESTED_AT_RULES.has(name)) {
      return `${prelude}{${scopeCss(body, scope, renameId)}}`;
    }
    if (OPAQUE_AT_RULES.has(name)) {
      return `${prelude}{${body}}`;
    }
    return '';
  }

  const selectors = splitTopLevel(prelude, ',')
    .map((selector) => selector.trim())
    .filter(Boolean)
    .map((selector) => `${scope} ${renameSelectorIds(selector, renameId)}`);

  if (!selectors.length) {
    return '';
  }
  return `${selectors.join(', ')}{${rewriteUrlRefs(body, renameId)}}`;
}

function renameSelectorIds(selector: string, renameId: IdRenamer): string {
  return selector.replace(/#([A-Za-z_][\w-]*)/g, (match, id: string) => {
    const renamed = renameId(id);
    return renamed ? `#${renamed}` : match;
  });
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function skipString(text: string, start: number): number {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length && text[i] !== quote) {
    i += text[i] === '\\' ? 2 : 1;
  }
  return i + 1;
}

function findBlockEnd(text: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
    i++;
  }
  return text.length;
}

function splitBlocks(css: string): CssBlock[] {
  const blocks: CssBlock[] = [];
  let start = 0;
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      i = skipString(css, i);
      continue;
    }
    if (ch === ';') {
      const prelude = css.slice(start, i).trim();
      if (prelude) {
        blocks.push({ prelude });
      }
      start = ++i;
      continue;
    }
    if (ch === '{') {
      const end = findBlockEnd(css, i);
      blocks.push({ prelude: css.slice(start, i).trim(), body: css.slice(i + 1, end) });
      start = i = end + 1;
      continue;
    }
    i++;
  }
  return blocks;
}

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
      continue;
    }
    if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth--;
    } else if (ch === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  parts.push(text.slice(start));
  return parts;
}

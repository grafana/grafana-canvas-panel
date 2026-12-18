type IdRenamer = (id: string) => string | undefined;

// Only plain ids are renamed, so a renamed id can never break out of the url() string it lands in.
const URL_REF = /url\(\s*(['"]?)#([\w.:-]+)\1\s*\)/g;
const URL_TOKEN = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
const REQUEST_FUNCTION = /(?:image-set|src)\(/i;
const ANIMATION_PROPERTY = /^(?:-webkit-)?animation(?:-name)?$/;

/**
 * Restricts every selector in an inline SVG <style> to the given scope selector. Inline SVG
 * styles otherwise apply to the whole Grafana page.
 *
 * The CSS is parsed by the browser instead of split by hand, so the rules that get scoped are
 * exactly the rules the browser applies, escapes and url() tokens included. Anything that can reach
 * past the diagram is dropped: @import, @font-face (font families are page-wide), other at-rules,
 * and declarations that load anything but a #fragment or data: URL. The result is parsed again and
 * discarded entirely if any rule ended up unscoped.
 */
export function scopeCss(
  css: string,
  scope: string,
  renameId: IdRenamer,
  renameKeyframes: IdRenamer = () => undefined
): string {
  const rules = parseRules(css);
  if (!rules) {
    return '';
  }
  const scoped = scopeRules(rules, scope, { renameId, renameKeyframes }).join('\n');
  const reparsed = parseRules(scoped);
  return reparsed && allScoped(reparsed, scope) ? scoped : '';
}

/** Names of the @keyframes a stylesheet defines, including inside @media and @supports. */
export function findKeyframeNames(css: string): string[] {
  const collect = (rules: CSSRule[]): string[] =>
    rules.flatMap((rule) => {
      const name = atRuleName(rule);
      if (name === 'keyframes' || name === '-webkit-keyframes') {
        return [(rule as CSSKeyframesRule).name];
      }
      return name === 'media' || name === 'supports' ? collect(Array.from((rule as CSSGroupingRule).cssRules)) : [];
    });
  return collect(parseRules(css) ?? []);
}

/**
 * Renames keyframe references in an animation value. Only exact names the renamer knows are
 * replaced, so timing keywords and keyframes the diagram does not define are left alone.
 */
export function renameAnimationNames(value: string, renameKeyframes: IdRenamer): string {
  return value.replace(/-?[A-Za-z_][\w-]*/g, (name) => renameKeyframes(name) ?? name);
}

export function rewriteUrlRefs(value: string, renameId: IdRenamer): string {
  return value.replace(URL_REF, (match, quote: string, id: string) => {
    const renamed = renameId(id);
    return renamed ? `url(${quote}#${renamed}${quote})` : match;
  });
}

function parseRules(css: string): CSSRule[] | undefined {
  if (typeof CSSStyleSheet === 'undefined' || typeof CSSStyleSheet.prototype.replaceSync !== 'function') {
    return undefined;
  }
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return Array.from(sheet.cssRules);
  } catch {
    return undefined;
  }
}

function atRuleName(rule: CSSRule): string | undefined {
  return /^@([\w-]+)/.exec(rule.cssText)?.[1]?.toLowerCase();
}

function isStyleRule(rule: CSSRule): rule is CSSStyleRule {
  return 'selectorText' in rule && 'style' in rule;
}

interface Renamers {
  renameId: IdRenamer;
  renameKeyframes: IdRenamer;
}

function scopeRules(rules: CSSRule[], scope: string, renamers: Renamers): string[] {
  const out: string[] = [];
  for (const rule of rules) {
    const name = atRuleName(rule);
    if (!name) {
      if (!isStyleRule(rule)) {
        continue;
      }
      const selectors = splitTopLevel(rule.selectorText, ',')
        .map((selector) => selector.trim())
        .filter(Boolean)
        .map((selector) => `${scope} ${renameSelectorIds(selector, renamers.renameId)}`);
      const body = scopeDeclarations(rule.style, renamers);
      if (selectors.length && body) {
        out.push(`${selectors.join(', ')}{${body}}`);
      }
    } else if (name === 'media' || name === 'supports') {
      const condition =
        name === 'media' ? (rule as CSSMediaRule).media.mediaText : (rule as CSSSupportsRule).conditionText;
      const inner = scopeRules(Array.from((rule as CSSGroupingRule).cssRules), scope, renamers);
      if (inner.length) {
        out.push(`@${name} ${condition}{${inner.join('\n')}}`);
      }
    } else if (name === 'keyframes' || name === '-webkit-keyframes') {
      const keyframes = rule as CSSKeyframesRule;
      const frames = Array.from(keyframes.cssRules).map((frame) => {
        const { keyText, style } = frame as CSSKeyframeRule;
        return `${keyText}{${scopeDeclarations(style, renamers)}}`;
      });
      const keyframesName = renamers.renameKeyframes(keyframes.name) ?? keyframes.name;
      out.push(`@${name} ${CSS.escape(keyframesName)}{${frames.join('')}}`);
    }
  }
  return out;
}

function scopeDeclarations(style: CSSStyleDeclaration, { renameId, renameKeyframes }: Renamers): string {
  const declarations: string[] = [];
  for (let i = 0; i < style.length; i++) {
    const property = style[i];
    const value = style.getPropertyValue(property);
    if (loadsExternalResource(value)) {
      continue;
    }
    const important = style.getPropertyPriority(property) ? ' !important' : '';
    const scoped = ANIMATION_PROPERTY.test(property)
      ? renameAnimationNames(value, renameKeyframes)
      : rewriteUrlRefs(value, renameId);
    declarations.push(`${property}: ${scoped}${important};`);
  }
  return declarations.join(' ');
}

/** True when a CSS value could load anything other than a #fragment or data: URL. */
export function loadsExternalResource(value: string): boolean {
  // An escape can spell url( or image-set( so that no pattern here matches, e.g. u\72l(...).
  if (value.includes('\\') || REQUEST_FUNCTION.test(value)) {
    return true;
  }
  for (const [, , target] of value.matchAll(URL_TOKEN)) {
    const url = target.trim();
    if (!url.startsWith('#') && !/^data:/i.test(url)) {
      return true;
    }
  }
  return false;
}

function allScoped(rules: CSSRule[], scope: string): boolean {
  return rules.every((rule) => {
    const name = atRuleName(rule);
    if (!name) {
      return (
        isStyleRule(rule) &&
        splitTopLevel(rule.selectorText, ',').every((selector) => selector.trim().startsWith(`${scope} `))
      );
    }
    if (name === 'media' || name === 'supports') {
      return allScoped(Array.from((rule as CSSGroupingRule).cssRules), scope);
    }
    return name === 'keyframes' || name === '-webkit-keyframes';
  });
}

function renameSelectorIds(selector: string, renameId: IdRenamer): string {
  return selector.replace(/#([A-Za-z_][\w-]*)/g, (match, id: string) => {
    const renamed = renameId(id);
    return renamed ? `#${renamed}` : match;
  });
}

function skipString(text: string, start: number): number {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length && text[i] !== quote) {
    i += text[i] === '\\' ? 2 : 1;
  }
  return i + 1;
}

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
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

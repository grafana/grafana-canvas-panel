import { findKeyframeNames, loadsExternalResource, renameAnimationNames, rewriteUrlRefs, scopeCss } from './scopeCss';

const SCOPE = '[data-svg-scope="s1"]';
const ids: Record<string, string> = { page: 's1-page', glow: 's1-glow' };
const renameId = (id: string) => ids[id];

describe('scopeCss', () => {
  it('prefixes every selector in a selector list', () => {
    expect(scopeCss('rect, .label text { fill: red; }', SCOPE, renameId)).toBe(
      `${SCOPE} rect, ${SCOPE} .label text{fill: red;}`
    );
  });

  it('renames id selectors that were scoped and leaves unknown ids alone', () => {
    expect(scopeCss('#page > svg, #other { display: none; }', SCOPE, renameId)).toBe(
      `${SCOPE} #s1-page > svg, ${SCOPE} #other{display: none;}`
    );
  });

  it('rewrites url(#id) references but not hex colors', () => {
    expect(scopeCss('g { filter: url("#glow"); color: #fff; }', SCOPE, renameId)).toBe(
      `${SCOPE} g{filter: url("#s1-glow"); color: #fff;}`
    );
  });

  it('keeps keyframes and the draw.io light-dark @supports block', () => {
    const css =
      '@keyframes ge-flow { to { stroke-dashoffset: 0; } } @supports (color: light-dark(#000, #fff)) { text { color: light-dark(#000, #fff); } }';
    expect(scopeCss(css, SCOPE, renameId)).toBe(
      `@keyframes ge-flow{to{stroke-dashoffset: 0;}}\n@supports (color: light-dark(#000, #fff)){${SCOPE} text{color: light-dark(#000, #fff);}}`
    );
  });

  it('renames keyframes it is told about, and the animations that use them', () => {
    const renameKeyframes = (name: string) => (name === 'pulse' ? 's1-pulse' : undefined);
    const css =
      '@keyframes pulse { to { opacity: 0; } } rect { animation-name: pulse; } text { animation-name: page-spin; }';

    const scoped = scopeCss(css, SCOPE, renameId, renameKeyframes);

    expect(scoped).toContain('@keyframes s1-pulse{');
    expect(scoped).toContain(`${SCOPE} rect{animation-name: s1-pulse;}`);
    expect(scoped).toContain(`${SCOPE} text{animation-name: page-spin;}`);
  });

  it('scopes rules nested in @media', () => {
    expect(scopeCss('@media (prefers-color-scheme: dark) { text { fill: white; } }', SCOPE, renameId)).toBe(
      `@media (prefers-color-scheme: dark){${SCOPE} text{fill: white;}}`
    );
  });

  it('drops @import, @font-face and other at-rules that reach past the diagram', () => {
    const css =
      '@import url(https://evil.example/x.css); @font-face { font-family: Inter; src: url(data:font/woff2;base64,AA); } @page { margin: 0 } body { display: none }';
    expect(scopeCss(css, SCOPE, renameId)).toBe(`${SCOPE} body{display: none;}`);
  });

  it('drops declarations that load external URLs and keeps fragment and data URLs', () => {
    const css =
      'input[value^="a"] { background: url(https://evil.example/a); fill: url(#glow); } image { mask: url("data:image/png;base64,AA"); cursor: image-set("https://evil.example/c.png" 1x); }';
    expect(scopeCss(css, SCOPE, renameId)).toBe(
      `${SCOPE} input[value^="a"]{fill: url(#s1-glow);}\n${SCOPE} image{mask: url("data:image/png;base64,AA");}`
    );
  });

  it('does not split on commas inside attribute selector strings', () => {
    expect(scopeCss('text[data-x="a,{b}"] { fill: red; }', SCOPE, renameId)).toBe(
      `${SCOPE} text[data-x="a,{b}"]{fill: red;}`
    );
  });

  // Escapes depend on the browser's parser; jsdom rejects them, so these only check that nothing
  // unscoped comes out. The Playwright test checks the same inputs in a real browser.
  it.each([['a{color:red\\}} body{display:none}'], ['a\\{}{color:red} body{display:none}']])(
    'never emits unscoped rules for escaped braces: %s',
    (css) => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      expect(scopeCss(css, SCOPE, renameId)).not.toMatch(/(^|\})\s*body/);
    }
  );
});

describe('findKeyframeNames', () => {
  it('finds keyframes at the top level and inside @media', () => {
    expect(
      findKeyframeNames(
        '@keyframes a { to { opacity: 0 } } @media (min-width: 1px) { @keyframes b { to { opacity: 1 } } }'
      )
    ).toEqual(['a', 'b']);
  });
});

describe('renameAnimationNames', () => {
  it('renames only names the renamer knows, leaving timing keywords alone', () => {
    const rename = (name: string) => (name === 'flow' ? 's1-flow' : undefined);
    expect(renameAnimationNames('stroke: red; animation: 500ms linear 0s infinite flow', rename)).toBe(
      'stroke: red; animation: 500ms linear 0s infinite s1-flow'
    );
  });
});

describe('loadsExternalResource', () => {
  it.each([
    'url(https://evil.example/a.png)',
    `url('//evil.example/a.png')`,
    'image-set("https://evil.example/a.png" 1x)',
    'src("https://evil.example/f.woff2")',
    // The escape spells url( for the browser but for no pattern.
    'u\\72l(https://evil.example/a.png)',
  ])('flags %s', (value) => {
    expect(loadsExternalResource(value)).toBe(true);
  });

  it.each(['url(#glow)', `url("data:image/png;base64,AA")`, 'light-dark(#000, #fff)', 'rgb(0, 128, 0)'])(
    'allows %s',
    (value) => {
      expect(loadsExternalResource(value)).toBe(false);
    }
  );
});

describe('rewriteUrlRefs', () => {
  it('handles unquoted, single and double quoted references', () => {
    expect(rewriteUrlRefs(`url(#glow) url('#glow') url("#page") url(#missing)`, renameId)).toBe(
      `url(#s1-glow) url('#s1-glow') url("#s1-page") url(#missing)`
    );
  });
});

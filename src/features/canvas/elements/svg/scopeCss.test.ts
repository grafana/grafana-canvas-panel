import { rewriteUrlRefs, scopeCss } from './scopeCss';

const SCOPE = '[data-svg-scope="s1"]';
const ids: Record<string, string> = { page: 's1-page', glow: 's1-glow' };
const renameId = (id: string) => ids[id];

describe('scopeCss', () => {
  it('prefixes every selector in a selector list', () => {
    expect(scopeCss('rect, .label text { fill: red; }', SCOPE, renameId)).toBe(
      `${SCOPE} rect, ${SCOPE} .label text{ fill: red; }`
    );
  });

  it('renames id selectors that were scoped and leaves unknown ids alone', () => {
    expect(scopeCss('#page > svg, #other { display: none; }', SCOPE, renameId)).toBe(
      `${SCOPE} #s1-page > svg, ${SCOPE} #other{ display: none; }`
    );
  });

  it('rewrites url(#id) references but not hex colors', () => {
    expect(scopeCss('g { filter: url("#glow"); color: #fff; }', SCOPE, renameId)).toBe(
      `${SCOPE} g{ filter: url("#s1-glow"); color: #fff; }`
    );
  });

  it('keeps keyframes and font-face rules intact', () => {
    const css =
      '@keyframes ge-flow { to { stroke-dashoffset: 0; } } @font-face { font-family: X; src: url(data:font/woff2;base64,AA); }';
    expect(scopeCss(css, SCOPE, renameId)).toBe(
      '@keyframes ge-flow{ to { stroke-dashoffset: 0; } }\n@font-face{ font-family: X; src: url(data:font/woff2;base64,AA); }'
    );
  });

  it('scopes rules nested in @media and @supports', () => {
    expect(scopeCss('@media (prefers-color-scheme: dark) { text { fill: white; } }', SCOPE, renameId)).toBe(
      `@media (prefers-color-scheme: dark){${SCOPE} text{ fill: white; }}`
    );
  });

  it('drops @import and unknown at-rules so diagrams cannot load or restyle page-level content', () => {
    expect(
      scopeCss('@import url(https://evil.example/x.css); @page { margin: 0 } body { display: none }', SCOPE, renameId)
    ).toBe(`${SCOPE} body{ display: none }`);
  });

  it('does not split on braces or commas inside strings', () => {
    expect(scopeCss('text[data-x="a,{b}"] { content: "}"; }', SCOPE, renameId)).toBe(
      `${SCOPE} text[data-x="a,{b}"]{ content: "}"; }`
    );
  });
});

describe('rewriteUrlRefs', () => {
  it('handles unquoted, single and double quoted references', () => {
    expect(rewriteUrlRefs(`url(#glow) url('#glow') url("#page") url(#missing)`, renameId)).toBe(
      `url(#s1-glow) url('#s1-glow') url("#s1-page") url(#missing)`
    );
  });
});

import { readFileSync } from 'fs';
import { join } from 'path';

import { getSvgInfo, prepareSvgMarkup, readSvgInfo, slimSvg, SvgFit } from './sanitize';

const drawioSample = readFileSync(join(__dirname, 'testdata', 'drawio-sample.svg'), 'utf8');

function render(markup: string): HTMLDivElement {
  const container = document.createElement('div');
  container.setAttribute('data-svg-scope', 's1');
  // Test-only: inspecting the sanitizer output through the same parser the panel uses.
  container.innerHTML = markup;
  return container;
}

describe('prepareSvgMarkup security', () => {
  it('removes scripts, event handlers and javascript: links', () => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
        <script>alert(2)</script>
        <a href="javascript:alert(3)"><rect width="10" height="10" onclick="alert(4)"/></a>
      </svg>`,
      's1'
    );

    expect(markup).not.toMatch(/script|onload|onclick|javascript:/i);
    expect(render(markup).querySelector('rect')).not.toBeNull();
  });

  it('sanitizes HTML inside foreignObject labels', () => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="100" height="20">
        <div xmlns="http://www.w3.org/1999/xhtml">Safe<img src="x" onerror="alert(1)"/><script>alert(2)</script><iframe src="https://evil.example"></iframe><form><input/></form><embed src="x"/><object data="x"></object></div>
      </foreignObject></svg>`,
      's1'
    );

    const fo = render(markup).querySelector('foreignObject');
    expect(fo?.textContent).toContain('Safe');
    expect(markup).not.toMatch(/onerror|<script|<iframe|<form|<input|<embed|<object/i);
  });

  it('does not let a nested svg inside a label bypass the SVG sanitizer', () => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10">
        <div xmlns="http://www.w3.org/1999/xhtml"><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg></div>
      </foreignObject></svg>`,
      's1'
    );

    expect(markup).not.toMatch(/onload|<script/i);
  });

  // Labels are serialized as XML and parsed again as HTML, which is where mutation XSS comes from.
  it.each([
    ['noscript', '<noscript><p title="&lt;/noscript&gt;&lt;img src=x onerror=alert(1)&gt;">x</p></noscript>'],
    ['title', '<title>&lt;/title&gt;&lt;img src=x onerror=alert(1)&gt;</title>'],
    ['textarea', '<textarea>&lt;/textarea&gt;&lt;img src=x onerror=alert(1)&gt;</textarea>'],
    ['style', '<style>&lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;</style>'],
    ['a comment', '<!--</div><img src="x" onerror="alert(1)"/>-->'],
  ])('does not let markup hidden in a label %s come alive', (_, label) => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10">
        <div xmlns="http://www.w3.org/1999/xhtml">${label}</div>
      </foreignObject></svg>`,
      's1'
    );

    const container = render(markup);
    expect(container.querySelector('foreignObject div')).not.toBeNull();
    const elements = Array.from(container.querySelectorAll('*'));
    expect(elements.filter((el) => /^(script|img|iframe|object|embed)$/i.test(el.tagName))).toEqual([]);
    const attributes = elements.flatMap((el) => Array.from(el.attributes));
    expect(attributes.filter((attr) => /^on/i.test(attr.name) || /javascript:/i.test(attr.value))).toEqual([]);
  });

  it('removes every reference that would request something from outside the diagram', () => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
        <image class="a" href="https://evil.example/1.png"/>
        <image class="b" xlink:href="https://evil.example/2.png"/>
        <rect class="c" style="fill: url(https://evil.example/3.svg#p); stroke: red"/>
        <rect class="d" style="background-image: url('https://evil.example/4.png')"/>
        <rect class="e" fill="url(https://evil.example/5.svg#p)"/>
        <foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml">
          <img class="f" src="https://evil.example/6.png" srcset="https://evil.example/7.png 2x"/>
        </div></foreignObject>
      </svg>`,
      's1'
    );

    expect(markup).not.toContain('evil.example');
    const container = render(markup);
    expect(container.querySelectorAll('image')).toHaveLength(2);
    expect(container.querySelector('.f')).not.toBeNull();
  });

  it('keeps data: images, internal references and link targets', () => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
        <defs><linearGradient id="g"/></defs>
        <image xlink:href="data:image/png;base64,AAAA"/>
        <rect fill="url(#g)" style="stroke: light-dark(#000, #fff)"/>
        <a xlink:href="https://grafana.com/docs"><text>Docs</text></a>
      </svg>`,
      's1'
    );

    const container = render(markup);
    expect(container.querySelector('image')?.getAttribute('xlink:href')).toBe('data:image/png;base64,AAAA');
    expect(container.querySelector('rect')?.getAttribute('fill')).toBe('url(#s1-g)');
    expect(container.querySelector('rect')?.getAttribute('style')).toContain('light-dark');
    expect(container.querySelector('a')?.getAttribute('xlink:href')).toBe('https://grafana.com/docs');
  });

  it('keeps label CSS that uses characters escaped in markup, scoped like the rest of the diagram', () => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10">
        <div xmlns="http://www.w3.org/1999/xhtml"><style>.pa &gt; .ch { color: red }</style><div class="pa"><span class="ch">x</span></div></div>
      </foreignObject></svg>`,
      's1'
    );

    const container = render(markup);
    expect(container.querySelector('foreignObject style')).toBeNull();
    const css = Array.from(container.querySelectorAll('style'), (style) => style.textContent).join('\n');
    expect(css).toContain('[data-svg-scope="s1"] .pa > .ch{color: red;}');
  });

  it('only restores <use> elements that point inside the diagram', () => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
        <defs><symbol id="icon"><circle r="5"/></symbol></defs>
        <use xlink:href="#icon" x="10" y="10"/>
        <use href="https://evil.example/sprite.svg#x"/>
        <use href="#icon" x="javascript:alert(1)"/>
      </svg>`,
      's1'
    );

    const uses = render(markup).querySelectorAll('use');
    expect(uses).toHaveLength(2);
    expect(uses[0].getAttribute('href')).toBe('#s1-icon');
    expect(uses[0].getAttribute('x')).toBe('10');
    expect(uses[1].hasAttribute('x')).toBe(false);
    expect(markup).not.toContain('evil.example');
  });

  it('strips root styles that could escape the element box', () => {
    const markup = prepareSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg" style="position: fixed; inset: 0; z-index: 9999; background-color: red"><rect/></svg>`,
      's1'
    );

    const style = render(markup).querySelector('svg')?.getAttribute('style') ?? '';
    expect(style).not.toMatch(/position|z-index|inset/);
  });

  it('returns an empty string for input without SVG', () => {
    expect(prepareSvgMarkup('', 's1')).toBe('');
    expect(prepareSvgMarkup('   ', 's1')).toBe('');
  });
});

describe('prepareSvgMarkup with a draw.io export', () => {
  const markup = prepareSvgMarkup(drawioSample, 's1');
  const container = render(markup);
  const root = container.querySelector('svg')!;

  it('keeps HTML labels that the SVG sanitizer alone would remove', () => {
    const labels = Array.from(container.querySelectorAll('foreignObject')).map((fo) => fo.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(['API Gateway', 'Production cluster', 'gRPC', 'Users', 'Runbook']));
    expect(container.querySelector('[data-cell-id="checkout"] foreignObject b')?.textContent).toBe('service');
  });

  it('removes the "Text is not SVG" fallback warning', () => {
    expect(container.textContent).not.toContain('Text is not SVG');
  });

  it('keeps cell IDs and metadata attributes used for bindings', () => {
    const checkout = container.querySelector('[data-cell-id="checkout"]');
    expect(checkout?.getAttribute('data-meta-team')).toBe('payments');
  });

  it('scopes IDs and every reference to them', () => {
    expect(container.querySelector('#s1-mx-gradient-dae8fc-1-7ea6df-1-s-0')).not.toBeNull();
    expect(container.querySelector('#s1-dropShadow')).not.toBeNull();
    expect(container.querySelector('[data-cell-id="api"] rect')?.getAttribute('fill')).toBe(
      'url(#s1-mx-gradient-dae8fc-1-7ea6df-1-s-0)'
    );
    expect(markup).toContain('#s1-dropShadow');
    expect(markup).not.toMatch(/url\((&quot;|")?#dropShadow/);
  });

  it('keeps the flow animation, with its keyframes scoped and the connector pointing at them', () => {
    const css = Array.from(container.querySelectorAll('style'), (style) => style.textContent).join('\n');
    expect(css).toContain('@keyframes s1-ge-flow-animation-Kq2pX8Lm');
    expect(container.querySelector('[style*="animation"]')?.getAttribute('style')).toContain(
      's1-ge-flow-animation-Kq2pX8Lm'
    );
  });

  it('gives two diagrams that define the same keyframes their own copy', () => {
    const raw = `<svg xmlns="http://www.w3.org/2000/svg"><style>@keyframes pulse { to { opacity: 0 } } rect { animation-name: pulse }</style>
      <circle style="animation: 1s pulse"/><rect/></svg>`;
    const first = render(prepareSvgMarkup(raw, 's1'));
    const second = render(prepareSvgMarkup(raw, 's2'));

    expect(first.querySelector('style')?.textContent).toContain('@keyframes s1-pulse');
    expect(first.querySelector('style')?.textContent).toContain('animation-name: s1-pulse');
    expect(first.querySelector('circle')?.getAttribute('style')).toBe('animation: 1s s1-pulse');
    expect(second.querySelector('style')?.textContent).toContain('@keyframes s2-pulse');
    expect(second.querySelector('circle')?.getAttribute('style')).toBe('animation: 1s s2-pulse');
  });

  it('keeps embedded images and opens links in a new tab', () => {
    expect(container.querySelector('image')?.getAttribute('xlink:href')).toMatch(/^data:image\/svg\+xml;base64,/);
    const link = container.querySelector('a');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('drops the embedded diagram and sizes the root to its container', () => {
    expect(root.hasAttribute('content')).toBe(false);
    expect(root.getAttribute('width')).toBe('100%');
    expect(root.getAttribute('height')).toBe('100%');
    expect(root.getAttribute('viewBox')).toBe('-0.5 -0.5 641 361');
    expect(root.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
    expect(root.getAttribute('style') ?? '').not.toContain('color-scheme');
  });

  it('stretches when fit is fill', () => {
    const stretched = render(prepareSvgMarkup(drawioSample, 's1', SvgFit.Fill));
    expect(stretched.querySelector('svg')?.getAttribute('preserveAspectRatio')).toBe('none');
  });
});

describe('readSvgInfo', () => {
  const info = readSvgInfo(drawioSample);
  const byId = (id: string) => info.targets.find((target) => target.id === id);

  it('reads the intrinsic size and detects draw.io', () => {
    expect(info).toMatchObject({ width: 641, height: 361, isDrawio: true });
  });

  it('lists drawn cells with their own label, skipping the root and layer cells', () => {
    expect(byId('0')).toBeUndefined();
    expect(byId('1')).toBeUndefined();
    expect(byId('api')).toMatchObject({ kind: 'cell', label: 'API Gateway' });
    expect(byId('cluster')?.label).toBe('Production cluster');
    expect(byId('db')?.label).toBe('Orders DB postgres');
    expect(byId('Wq3kTz9-sLb1x-12')?.label).toBe('gRPC');
  });

  it('exposes draw.io cell metadata', () => {
    expect(byId('checkout')).toMatchObject({
      label: 'Checkout service',
      meta: { team: 'payments', field: 'checkout_latency' },
    });
  });

  it('lists elements with an id in plain SVGs', () => {
    const plain = readSvgInfo(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
        <defs><linearGradient id="grad"/></defs>
        <g id="pump"><title>Pump 1</title><circle r="5"/></g>
        <rect id="tank" width="10" height="10"/>
      </svg>`
    );

    expect(plain).toMatchObject({ width: 200, height: 100, isDrawio: false });
    expect(plain.targets.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: 'pump', label: 'Pump 1' },
      { id: 'tank', label: '' },
    ]);
  });
});

describe('getSvgInfo', () => {
  it('keeps the info of several diagrams instead of re-reading them in turn', () => {
    const plain = '<svg xmlns="http://www.w3.org/2000/svg"><rect id="a"/></svg>';
    const first = getSvgInfo(drawioSample);
    const second = getSvgInfo(plain);

    expect(getSvgInfo(drawioSample)).toBe(first);
    expect(getSvgInfo(plain)).toBe(second);
  });
});

describe('slimSvg', () => {
  it('removes the embedded diagram, prolog and comments and keeps the drawing', () => {
    const slim = slimSvg(drawioSample);

    expect(slim).not.toMatch(/mxfile|<\?xml|<!DOCTYPE|<!--/);
    expect(slim.length).toBeLessThan(drawioSample.length);
    expect(readSvgInfo(slim)).toEqual(readSvgInfo(drawioSample));
  });

  it('drops whitespace between shapes but keeps it where it can be visible', () => {
    const slim = slimSvg(
      `<svg xmlns="http://www.w3.org/2000/svg">
        <g>
          <rect width="1" height="1"/>
        </g>
        <text>a <tspan>b</tspan> c</text>
        <style> rect { fill: red } </style>
        <foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><b>x</b> <i>y</i></div></foreignObject>
      </svg>`
    );

    expect(slim).toContain('<g><rect width="1" height="1"/></g><text>a <tspan>b</tspan> c</text>');
    expect(slim).toContain('<style> rect { fill: red } </style>');
    expect(slim).toContain('<b>x</b> <i>y</i>');
  });

  it('drops label fallbacks after a draw.io foreignObject but keeps switch branches that can still show', () => {
    const fo = '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">Label</div></foreignObject>';
    const slim = slimSvg(
      `<svg xmlns="http://www.w3.org/2000/svg">
        <switch>${fo}<text>Label fallback</text></switch>
        <switch><text systemLanguage="fr">Bonjour</text>${fo}</switch>
        <switch><foreignObject systemLanguage="de"><div xmlns="http://www.w3.org/1999/xhtml">Hallo</div></foreignObject><text>Hello</text></switch>
      </svg>`
    );

    expect(slim).not.toContain('Label fallback');
    expect(slim).toContain('Bonjour');
    expect(slim).toContain('Hello');
  });

  it('returns input it cannot parse unchanged', () => {
    expect(slimSvg('not svg')).toBe('not svg');
  });
});

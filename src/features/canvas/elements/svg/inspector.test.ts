import { readFileSync } from 'fs';
import { join } from 'path';

import { resolvePickTarget } from './inspector';
import { prepareSvgMarkup } from './sanitize';

const drawioSample = readFileSync(join(__dirname, 'testdata', 'drawio-sample.svg'), 'utf8');

function renderSvg(raw: string): HTMLDivElement {
  const container = document.createElement('div');
  // Test-only: mirrors how the element renders already-sanitized markup.
  container.innerHTML = prepareSvgMarkup(raw, 's1');
  return container;
}

describe('resolvePickTarget', () => {
  const container = renderSvg(drawioSample);
  const pick = (selector: string) => resolvePickTarget(container.querySelector(selector), container, 's1');

  it('picks the cell that owns a clicked shape', () => {
    expect(pick('[data-cell-id="api"] rect')).toBe('api');
  });

  it('picks the cell that owns a clicked label', () => {
    expect(pick('[data-cell-id="checkout"] foreignObject b')).toBe('checkout');
  });

  it('picks the innermost cell when cells are nested in a container', () => {
    expect(pick('[data-cell-id="db"] text')).toBe('db');
    expect(pick('[data-cell-id="cluster"] > g > path')).toBe('cluster');
  });

  it('ignores clicks outside any bindable shape', () => {
    expect(pick('[data-cell-id="0"]')).toBeUndefined();
    expect(resolvePickTarget(container, container, 's1')).toBeUndefined();
  });

  it('returns the original id for plain SVG elements', () => {
    const plain = renderSvg(`<svg xmlns="http://www.w3.org/2000/svg"><g id="pump"><circle r="5"/></g></svg>`);

    expect(resolvePickTarget(plain.querySelector('circle'), plain, 's1')).toBe('pump');
  });
});

import { readFileSync } from 'fs';
import { join } from 'path';

import { applySvgBindings, indexTargets } from './bindings';
import { resolvePickTarget } from './inspector';
import { prepareSvgMarkup } from './sanitize';

const drawioSample = readFileSync(join(__dirname, 'testdata', 'drawio-sample.svg'), 'utf8');

function renderSvg(raw: string): HTMLDivElement {
  const container = document.createElement('div');
  // Test-only: mirrors how the element renders already-sanitized markup.
  container.innerHTML = prepareSvgMarkup(raw, 's1');
  return container;
}

const cell = (container: Element, id: string) => container.querySelector(`[data-cell-id="${id}"]`)!;

describe('applySvgBindings', () => {
  it('fills only the target cell, not cells nested inside it', () => {
    const container = renderSvg(drawioSample);
    applySvgBindings(container, [{ target: 'cluster', fill: 'red' }], 's1');

    const header = cell(container, 'cluster').querySelector('path')! as SVGElement;
    expect(header.style.getPropertyValue('fill')).toBe('red');
    const nested = cell(container, 'checkout').querySelector('rect') as SVGElement;
    expect(nested.style.getPropertyValue('fill')).not.toBe('red');
  });

  it('does not fill unfilled outlines', () => {
    const container = renderSvg(drawioSample);
    applySvgBindings(container, [{ target: 'cluster', fill: 'red' }], 's1');

    const outlines = Array.from(cell(container, 'cluster').querySelectorAll(':scope > g > path[fill="none"]'));
    expect(outlines.length).toBeGreaterThan(0);
    outlines.forEach((path) => expect((path as SVGElement).style.getPropertyValue('fill')).toBe(''));
  });

  it('reads paint set by class rules, not only attributes', () => {
    // jsdom ignores <style> inside an SVG, so the class rule lives in a page stylesheet here.
    const style = document.createElement('style');
    style.textContent = '.outline { fill: none; stroke: #000 }';
    document.head.appendChild(style);
    const container = renderSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><g data-cell-id="box"><rect class="outline" width="10" height="10"/></g></svg>`
    );
    document.body.appendChild(container);

    applySvgBindings(container, [{ target: 'box', fill: 'red', stroke: 'orange' }], 's1');

    const rect = container.querySelector('rect') as SVGElement;
    expect(rect.style.getPropertyValue('fill')).toBe('');
    expect(rect.style.getPropertyValue('stroke')).toBe('orange');
    container.remove();
    style.remove();
  });

  it('ignores bound colors that would load something from outside the diagram', () => {
    const container = renderSvg(drawioSample);
    applySvgBindings(
      container,
      [{ target: 'checkout', fill: 'url(https://evil.example/x.svg#p)', textColor: 'url(https://evil.example/t)' }],
      's1'
    );

    expect(container.innerHTML).not.toContain('evil.example');
  });

  it('colors edge strokes but skips the hidden hit-detection path', () => {
    const container = renderSvg(drawioSample);
    applySvgBindings(container, [{ target: 'Wq3kTz9-sLb1x-12', stroke: 'orange' }], 's1');

    const paths = Array.from(cell(container, 'Wq3kTz9-sLb1x-12').querySelectorAll('path')) as SVGElement[];
    const visible = paths.filter((path) => path.getAttribute('visibility') !== 'hidden');
    const hidden = paths.filter((path) => path.getAttribute('visibility') === 'hidden');
    visible.forEach((path) => expect(path.style.getPropertyValue('stroke')).toBe('orange'));
    hidden.forEach((path) => expect(path.style.getPropertyValue('stroke')).toBe(''));
  });

  it('replaces HTML label text without removing draw.io layout wrappers, and restores it', () => {
    const container = renderSvg(drawioSample);
    const restore = applySvgBindings(container, [{ target: 'checkout', text: '120 ms', textColor: 'red' }], 's1');

    const fo = cell(container, 'checkout').querySelector('foreignObject')!;
    expect(fo.textContent).toBe('120 ms');
    const holder = fo.querySelector('div > div > div') as HTMLElement;
    expect(holder.textContent).toBe('120 ms');
    expect(holder.style.getPropertyValue('color')).toBe('red');
    expect(holder.style.getPropertyValue('font-family')).toBe('Helvetica');

    restore();
    expect(fo.querySelector('b')?.textContent).toBe('service');
    expect(holder.style.getPropertyValue('color')).not.toBe('red');
  });

  it('replaces multi-line SVG text labels with a single line, and restores them', () => {
    const container = renderSvg(drawioSample);
    const restore = applySvgBindings(container, [{ target: 'db', text: '42 conns' }], 's1');

    const texts = Array.from(cell(container, 'db').querySelectorAll('text')) as SVGElement[];
    expect(texts[0].textContent).toBe('42 conns');
    expect(texts[1].style.getPropertyValue('display')).toBe('none');

    restore();
    expect(texts.map((text) => text.textContent)).toEqual(['Orders DB', 'postgres']);
    expect(texts[1].style.getPropertyValue('display')).toBe('');
  });

  it('restores the original inline fill when bindings are removed', () => {
    const container = renderSvg(drawioSample);
    const rect = cell(container, 'checkout').querySelector('rect') as SVGElement;
    const original = rect.style.getPropertyValue('fill');

    const restore = applySvgBindings(container, [{ target: 'checkout', fill: 'blue' }], 's1');
    expect(rect.style.getPropertyValue('fill')).toBe('blue');
    restore();
    expect(rect.style.getPropertyValue('fill')).toBe(original);
  });

  it('binds plain SVG elements by their original id', () => {
    const container = renderSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><rect id="tank" width="10" height="10" fill="grey"/></svg>`
    );
    applySvgBindings(container, [{ target: 'tank', fill: 'green' }], 's1');

    expect((container.querySelector('#s1-tank') as SVGElement).style.getPropertyValue('fill')).toBe('green');
  });

  it('keeps two diagrams that reuse an id apart', () => {
    const raw = '<svg xmlns="http://www.w3.org/2000/svg"><rect id="pump" width="10" height="10"/></svg>';
    const first = document.createElement('div');
    first.innerHTML = prepareSvgMarkup(raw, 's1');
    const second = document.createElement('div');
    second.innerHTML = prepareSvgMarkup(raw, 's2');
    document.body.append(first, second);

    const firstPump = first.querySelector('rect') as SVGElement;
    const secondPump = second.querySelector('rect') as SVGElement;
    expect(firstPump.id).not.toBe(secondPump.id);
    expect(resolvePickTarget(firstPump, first, 's1')).toBe('pump');

    applySvgBindings(first, [{ target: 'pump', fill: 'red' }], 's1');

    expect(firstPump.style.getPropertyValue('fill')).toBe('red');
    expect(secondPump.style.getPropertyValue('fill')).toBe('');
    first.remove();
    second.remove();
  });

  it('ignores targets that are not in the diagram', () => {
    const container = renderSvg(drawioSample);
    const before = container.innerHTML;
    applySvgBindings(container, [{ target: 'missing', fill: 'red', text: 'x' }], 's1');
    expect(container.innerHTML).toBe(before);
  });
});

describe('indexTargets', () => {
  it('prefers cell IDs, then scoped IDs, then raw IDs, and the first element for duplicate IDs', () => {
    const container = document.createElement('div');
    container.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">
      <g data-cell-id="a" id="cell-a"/><rect id="s1-a"/>
      <rect id="b"/><rect id="s1-b"/>
      <rect id="dup" class="first"/><rect id="dup" class="second"/>
    </svg>`;

    const find = indexTargets(container, 's1');

    expect(find('a')?.id).toBe('cell-a');
    expect(find('b')?.id).toBe('s1-b');
    expect(find('dup')?.getAttribute('class')).toBe('first');
    expect(find('missing')).toBeUndefined();
  });
});

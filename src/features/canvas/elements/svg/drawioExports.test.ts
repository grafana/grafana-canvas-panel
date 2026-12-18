import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { prepareSvgImport } from './importSvg';
import { prepareSvgMarkup, readSvgInfo } from './sanitize';

/**
 * Real draw.io desktop exports, regenerated with `npm run generate-drawio-demos -- --tour`. Each
 * tour file covers one feature area; variants use different draw.io export settings.
 */
const EXPORTS = join(__dirname, '../../../../../provisioning/drawio/svg');

function load(name: string) {
  const raw = readFileSync(join(EXPORTS, name), 'utf8');
  const result = prepareSvgImport(raw);
  if (!result.ok) {
    throw new Error(`${name}: ${result.error}`);
  }
  const container = document.createElement('div');
  // Test-only: inspect the sanitized output through the same parser the panel uses.
  container.innerHTML = prepareSvgMarkup(result.content, 's1');
  return { raw, result, container, info: readSvgInfo(result.content) };
}

const cell = (container: Element, id: string) => container.querySelector(`[data-cell-id="${id}"]`);

const linkTargets = (container: Element) =>
  Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? a.getAttribute('xlink:href') ?? '');

const eventHandlers = (container: Element) =>
  Array.from(container.querySelectorAll('*')).flatMap((el) =>
    Array.from(el.attributes)
      .filter((attr) => attr.name.toLowerCase().startsWith('on'))
      .map((attr) => attr.name)
  );

describe.each(readdirSync(EXPORTS).filter((name) => name.endsWith('.svg')))('draw.io export %s', (name) => {
  const { raw, result, container } = load(name);

  it('imports well under the size limit once label fallbacks are removed', () => {
    expect(result.size.level).toBe('ok');
    expect(result.size.bytes).toBeLessThan(raw.length / 2 + 40 * 1024);
  });

  it('renders HTML labels with nothing executable', () => {
    expect(container.querySelector('foreignObject')).not.toBeNull();
    expect(container.querySelector('script, iframe, object, embed')).toBeNull();
    expect(eventHandlers(container)).toEqual([]);
    expect(linkTargets(container).filter((href) => /^\s*(javascript|data|vbscript):/i.test(href))).toEqual([]);
    expect(container.textContent).not.toContain('Text is not SVG');
  });
});

describe('draw.io export settings', () => {
  it('keeps shape IDs by default and with "Optimize" plus "Embed cell metadata"', () => {
    expect(load('tour-shapes.svg').info.targets.length).toBe(35);
    expect(load('tour-shapes.optimized-meta.svg').info.targets.length).toBe(35);
  });

  it('loses shape IDs with "Optimize" alone, so nothing can be bound', () => {
    const { info } = load('tour-shapes.optimized.svg');
    expect(info).toMatchObject({ isDrawio: false, targets: [] });
  });

  it('drops the embedded diagram from "Include a copy of my diagram" exports', () => {
    const { raw, result } = load('tour-shapes.editable.svg');
    expect(raw).toContain('content="');
    expect(result.content).not.toContain('content="');
  });

  it('removes the PNG fallback draw.io renders for every HTML label', () => {
    const { raw, result } = load('tour-shapes.svg');
    expect(raw.match(/data:image\/png/g)?.length).toBeGreaterThan(30);
    expect(result.content).not.toContain('data:image/png');
  });
});

describe('draw.io features', () => {
  it('lists shapes with their labels', () => {
    const { info } = load('tour-shapes.svg');
    expect(info.targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'shape-cylinder', label: 'Cylinder' }),
        expect.objectContaining({ id: 'style-gradient', label: 'Gradient' }),
        expect.objectContaining({ id: 'progress-fill', label: '60%' }),
      ])
    );
  });

  it('exposes custom properties as metadata when "Embed cell metadata" is on', () => {
    const { info } = load('tour-data.meta.svg');
    expect(info.targets.find((target) => target.id === 'svc-checkout')?.meta).toEqual({
      label: 'Checkout',
      service: 'checkout',
      field: 'checkout_latency',
      team: 'payments',
      tags: 'prod critical',
    });
  });

  it('keeps web links and tooltips, opening links in a new tab', () => {
    const { container } = load('tour-data.svg');
    const link = cell(container, 'svc-link')?.querySelector('a');
    expect(link?.getAttribute('xlink:href')).toMatch(/^https:\/\/grafana\.com\/docs\//);
    expect(link?.getAttribute('target')).toBe('_blank');
    // draw.io itself strips the javascript: scheme, leaving an inert relative link.
    expect(linkTargets(container)).toContain('alert(document.domain)');
    expect(container.querySelector('title')?.textContent).toBe('Tooltips become SVG title elements');
  });

  it('leaves out shapes on hidden layers', () => {
    const { container } = load('tour-data.svg');
    expect(cell(container, 'note-1')).not.toBeNull();
    expect(cell(container, 'hidden-1')).toBeNull();
  });

  it('renders "Convert labels to SVG" as SVG text and resolves placeholders', () => {
    const { container } = load('tour-text.svg');
    expect(cell(container, 'text-svg')?.querySelector('text')).not.toBeNull();
    expect(cell(container, 'text-placeholder')?.textContent).toContain('Host: web-01');
  });

  it('scopes the adaptive color rule draw.io writes for its root element', () => {
    const { container } = load('tour-shapes.svg');
    expect(container.querySelector('style')?.textContent).toMatch(
      /^@supports \(color: light-dark\(#000, #fff\)\)\{\[data-svg-scope="s1"\] #ge-svg-/
    );
  });

  it('includes nested cells in containers, swimlanes and tables', () => {
    const { info } = load('tour-containers.svg');
    const ids = info.targets.map((target) => target.id);
    expect(ids).toEqual(
      expect.arrayContaining(['container-grandchild', 'lane-db', 'pool-svc', 'table-payments-status'])
    );
  });

  it('keeps every connector as its own bindable shape', () => {
    const { info } = load('tour-connectors.svg');
    const edges = info.targets.filter((target) => target.id.startsWith('edge-'));
    expect(edges.map((target) => target.id)).toEqual(
      expect.arrayContaining(['edge-flow-dash', 'edge-flow-dot', 'edge-flow-ring', 'edge-jump', 'edge-label'])
    );
  });

  it('embeds library images only when "Embed Images" is on', () => {
    const local = load('tour-icons.svg').raw;
    expect(local).toMatch(/href="file:\/\/\/[^"]+azure2/);
    expect(load('tour-icons.images.svg').raw).not.toContain('file:///');
  });
});

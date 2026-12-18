import { prepareSvgImport } from './importSvg';
import { checkSvgSize, describeSizeProblem, formatBytes, SVG_MAX_BYTES, SVG_WARN_BYTES } from './svgSize';

const KB = 1024;

function svgOfSize(bytes: number, { embedded = false } = {}): string {
  const open = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">';
  const close = '</svg>';
  const padding = Math.max(0, bytes - open.length - close.length);
  if (embedded) {
    const prefix = '<image xlink:href="data:image/png;base64,';
    const suffix = '"/>';
    return `${open}${prefix}${'A'.repeat(Math.max(0, padding - prefix.length - suffix.length))}${suffix}${close}`;
  }
  return `${open}<desc>${'x'.repeat(Math.max(0, padding - 13))}</desc>${close}`;
}

describe('checkSvgSize', () => {
  it.each([
    [10 * KB, 'ok'],
    [SVG_WARN_BYTES + KB, 'warn'],
    [SVG_MAX_BYTES + KB, 'blocked'],
  ])('rates %d bytes as %s', (bytes, level) => {
    expect(checkSvgSize(svgOfSize(bytes)).level).toBe(level);
  });

  it('measures UTF-8 bytes, not characters', () => {
    expect(checkSvgSize('é'.repeat(100)).bytes).toBe(200);
  });

  it('counts embedded images and fonts', () => {
    const report = checkSvgSize(
      `<svg><image href="data:image/png;base64,AAAA"/><style>@font-face { src: url('data:font/woff2;base64,BBBB') }</style></svg>`
    );
    expect(report.embeddedBytes).toBe('data:image/png;base64,AAAA'.length + 'data:font/woff2;base64,BBBB'.length);
  });
});

describe('describeSizeProblem', () => {
  it('suggests smaller images and no embedded fonts when they are most of the file', () => {
    const message = describeSizeProblem(checkSvgSize(svgOfSize(SVG_WARN_BYTES + KB, { embedded: true })));

    expect(message).toContain('Use fewer or smaller images');
    expect(message).toContain('"Embed Fonts" turned off');
    // Outside images are blocked, so turning off "Embed Images" would leave them blank.
    expect(message).not.toContain('Embed Images');
  });

  it('does not blame embedded images when there are none', () => {
    const message = describeSizeProblem(checkSvgSize(svgOfSize(SVG_WARN_BYTES + KB)));

    expect(message).toContain('slow dashboards down');
    expect(message).not.toContain('images');
  });
});

describe('formatBytes', () => {
  it('uses KB below a megabyte and MB above', () => {
    expect(formatBytes(300)).toBe('1 KB');
    expect(formatBytes(300 * KB)).toBe('300 KB');
    expect(formatBytes(1.5 * 1024 * KB)).toBe('1.5 MB');
  });
});

describe('prepareSvgImport', () => {
  it('refuses content that is still over the limit after shrinking', () => {
    const result = prepareSvgImport(svgOfSize(SVG_MAX_BYTES + KB));

    expect(result).toEqual({ ok: false, error: expect.stringContaining('over the 1.0 MB limit') });
  });

  it('accepts files that only fit once the embedded draw.io diagram is removed', () => {
    const diagram = 'x'.repeat(SVG_MAX_BYTES);
    const result = prepareSvgImport(`<svg xmlns="http://www.w3.org/2000/svg" content="${diagram}"><rect/></svg>`);

    expect(result).toMatchObject({ ok: true, content: '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>' });
  });

  it('accepts large content with a warning', () => {
    const result = prepareSvgImport(svgOfSize(SVG_WARN_BYTES + KB));

    expect(result).toMatchObject({ ok: true, warning: expect.stringContaining('slow dashboards down') });
  });

  it('rejects text that is not SVG', () => {
    expect(prepareSvgImport('hello')).toEqual({ ok: false, error: 'That file is not a valid SVG.' });
  });
});

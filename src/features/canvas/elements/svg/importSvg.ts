import { t } from '@grafana/i18n';
import { TextDimensionMode } from '@grafana/schema';
import { type Placement } from '../../../../panelcfg.gen';

import { type CanvasElementOptions } from '../../element';
import { type ElementState } from '../../runtime/element';

import { parseSvgRoot, readSvgInfo, slimSvg, SvgFit } from './sanitize';
import { checkSvgSize, describeSizeProblem, type SvgSizeReport } from './svgSize';

export const SVG_ELEMENT_TYPE = 'svg';

const MAX_IMPORT_WIDTH = 1000;
const MAX_IMPORT_HEIGHT = 800;

export type SvgImportResult =
  { ok: true; content: string; size: SvgSizeReport; warning?: string } | { ok: false; error: string };

export function isSvgFile(file: File): boolean {
  return file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
}

/** Validates and shrinks SVG text for storage, refusing content that is still over the size limit. */
export function prepareSvgImport(raw: string): SvgImportResult {
  // parseSvgRoot wraps bare fragments for pasted markup; an imported file must be an SVG document.
  if (!/<svg[\s>]/i.test(raw) || !parseSvgRoot(raw)) {
    return { ok: false, error: t('canvas.svg-element.invalid-file', 'That file is not a valid SVG.') };
  }
  const content = slimSvg(raw);
  const size = checkSvgSize(content);
  if (size.level === 'blocked') {
    return { ok: false, error: describeSizeProblem(size) };
  }
  return { ok: true, content, size, warning: size.level === 'warn' ? describeSizeProblem(size) : undefined };
}

/** Native diagram size, scaled down to fit a reasonable area of the canvas. */
export function getImportSize(content: string): Pick<Placement, 'width' | 'height'> | undefined {
  const { width, height } = readSvgInfo(content);
  if (!width || !height) {
    return undefined;
  }
  const scale = Math.min(1, MAX_IMPORT_WIDTH / width, MAX_IMPORT_HEIGHT / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Options for a new SVG element holding already prepared content. */
export function getSvgElementOptions(content: string): Partial<CanvasElementOptions> {
  return {
    config: {
      content: { mode: TextDimensionMode.Fixed, fixed: content },
      fit: SvgFit.Contain,
      bindings: [],
    },
    placement: getImportSize(content),
  };
}

/** Resizes the element to the diagram's proportions after new content is uploaded. */
export function resizeElementToSvg(element: ElementState | undefined, content: string) {
  const size = getImportSize(content);
  if (element && size) {
    element.onChange({ ...element.options, placement: { ...element.options.placement, ...size } });
    element.applyLayoutStylesToDiv();
    element.parent?.scene.moveable?.updateRect();
  }
}

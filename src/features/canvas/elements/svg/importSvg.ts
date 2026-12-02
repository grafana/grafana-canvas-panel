import { TextDimensionMode } from '@grafana/schema';
import { type Placement } from '../../../../panelcfg.gen';

import { type CanvasElementOptions } from '../../element';
import { type ElementState } from '../../runtime/element';

import { parseSvgRoot, readSvgInfo, stripEditorPayload, SvgFit } from './sanitize';

export const SVG_ELEMENT_TYPE = 'svg';

const MAX_IMPORT_WIDTH = 1000;
const MAX_IMPORT_HEIGHT = 800;

export function isSvgFile(file: File): boolean {
  return file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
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

/** Options for a new SVG element created from a dropped file, or undefined if it is not an SVG. */
export function getSvgImportOptions(raw: string): Partial<CanvasElementOptions> | undefined {
  if (!parseSvgRoot(raw)) {
    return undefined;
  }
  const content = stripEditorPayload(raw);
  return {
    config: {
      content: { mode: TextDimensionMode.Fixed, fixed: content },
      fit: SvgFit.Contain,
      bindings: [],
    },
    placement: getImportSize(content),
  };
}

/** Prepares uploaded SVG text for storage and resizes the element to the diagram's proportions. */
export function importSvgIntoElement(element: ElementState | undefined, raw: string): string {
  const content = stripEditorPayload(raw);
  const size = getImportSize(content);
  if (element && size) {
    element.onChange({ ...element.options, placement: { ...element.options.placement, ...size } });
    element.applyLayoutStylesToDiv();
    element.parent?.scene.moveable?.updateRect();
  }
  return content;
}

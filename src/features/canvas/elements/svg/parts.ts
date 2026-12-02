export const CELL_ID_ATTR = 'data-cell-id';

const SHAPE_TAGS = new Set(['rect', 'ellipse', 'circle', 'path', 'polygon', 'polyline', 'line']);
const LABEL_TAGS = new Set(['foreignobject', 'text']);
const SKIPPED_TAGS = new Set(['title', 'desc', 'defs', 'style', 'metadata']);

export interface SvgParts {
  /** Painted geometry that belongs to the target, excluding nested draw.io cells */
  shapes: Element[];
  /** HTML (foreignObject) or SVG text labels that belong to the target */
  labels: Element[];
}

export function tagName(el: Element): string {
  return el.localName.toLowerCase();
}

/**
 * Collects the shapes and labels drawn for a target. draw.io nests child cells inside their
 * parent's group, so those subtrees are skipped to keep a binding on a container from
 * recoloring everything inside it.
 */
export function collectParts(target: Element): SvgParts {
  const parts: SvgParts = { shapes: [], labels: [] };
  const tag = tagName(target);
  if (SHAPE_TAGS.has(tag)) {
    parts.shapes.push(target);
    return parts;
  }
  if (LABEL_TAGS.has(tag)) {
    parts.labels.push(target);
    return parts;
  }

  const visit = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const childTag = tagName(child);
      if (SKIPPED_TAGS.has(childTag) || child.hasAttribute(CELL_ID_ATTR)) {
        continue;
      }
      if (LABEL_TAGS.has(childTag)) {
        parts.labels.push(child);
      } else if (SHAPE_TAGS.has(childTag)) {
        if (child.getAttribute('visibility') !== 'hidden') {
          parts.shapes.push(child);
        }
      } else {
        visit(child);
      }
    }
  };
  visit(target);
  return parts;
}

/**
 * draw.io renders an HTML label inside a <switch> next to a plain <text> fallback.
 * Prefer the HTML version when it exists so the fallback is not read or edited.
 */
export function primaryLabels(labels: Element[]): Element[] {
  const html = labels.filter((label) => tagName(label) === 'foreignobject');
  return html.length ? html : labels;
}

export function readLabelText(parts: SvgParts): string {
  return primaryLabels(parts.labels)
    .map((label) => normalizeText(label.textContent ?? ''))
    .filter(Boolean)
    .join(' ');
}

export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function findByAttribute(root: Element, attr: string, value: string): Element | undefined {
  if (root.getAttribute(attr) === value) {
    return root;
  }
  return Array.from(root.querySelectorAll(`[${attr}]`)).find((el) => el.getAttribute(attr) === value);
}

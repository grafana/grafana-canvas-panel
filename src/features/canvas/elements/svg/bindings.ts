import { CELL_ID_ATTR, collectParts, primaryLabels, scopedId, tagName } from './parts';
import { loadsExternalResource } from './scopeCss';

export interface ResolvedSvgBinding {
  target: string;
  fill?: string;
  stroke?: string;
  text?: string;
  textColor?: string;
}

type Restore = () => void;

/**
 * Applies bound values to the rendered SVG and returns a function that undoes every change,
 * so the next data update starts from the original diagram.
 */
export function applySvgBindings(container: Element, bindings: ResolvedSvgBinding[], scopeId: string): Restore {
  const restores: Restore[] = [];
  const findTargetIn = indexTargets(container, scopeId);

  for (const binding of bindings) {
    const target = findTargetIn(binding.target);
    if (!target) {
      continue;
    }
    const { shapes, labels } = collectParts(target);

    if (binding.fill) {
      for (const shape of shapes.filter((el) => hasPaint(el, 'fill'))) {
        restores.push(setStyle(shape, 'fill', binding.fill));
      }
    }
    if (binding.stroke) {
      for (const shape of shapes.filter((el) => hasPaint(el, 'stroke'))) {
        restores.push(setStyle(shape, 'stroke', binding.stroke));
      }
    }
    if (binding.text !== undefined) {
      restores.push(...setLabelText(primaryLabels(labels), binding.text));
    }
    if (binding.textColor) {
      for (const label of primaryLabels(labels)) {
        restores.push(setLabelColor(label, binding.textColor));
      }
    }
  }

  return () => {
    for (const restore of restores.reverse()) {
      restore();
    }
  };
}

export type TargetLookup = (target: string) => Element | undefined;

/**
 * Indexes a diagram's draw.io cell IDs and element IDs in one pass, for looking up many binding
 * targets. A target resolves to a cell ID first, then a scoped ID, then a raw ID; with duplicate
 * IDs, the first element in document order wins.
 */
export function indexTargets(container: Element, scopeId: string): TargetLookup {
  const cells = new Map<string, Element>();
  const ids = new Map<string, Element>();
  for (const el of [container, ...Array.from(container.querySelectorAll(`[${CELL_ID_ATTR}], [id]`))]) {
    const cellId = el.getAttribute(CELL_ID_ATTR);
    if (cellId !== null && !cells.has(cellId)) {
      cells.set(cellId, el);
    }
    const id = el.getAttribute('id');
    if (id !== null && !ids.has(id)) {
      ids.set(id, el);
    }
  }
  return (target) => cells.get(target) ?? ids.get(scopedId(scopeId, target)) ?? ids.get(target);
}

export function findTarget(container: Element, target: string, scopeId: string): Element | undefined {
  return indexTargets(container, scopeId)(target);
}

/** Shapes drawn without a fill (edges) or stroke should keep it that way. */
function hasPaint(el: Element, prop: 'fill' | 'stroke'): boolean {
  // The computed value includes paint set by class rules in the diagram's <style>.
  const computed = el.ownerDocument.defaultView?.getComputedStyle(el).getPropertyValue(prop);
  const declared = (el as SVGElement).style?.getPropertyValue(prop) || el.getAttribute(prop);
  const value = (computed || declared || '').trim();
  if (value === 'none' || value === 'transparent' || value === 'rgba(0, 0, 0, 0)') {
    return false;
  }
  // SVG fills default to black but strokes default to none.
  return prop === 'fill' || value !== '';
}

function setStyle(el: Element, prop: string, value: string): Restore {
  // Bound values come from the dashboard JSON or query data, and could point paint at a URL.
  if (loadsExternalResource(value)) {
    return () => {};
  }
  const style = (el as SVGElement | HTMLElement).style;
  const previous = style.getPropertyValue(prop);
  const priority = style.getPropertyPriority(prop);
  style.setProperty(prop, value, 'important');
  return () => {
    if (previous) {
      style.setProperty(prop, previous, priority);
    } else {
      style.removeProperty(prop);
    }
  };
}

function setLabelText(labels: Element[], text: string): Restore[] {
  const restores: Restore[] = [];
  labels.forEach((label, index) => {
    if (tagName(label) === 'foreignobject') {
      restores.push(replaceChildren(findTextHolder(label), text));
    } else if (index === 0) {
      restores.push(replaceChildren(label, text));
    } else {
      // Multi-line SVG labels are one <text> per line; the bound value replaces all of them.
      restores.push(setStyle(label, 'display', 'none'));
    }
  });
  return restores;
}

function setLabelColor(label: Element, color: string): Restore {
  if (tagName(label) === 'foreignobject') {
    return setStyle(findTextHolder(label), 'color', color);
  }
  return setStyle(label, 'fill', color);
}

/**
 * draw.io wraps HTML label text in several layout divs. Walk down single-child wrappers to the
 * element that holds the text so its font and alignment styles are preserved.
 */
export function findTextHolder(label: Element): Element {
  let current = label;
  while (current.children.length === 1 && !hasOwnText(current)) {
    current = current.children[0];
  }
  return current;
}

function hasOwnText(el: Element): boolean {
  return Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
}

function replaceChildren(el: Element, text: string): Restore {
  const previous = Array.from(el.childNodes);
  el.replaceChildren(el.ownerDocument.createTextNode(text));
  return () => el.replaceChildren(...previous);
}

import { textUtil } from '@grafana/data';

import { CELL_ID_ATTR, collectParts, normalizeText, readLabelText, scopedId, tagName } from './parts';
import { findKeyframeNames, loadsExternalResource, renameAnimationNames, rewriteUrlRefs, scopeCss } from './scopeCss';

const SVG_NS = 'http://www.w3.org/2000/svg';
export const SCOPE_ATTR = 'data-svg-scope';

const FO_PLACEHOLDER_ATTR = 'data-svg-fo';
const USE_PLACEHOLDER_ATTR = 'data-svg-use';
const GEOMETRY_ATTRS = ['x', 'y', 'width', 'height'];
const GEOMETRY_VALUE = /^-?\d*\.?\d+(px|%)?$/;
const TRANSFORM_VALUE = /^[\w\s().,+-]*$/;
const META_PREFIX = 'data-meta-';
const NON_RENDERED_CONTAINERS = new Set(['defs', 'clippath', 'mask', 'pattern', 'marker', 'symbol', 'filter']);
const DRAWIO_FO_WARNING = 'Text is not SVG - cannot display';
const WHITESPACE_SENSITIVE = new Set(['text', 'tspan', 'textpath', 'style', 'title', 'desc', 'foreignobject']);
// requiredFeatures is left out: browsers treat it as always passing.
const SWITCH_CONDITIONS = ['systemLanguage', 'requiredExtensions'];
// Attributes the browser fetches as soon as the element renders.
const URL_ATTRS = new Set(['href', 'xlink:href', 'src', 'poster', 'background', 'data']);

export enum SvgFit {
  Contain = 'contain',
  Fill = 'fill',
}

export interface SvgTarget {
  /** Value stored in a binding: a draw.io cell ID or an element ID */
  id: string;
  label: string;
  kind: 'cell' | 'element';
  meta: Record<string, string>;
}

export interface SvgInfo {
  width?: number;
  height?: number;
  isDrawio: boolean;
  targets: SvgTarget[];
}

interface ForeignObjectStash {
  attrs: Record<string, string>;
  html: string;
}

interface UseStash {
  attrs: Record<string, string>;
  href: string;
}

/** Parses SVG text into an inert document; nothing in it is rendered or executed. */
export function parseSvgRoot(raw: string): Element | undefined {
  let text = raw.trim();
  if (!text) {
    return undefined;
  }
  if (!/<svg[\s>]/i.test(text)) {
    text = `<svg xmlns="${SVG_NS}">${text}</svg>`;
  }

  const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = xml.documentElement;
  if (!xml.getElementsByTagName('parsererror').length && root && tagName(root) === 'svg') {
    return root;
  }
  return new DOMParser().parseFromString(text, 'text/html').querySelector('svg') ?? undefined;
}

export function readSvgInfo(raw: string): SvgInfo {
  const root = parseSvgRoot(raw);
  if (!root) {
    return { isDrawio: false, targets: [] };
  }

  const cells = Array.from(root.querySelectorAll(`[${CELL_ID_ATTR}]`));
  const content = root.getAttribute('content') ?? '';
  const isDrawio = cells.length > 0 || /mxfile|mxGraphModel/.test(content);

  const targets: SvgTarget[] = [];
  for (const cell of cells) {
    const parts = collectParts(cell);
    if (!parts.shapes.length && !parts.labels.length) {
      continue;
    }
    const meta = readMeta(cell);
    targets.push({
      id: cell.getAttribute(CELL_ID_ATTR)!,
      kind: 'cell',
      label: readLabelText(parts) || meta.label || cell.getAttribute('data-cell-value') || '',
      meta,
    });
  }

  for (const el of Array.from(root.querySelectorAll('[id]'))) {
    if (el === root || isInsideNonRendered(el, root)) {
      continue;
    }
    const parts = collectParts(el);
    if (!parts.shapes.length && !parts.labels.length) {
      continue;
    }
    const title = Array.from(el.children).find((child) => tagName(child) === 'title');
    targets.push({
      id: el.getAttribute('id')!,
      kind: 'element',
      label: readLabelText(parts) || normalizeText(title?.textContent ?? ''),
      meta: {},
    });
  }

  return { ...readIntrinsicSize(root), isDrawio, targets };
}

// Bounded because every markup edit adds an entry, and each key can be a diagram of up to 1 MB.
const INFO_CACHE_SIZE = 8;
const infoCache = new Map<string, SvgInfo>();

/** readSvgInfo for callers that run on every data refresh; parsing large diagrams is not free. */
export function getSvgInfo(raw: string): SvgInfo {
  let info = infoCache.get(raw);
  if (info) {
    // Refresh the entry so diagrams in use are evicted last.
    infoCache.delete(raw);
  } else {
    info = readSvgInfo(raw);
    if (infoCache.size >= INFO_CACHE_SIZE) {
      infoCache.delete(infoCache.keys().next().value!);
    }
  }
  infoCache.set(raw, info);
  return info;
}

/**
 * Shrinks an SVG before it is saved in the dashboard without changing how it renders: drops the
 * editable diagram draw.io can embed in a `content` attribute (often larger than the drawing),
 * the XML prolog, comments, and whitespace between SVG tags.
 */
export function slimSvg(raw: string): string {
  const xml = new DOMParser().parseFromString(raw.trim(), 'image/svg+xml');
  const root = xml.documentElement;
  if (xml.getElementsByTagName('parsererror').length || !root || tagName(root) !== 'svg') {
    return raw;
  }
  root.removeAttribute('content');
  removeLabelFallbacks(root);

  const removable: Node[] = [];
  const walker = xml.createTreeWalker(root, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.COMMENT_NODE || isLayoutWhitespace(node)) {
      removable.push(node);
    }
  }
  removable.forEach((node) => node.parentNode?.removeChild(node));

  return new XMLSerializer().serializeToString(root);
}

/**
 * draw.io puts each HTML label in a <switch> with a fallback for viewers without foreignObject
 * support: plain <text>, or in recent versions a PNG of the label (several KB each). Browsers always
 * render the foreignObject, so the fallbacks and the global "Text is not SVG" notice are never seen.
 * A <switch> shows only its first child whose conditions pass, so only branches after a leading
 * unconditional foreignObject are unreachable; other switches, e.g. per-language text, are kept.
 */
function removeLabelFallbacks(root: Element) {
  for (const sw of Array.from(root.getElementsByTagName('*')).filter((el) => tagName(el) === 'switch')) {
    const [first, ...rest] = Array.from(sw.children);
    if (first && tagName(first) === 'foreignobject' && !SWITCH_CONDITIONS.some((attr) => first.hasAttribute(attr))) {
      rest.forEach((child) => child.remove());
    } else if (normalizeText(sw.textContent ?? '') === DRAWIO_FO_WARNING) {
      sw.remove();
    }
  }
}

/** Whitespace in text, styles and HTML labels can be visible, so only drop it between SVG shapes. */
function isLayoutWhitespace(node: Node): boolean {
  if (node.textContent?.trim()) {
    return false;
  }
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (WHITESPACE_SENSITIVE.has(tagName(el))) {
      return false;
    }
  }
  return true;
}

/**
 * Returns sanitized SVG markup that is safe to inject. HTML labels inside <foreignObject>
 * (used by draw.io) and internal <use> references are not allowed by the SVG sanitizer, so they are
 * swapped for placeholders, sanitized separately and restored afterwards.
 */
export function prepareSvgMarkup(raw: string, scopeId: string, fit: SvgFit = SvgFit.Contain): string {
  const source = parseSvgRoot(raw);
  if (!source) {
    return '';
  }

  const size = readIntrinsicSize(source);
  const foreignObjects: ForeignObjectStash[] = [];
  const uses: UseStash[] = [];
  const labelStyles: string[] = [];
  extractUnsupportedElements(source, foreignObjects, uses, labelStyles);

  const sanitized = textUtil.sanitizeSVGContent(new XMLSerializer().serializeToString(source));
  const doc = new DOMParser().parseFromString(sanitized, 'text/html');
  const root = doc.querySelector('svg');
  if (!root) {
    return '';
  }

  restoreForeignObjects(doc, root, foreignObjects);
  restoreLabelStyles(doc, root, labelStyles);
  blockExternalLoads(root);
  removeDrawioTextWarning(root);
  scopeIds(root, scopeId, uses);
  hardenLinks(root);
  applyRootLayout(root, size, fit);

  return new XMLSerializer().serializeToString(root);
}

function extractUnsupportedElements(
  source: Element,
  foreignObjects: ForeignObjectStash[],
  uses: UseStash[],
  labelStyles: string[]
) {
  const doc = source.ownerDocument;
  const serializer = new XMLSerializer();
  const all = Array.from(source.getElementsByTagName('*'));

  for (const el of all) {
    const tag = tagName(el);
    if (tag === 'foreignobject') {
      // A <style> in a label is HTML raw text, where the &gt; that serializing writes for `>` is
      // never decoded again, so its CSS is moved out and restored as an SVG <style>.
      for (const style of Array.from(el.getElementsByTagName('style'))) {
        labelStyles.push(style.textContent ?? '');
        style.remove();
      }
      const html = Array.from(el.childNodes)
        .map((node) => serializer.serializeToString(node))
        .join('');
      const placeholder = doc.createElementNS(SVG_NS, 'g');
      placeholder.setAttribute(FO_PLACEHOLDER_ATTR, String(foreignObjects.length));
      foreignObjects.push({ attrs: pickGeometry(el), html });
      el.replaceWith(placeholder);
    } else if (tag === 'use') {
      const href = el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '';
      const placeholder = doc.createElementNS(SVG_NS, 'g');
      if (href.startsWith('#')) {
        placeholder.setAttribute(USE_PLACEHOLDER_ATTR, String(uses.length));
        uses.push({ attrs: pickGeometry(el), href: href.slice(1) });
      }
      el.replaceWith(placeholder);
    }
  }
}

function pickGeometry(el: Element): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const name of GEOMETRY_ATTRS) {
    const value = el.getAttribute(name)?.trim();
    if (value && GEOMETRY_VALUE.test(value)) {
      attrs[name] = value;
    }
  }
  const transform = el.getAttribute('transform')?.trim();
  if (transform && TRANSFORM_VALUE.test(transform)) {
    attrs.transform = transform;
  }
  return attrs;
}

function restoreForeignObjects(doc: Document, root: Element, stash: ForeignObjectStash[]) {
  for (const placeholder of Array.from(root.querySelectorAll(`[${FO_PLACEHOLDER_ATTR}]`))) {
    const entry = stash[Number(placeholder.getAttribute(FO_PLACEHOLDER_ATTR))];
    if (!entry) {
      placeholder.remove();
      continue;
    }

    const fo = doc.createElementNS(SVG_NS, 'foreignObject');
    for (const [name, value] of Object.entries(entry.attrs)) {
      fo.setAttribute(name, value);
    }
    fo.setAttribute('style', 'overflow: visible; text-align: left;');
    fo.setAttribute('pointer-events', 'none');

    const body = new DOMParser().parseFromString(textUtil.sanitize(entry.html), 'text/html').body;
    for (const node of Array.from(body.childNodes)) {
      fo.appendChild(doc.importNode(node, true));
    }
    placeholder.replaceWith(fo);
  }
}

/**
 * Removes attributes that would make the browser request something from outside the diagram: URLs
 * other than #fragment and data: (link targets on <a> are kept, since they only load on click),
 * srcset, and styles or presentation attributes whose url() points elsewhere.
 */
function blockExternalLoads(root: Element) {
  for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
    const isLink = tagName(el) === 'a';
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      const blocked = URL_ATTRS.has(name)
        ? !(isLink && name.endsWith('href')) && !value.startsWith('#') && !/^data:/i.test(value)
        : name === 'srcset' ||
          (name === 'style' && loadsExternalResource(value)) ||
          (!name.startsWith('data-') && value.includes('(') && loadsExternalResource(value));
      if (blocked) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

/** The CSS is only ever set as text, and scopeIds replaces it with scoped CSS like any other <style>. */
function restoreLabelStyles(doc: Document, root: Element, labelStyles: string[]) {
  for (const css of labelStyles) {
    const style = doc.createElementNS(SVG_NS, 'style');
    style.textContent = css;
    root.appendChild(style);
  }
}

/** draw.io appends a fallback warning for viewers without foreignObject support. */
function removeDrawioTextWarning(root: Element) {
  for (const sw of Array.from(root.querySelectorAll('switch'))) {
    const link = sw.querySelector('a');
    if (link && normalizeText(link.textContent ?? '') === DRAWIO_FO_WARNING) {
      sw.remove();
    }
  }
}

/**
 * Prefixes element IDs so several diagrams on one dashboard (which often reuse IDs like
 * `dropShadow` or deterministic gradient names) don't reference each other's definitions.
 */
function scopeIds(root: Element, scopeId: string, uses: UseStash[]) {
  const ids = new Map<string, string>();
  for (const el of Array.from(root.querySelectorAll('[id]'))) {
    const id = el.getAttribute('id')!;
    const scoped = scopedId(scopeId, id);
    ids.set(id, scoped);
    el.setAttribute('id', scoped);
  }
  const renameId = (id: string) => ids.get(id);

  // Keyframe names are page-wide, so the ones a diagram defines are scoped like its IDs.
  const styles = Array.from(root.querySelectorAll('style'));
  const keyframes = new Set(styles.flatMap((style) => findKeyframeNames(style.textContent ?? '')));
  const renameKeyframes = (name: string) => (keyframes.has(name) ? scopedId(scopeId, name) : undefined);

  for (const el of Array.from(root.getElementsByTagName('*'))) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name === 'style' && keyframes.size) {
        attr.value = renameAnimationNames(attr.value, renameKeyframes);
      }
      if (attr.value.includes('url(')) {
        attr.value = rewriteUrlRefs(attr.value, renameId);
      } else if ((attr.localName === 'href' || attr.name === 'xlink:href') && attr.value.startsWith('#')) {
        const renamed = renameId(attr.value.slice(1));
        if (renamed) {
          attr.value = `#${renamed}`;
        }
      }
    }
  }

  for (const style of styles) {
    style.textContent = scopeCss(style.textContent ?? '', `[${SCOPE_ATTR}="${scopeId}"]`, renameId, renameKeyframes);
  }

  const doc = root.ownerDocument;
  for (const placeholder of Array.from(root.querySelectorAll(`[${USE_PLACEHOLDER_ATTR}]`))) {
    const entry = uses[Number(placeholder.getAttribute(USE_PLACEHOLDER_ATTR))];
    const href = entry && renameId(entry.href);
    if (!entry || !href) {
      placeholder.remove();
      continue;
    }
    const use = doc.createElementNS(SVG_NS, 'use');
    for (const [name, value] of Object.entries(entry.attrs)) {
      use.setAttribute(name, value);
    }
    use.setAttribute('href', `#${href}`);
    placeholder.replaceWith(use);
  }
}

function hardenLinks(root: Element) {
  for (const link of Array.from(root.querySelectorAll('a'))) {
    const href = link.getAttribute('href') ?? link.getAttribute('xlink:href') ?? '';
    if (/^https?:/i.test(href)) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    }
  }
}

function applyRootLayout(root: Element, size: { width?: number; height?: number }, fit: SvgFit) {
  if (!root.hasAttribute('viewBox') && size.width && size.height) {
    root.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
  }
  root.setAttribute('width', '100%');
  root.setAttribute('height', '100%');
  root.setAttribute('preserveAspectRatio', fit === SvgFit.Fill ? 'none' : 'xMidYMid meet');

  // Only keep the background from the root style; position/transform/color-scheme would let the
  // diagram escape its box or ignore the Grafana theme.
  const background = (root as SVGElement).style?.getPropertyValue('background-color');
  root.removeAttribute('style');
  if (background) {
    (root as SVGElement).style.setProperty('background-color', background);
  }
}

export function readIntrinsicSize(root: Element): { width?: number; height?: number } {
  const width = parsePixels(root.getAttribute('width'));
  const height = parsePixels(root.getAttribute('height'));
  if (width && height) {
    return { width, height };
  }
  const viewBox = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
    return { width: viewBox[2], height: viewBox[3] };
  }
  return {};
}

function parsePixels(value: string | null): number | undefined {
  const match = /^\s*(\d*\.?\d+)\s*(px)?\s*$/.exec(value ?? '');
  const parsed = match ? Number(match[1]) : NaN;
  return parsed > 0 ? parsed : undefined;
}

function readMeta(el: Element): Record<string, string> {
  const meta: Record<string, string> = {};
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith(META_PREFIX)) {
      meta[attr.name.slice(META_PREFIX.length)] = attr.value;
    }
  }
  return meta;
}

function isInsideNonRendered(el: Element, root: Element): boolean {
  let parent = el.parentElement;
  while (parent && parent !== root) {
    if (NON_RENDERED_CONTAINERS.has(tagName(parent))) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

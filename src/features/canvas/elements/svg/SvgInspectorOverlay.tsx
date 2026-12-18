import * as React from 'react';
import { css, cx } from '@emotion/css';
import { type RefObject, useEffect, useLayoutEffect, useState } from 'react';
import { type Observable } from 'rxjs';

import { type DataFrame, type GrafanaTheme2 } from '@grafana/data';
import { Stack, useStyles2, useTheme2 } from '@grafana/ui';

import { findTarget, findTextHolder, indexTargets } from './bindings';
import { describeSource, getBindingStatus, getPropertyLabel } from './bindingStatus';
import {
  type PickRequest,
  resolvePickTarget,
  svgInspectorState,
  svgShapePicked,
  updateSvgInspector,
} from './inspector';
import { collectParts, primaryLabels, tagName } from './parts';
import { type SvgTarget } from './sanitize';
import { type SvgBindingConfig } from './svg';

export const HIGHLIGHT_ATTR = 'data-svg-highlight';
export const BOUND_ATTR = 'data-svg-bound';

const BLOCKED_POINTER_EVENTS = ['pointerdown', 'mousedown', 'touchstart'];

/**
 * While a pick is requested, clicking a shape reports it to the bindings editor instead of
 * selecting or dragging the canvas element. Returns the shape under the pointer.
 */
export function useShapePicker(
  ref: RefObject<HTMLDivElement | null>,
  scopeId: string,
  markup: string,
  request: PickRequest | undefined
): string | undefined {
  const [hovered, setHovered] = useState<string>();

  useEffect(() => {
    // The bindings editor lists the hovered shape's bindings first, so share it beyond this component.
    const report = (target: string | undefined) => {
      setHovered(target);
      if (svgInspectorState.getValue().hovered !== target) {
        updateSvgInspector({ hovered: target });
      }
    };

    const container = ref.current;
    if (!container || request === undefined) {
      report(undefined);
      return;
    }

    const stop = (event: Event) => event.stopPropagation();
    const onOver = (event: PointerEvent) => report(resolvePickTarget(event.target as Element, container, scopeId));
    const onLeave = () => report(undefined);
    const onClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const target = resolvePickTarget(event.target as Element, container, scopeId);
      if (target) {
        svgShapePicked.next({ request, target });
        updateSvgInspector({ pick: undefined });
      }
    };

    container.addEventListener('pointerover', onOver);
    container.addEventListener('pointerleave', onLeave);
    container.addEventListener('click', onClick);
    BLOCKED_POINTER_EVENTS.forEach((type) => container.addEventListener(type, stop));
    return () => {
      container.removeEventListener('pointerover', onOver);
      container.removeEventListener('pointerleave', onLeave);
      container.removeEventListener('click', onClick);
      BLOCKED_POINTER_EVENTS.forEach((type) => container.removeEventListener(type, stop));
      report(undefined);
    };
  }, [ref, scopeId, markup, request]);

  return hovered;
}

/** Marks every bound shape so pick mode can show what is already bound. */
export function useBoundMarkers(
  ref: RefObject<HTMLDivElement | null>,
  scopeId: string,
  markup: string,
  targets: string[] | undefined
) {
  const targetKey = targets?.join('\n') ?? '';
  useLayoutEffect(() => {
    const container = ref.current;
    if (!container || !targetKey) {
      return;
    }
    const unmark = targetKey.split('\n').map((target) => markOwnParts(container, target, scopeId, BOUND_ATTR));
    return () => unmark.forEach((restore) => restore());
  }, [ref, scopeId, markup, targetKey]);
}

/**
 * Marks only the target's own shapes and label. A draw.io container's group also holds every cell
 * inside it, so marking the group would light up the whole container.
 */
function markOwnParts(container: Element, target: string, scopeId: string, attr: string): () => void {
  const node = findTarget(container, target, scopeId);
  if (!node) {
    return () => {};
  }
  const { shapes, labels } = collectParts(node);
  const parts = [...shapes, ...primaryLabels(labels)];
  parts.forEach((part) => part.setAttribute(attr, ''));
  return () => parts.forEach((part) => part.removeAttribute(attr));
}

export interface ScreenScale {
  /** Element pixels per screen pixel; badges are scaled by this to stay the same size on screen. */
  element: number;
  /** SVG user units per screen pixel, for the highlight glow drawn inside the diagram. */
  diagram: number;
}

const UNSCALED: ScreenScale = { element: 1, diagram: 1 };

/**
 * Canvas pan and zoom (and diagrams fitted to a smaller element) scale everything inside the element.
 * Zooming changes a transform, not the layout, so no resize event fires and the canvas reports zoom
 * changes separately. Measures only while active, at most once per frame.
 */
export function useScreenScale(
  ref: RefObject<HTMLDivElement | null>,
  active: boolean,
  { zoomed, markup }: { zoomed?: Observable<unknown>; markup: string }
): ScreenScale {
  const [scale, setScale] = useState<ScreenScale>(UNSCALED);

  useEffect(() => {
    if (!active || typeof requestAnimationFrame === 'undefined') {
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const next = measureScreenScale(ref.current);
      setScale((prev) => (changed(prev.element, next.element) || changed(prev.diagram, next.diagram) ? next : prev));
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(measure);
    };
    schedule();

    const resizes = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    const container = ref.current;
    if (resizes && container) {
      resizes.observe(container);
      const svg = container.querySelector('svg');
      if (svg) {
        resizes.observe(svg);
      }
    }
    const subscription = zoomed?.subscribe(schedule);

    return () => {
      cancelAnimationFrame(frame);
      resizes?.disconnect();
      subscription?.unsubscribe();
    };
  }, [ref, active, zoomed, markup]);

  return active ? scale : UNSCALED;
}

export function measureScreenScale(container: HTMLElement | null): ScreenScale {
  const box = container?.getBoundingClientRect();
  if (!container || !box?.width || !box.height) {
    return UNSCALED;
  }
  const element = container.offsetWidth / box.width;
  const svg = container.querySelector('svg');
  const [, , width, height] = (svg?.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  if (!svg || !(width > 0) || !(height > 0)) {
    return { element, diagram: element };
  }
  const rect = svg.getBoundingClientRect();
  // "Contain" fits the viewBox to the smaller dimension.
  const screenPerUnit = Math.min(rect.width / width, rect.height / height);
  return { element, diagram: screenPerUnit ? 1 / screenPerUnit : element };
}

function changed(previous: number, next: number): boolean {
  return Math.abs(previous - next) > previous * 0.01;
}

export function useShapeHighlight(
  ref: RefObject<HTMLDivElement | null>,
  scopeId: string,
  markup: string,
  target: string | undefined
) {
  useLayoutEffect(() => {
    if (!ref.current || !target) {
      return;
    }
    return markOwnParts(ref.current, target, scopeId, HIGHLIGHT_ATTR);
  }, [ref, scopeId, markup, target]);
}

interface BadgesProps {
  containerRef: RefObject<HTMLDivElement | null>;
  scopeId: string;
  markup: string;
  bindings: SvgBindingConfig[];
  targets: SvgTarget[];
  frames?: DataFrame[];
  /** Element pixels per screen pixel, see useScreenScale */
  scale?: number;
}

type Positions = Record<string, { left: number; top: number }>;

/** Labels each bound shape with the fields, queries and current values that drive it. */
export function BindingBadges({ containerRef, scopeId, markup, bindings, targets, frames, scale = 1 }: BadgesProps) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const [positions, setPositions] = useState<Positions>({});
  const targetKey = bindings.map((binding) => binding.target ?? '').join('\n');

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const measure = () => setPositions(measureTargets(container, scopeId, targetKey.split('\n')));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, scopeId, markup, targetKey]);

  return (
    <div className={styles.layer} data-testid="svg-binding-badges">
      {bindings.map((binding, index) => {
        const position = binding.target ? positions[binding.target] : undefined;
        if (!position) {
          return null;
        }
        const status = getBindingStatus(binding, frames, targets);
        if (!status.properties.length) {
          return null;
        }
        const missing = status.properties.some(({ source }) => source && !source.found);
        return (
          <div
            key={index}
            className={cx(styles.badge, missing && styles.problem)}
            style={{ ...position, transform: scale === 1 ? undefined : `scale(${scale})` }}
          >
            {status.properties.map(({ property, source, fixed }) => (
              <Stack key={property} alignItems="center" gap={0.5}>
                {property !== 'text' && (
                  <span
                    className={styles.dot}
                    style={{ background: source?.color ?? theme.visualization.getColorByName(fixed ?? '') }}
                  />
                )}
                {getPropertyLabel(property)}: {source ? describeSource(source) : fixed}
              </Stack>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function measureTargets(container: HTMLElement, scopeId: string, targets: string[]): Positions {
  const box = container.getBoundingClientRect();
  // The canvas can be zoomed with a transform; badges are positioned in unscaled element pixels.
  const scale = box.width ? container.offsetWidth / box.width : 1;
  const positions: Positions = {};
  const findTargetIn = indexTargets(container, scopeId);
  for (const target of targets) {
    const node = target ? findTargetIn(target) : undefined;
    const rect = node && targetRect(node);
    if (rect) {
      positions[target] = { left: (rect.left - box.left) * scale, top: (rect.top - box.top) * scale };
    }
  }
  return positions;
}

/** draw.io labels declare a box the size of the whole diagram, so measure shapes, then label text. */
function targetRect(node: Element): { left: number; top: number } | undefined {
  const { shapes, labels } = collectParts(node);
  const measured = shapes.length
    ? shapes
    : primaryLabels(labels).map((label) => (tagName(label) === 'foreignobject' ? findTextHolder(label) : label));
  const rects = measured.map((el) => el.getBoundingClientRect());
  if (!rects.length) {
    return undefined;
  }
  return {
    left: Math.min(...rects.map((rect) => rect.left)),
    top: Math.min(...rects.map((rect) => rect.top)),
  };
}

const getStyles = (theme: GrafanaTheme2) => ({
  layer: css({
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    overflow: 'hidden',
  }),
  badge: css({
    position: 'absolute',
    transformOrigin: '0 0',
    padding: theme.spacing(0.25, 0.5),
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.medium}`,
    borderRadius: theme.shape.radius.default,
    boxShadow: theme.shadows.z1,
    color: theme.colors.text.primary,
    fontSize: 10,
    lineHeight: 1.4,
    whiteSpace: 'nowrap',
    opacity: 0.92,
  }),
  problem: css({
    borderColor: theme.colors.error.border,
  }),
  dot: css({
    display: 'inline-block',
    width: 8,
    height: 8,
    borderRadius: '50%',
    border: `1px solid ${theme.colors.border.medium}`,
  }),
});

import * as React from 'react';
import { css, cx } from '@emotion/css';
import { type RefObject, useEffect, useLayoutEffect, useState } from 'react';

import { type DataFrame, type GrafanaTheme2 } from '@grafana/data';
import { useStyles2, useTheme2 } from '@grafana/ui';

import { findTarget, findTextHolder } from './bindings';
import { describeSource, getBindingStatus, getPropertyLabel } from './bindingStatus';
import { type PickRequest, resolvePickTarget, svgShapePicked, updateSvgInspector } from './inspector';
import { collectParts, primaryLabels, tagName } from './parts';
import { type SvgTarget } from './sanitize';
import { type SvgBindingConfig } from './svg';

export const HIGHLIGHT_ATTR = 'data-svg-highlight';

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
    const container = ref.current;
    if (!container || request === undefined) {
      setHovered(undefined);
      return;
    }

    const stop = (event: Event) => event.stopPropagation();
    const onOver = (event: PointerEvent) => setHovered(resolvePickTarget(event.target as Element, container, scopeId));
    const onLeave = () => setHovered(undefined);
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
    };
  }, [ref, scopeId, markup, request]);

  return hovered;
}

export function useShapeHighlight(
  ref: RefObject<HTMLDivElement | null>,
  scopeId: string,
  markup: string,
  target: string | undefined
) {
  useLayoutEffect(() => {
    const node = ref.current && target ? findTarget(ref.current, target, scopeId) : undefined;
    if (!node) {
      return;
    }
    node.setAttribute(HIGHLIGHT_ATTR, '');
    return () => node.removeAttribute(HIGHLIGHT_ATTR);
  }, [ref, scopeId, markup, target]);
}

interface BadgesProps {
  containerRef: RefObject<HTMLDivElement | null>;
  scopeId: string;
  markup: string;
  bindings: SvgBindingConfig[];
  targets: SvgTarget[];
  frames?: DataFrame[];
}

type Positions = Record<string, { left: number; top: number }>;

/** Labels each bound shape with the fields, queries and current values that drive it. */
export function BindingBadges({ containerRef, scopeId, markup, bindings, targets, frames }: BadgesProps) {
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
          <div key={index} className={cx(styles.badge, missing && styles.problem)} style={position}>
            {status.properties.map(({ property, source, fixed }) => (
              <div key={property} className={styles.line}>
                {property !== 'text' && (
                  <span
                    className={styles.dot}
                    style={{ background: source?.color ?? theme.visualization.getColorByName(fixed ?? '') }}
                  />
                )}
                {getPropertyLabel(property)}: {source ? describeSource(source) : fixed}
              </div>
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
  for (const target of targets) {
    const node = target ? findTarget(container, target, scopeId) : undefined;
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
  line: css({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(0.5),
  }),
  dot: css({
    display: 'inline-block',
    width: 8,
    height: 8,
    borderRadius: '50%',
    border: `1px solid ${theme.colors.border.medium}`,
  }),
});

import * as React from 'react';
import { css, cx } from '@emotion/css';
import { useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { useObservable } from 'react-use';

import { type GrafanaTheme2 } from '@grafana/data';
import { t } from '@grafana/i18n';
import { type ColorDimensionConfig, type TextDimensionConfig, TextDimensionMode } from '@grafana/schema';
import { Box, usePanelContext, useStyles2, useTheme2 } from '@grafana/ui';
import { isSvgElementEnabled } from '../../../../featureFlags';
import { type DimensionContext } from '../../../dimensions/context';

import { type CanvasElementItem, type CanvasElementOptions, type CanvasElementProps } from '../../element';
import { type ElementState } from '../../runtime/element';

import { applySvgBindings, type ResolvedSvgBinding } from './bindings';
import { getActiveTarget, svgInspectorState, updateSvgInspector } from './inspector';
import { getSvgInfo, prepareSvgMarkup, SCOPE_ATTR, SvgFit } from './sanitize';
import { SvgBindingsEditor } from './SvgBindingsEditor';
import { SvgContentEditor } from './SvgContentEditor';
import {
  BindingBadges,
  BOUND_ATTR,
  HIGHLIGHT_ATTR,
  useBoundMarkers,
  useScreenScale,
  useShapeHighlight,
  useShapePicker,
} from './SvgInspectorOverlay';

const GLOW_UNIT_VAR = '--svg-glow-unit';

export interface SvgBindingConfig {
  /** draw.io cell ID (data-cell-id) or SVG element ID */
  target?: string;
  fill?: ColorDimensionConfig;
  stroke?: ColorDimensionConfig;
  text?: TextDimensionConfig;
  textColor?: ColorDimensionConfig;
}

export interface SvgConfig {
  content?: TextDimensionConfig;
  fit?: SvgFit;
  bindings?: SvgBindingConfig[];
}

export interface SvgData {
  content: string;
  fit: SvgFit;
  bindings: ResolvedSvgBinding[];
}

export interface SvgEditorSettings {
  element?: ElementState;
}

function SvgDisplay({ data, config, isSelected }: CanvasElementProps<SvgConfig, SvgData>) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const scene = usePanelContext().instanceState?.scene;
  const isEditing = Boolean(scene?.isEditingEnabled);
  const containerRef = useRef<HTMLDivElement>(null);
  const inspector = useObservable(svgInspectorState, svgInspectorState.getValue());

  const scopeId = `svg${useId().replace(/[^\w-]/g, '')}`;
  const enabled = isSvgElementEnabled();
  const content = data?.content ?? '';
  const fit = data?.fit ?? SvgFit.Contain;
  const markup = useMemo(
    () => (enabled ? prepareSvgMarkup(content, scopeId, fit) : ''),
    [enabled, content, scopeId, fit]
  );
  // React compares this prop by reference; a new object on every render would reset the SVG and
  // drop the binding changes applied below.
  const innerHtml = useMemo(() => ({ __html: markup }), [markup]);
  const bindings = data?.bindings;

  useLayoutEffect(() => {
    if (!containerRef.current || !bindings?.length) {
      return;
    }
    return applySvgBindings(containerRef.current, bindings, scopeId);
  }, [markup, bindings, scopeId]);

  // Bindings show on the selected element while its bindings editor is open. Picking also needs the
  // canvas in editing mode, since only then does the element receive clicks.
  const inspecting = enabled && Boolean(isSelected) && inspector.editorOpen;
  const pickable = inspecting && isEditing;
  const pickRequest = pickable ? inspector.pick : undefined;

  useEffect(() => {
    if (!pickable) {
      return;
    }
    updateSvgInspector({ canPick: true });
    return () => updateSvgInspector({ canPick: false, pick: undefined });
  }, [pickable]);

  const hovered = useShapePicker(containerRef, scopeId, markup, pickRequest);
  const activeTarget = inspecting ? getActiveTarget(inspector) : undefined;
  const highlighted = inspecting ? (hovered ?? activeTarget) : undefined;
  useShapeHighlight(containerRef, scopeId, markup, highlighted);
  useBoundMarkers(
    containerRef,
    scopeId,
    markup,
    pickRequest !== undefined ? (config?.bindings ?? []).flatMap((binding) => binding.target ?? []) : undefined
  );
  const badgeBindings = (config?.bindings ?? []).filter(
    (binding) =>
      (inspector.showAllBadges || (activeTarget && binding.target === activeTarget)) &&
      !(binding.target && inspector.hiddenBadges.includes(binding.target))
  );
  // Badges, the highlight and the halos shown while picking are all sized for the screen.
  const showsOverlay =
    inspecting && (badgeBindings.length > 0 || highlighted !== undefined || pickRequest !== undefined);
  const screenScale = useScreenScale(containerRef, showsOverlay, { zoomed: scene?.zoomed, markup });

  if (!enabled) {
    return (
      <div className={styles.placeholder}>
        {t(
          'canvas.svg-element.disabled',
          'SVG elements are disabled. Turn on the canvas.svgElement feature flag to show this diagram.'
        )}
      </div>
    );
  }

  if (!markup) {
    return (
      <div className={styles.placeholder}>
        {t('canvas.svg-element.placeholder', 'Upload an SVG or draw.io export in the element options')}
      </div>
    );
  }

  const picking = pickRequest !== undefined;
  return (
    <Box position="relative" width="100%" height="100%">
      <div
        ref={containerRef}
        className={cx(styles.container, picking && styles.picking)}
        // Links inside the diagram would otherwise navigate while elements are being selected.
        style={
          {
            colorScheme: theme.isDark ? 'dark' : 'light',
            pointerEvents: isEditing && !picking ? 'none' : undefined,
            [GLOW_UNIT_VAR]: screenScale.diagram,
          } as React.CSSProperties
        }
        {...{ [SCOPE_ATTR]: scopeId }}
        dangerouslySetInnerHTML={innerHtml}
      />
      {inspecting && badgeBindings.length > 0 && (
        <BindingBadges
          containerRef={containerRef}
          scopeId={scopeId}
          markup={markup}
          bindings={badgeBindings}
          targets={getSvgInfo(content).targets}
          frames={scene?.data?.series}
          scale={screenScale.element}
        />
      )}
    </Box>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  container: css({
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    // Keeps position: fixed content from HTML labels inside the element box.
    contain: 'layout paint',
    '& > svg': {
      display: 'block',
    },
    // Glow sizes are in diagram units, scaled to stay the same on screen at any zoom. The highlight
    // rule comes after the bound rule so the shape being hovered or edited stands out.
    [`& [${BOUND_ATTR}]`]: {
      filter: `drop-shadow(0 0 calc(1.5px * var(${GLOW_UNIT_VAR}, 1)) ${theme.colors.primary.border})`,
    },
    [`& [${HIGHLIGHT_ATTR}]`]: {
      filter: [2, 6]
        .map((px) => `drop-shadow(0 0 calc(${px}px * var(${GLOW_UNIT_VAR}, 1)) ${theme.colors.primary.main})`)
        .join(' '),
    },
  }),
  picking: css({
    cursor: 'crosshair',
    '& *': {
      cursor: 'crosshair !important',
    },
  }),
  placeholder: css({
    width: '100%',
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: theme.colors.text.secondary,
    fontSize: theme.typography.bodySmall.fontSize,
    textAlign: 'center',
    padding: theme.spacing(1),
    border: `1px dashed ${theme.colors.border.medium}`,
    borderRadius: theme.shape.radius.default,
  }),
});

function hasText(config?: TextDimensionConfig): config is TextDimensionConfig {
  return Boolean(config && ((config.mode ?? TextDimensionMode.Fixed) !== TextDimensionMode.Fixed || config.fixed));
}

export const svgItem: CanvasElementItem<SvgConfig, SvgData> = {
  id: 'svg',
  name: 'SVG / draw.io',
  description: 'Sanitized SVG, such as a draw.io export, with shapes bound to data',

  display: SvgDisplay,

  isEnabled: isSvgElementEnabled,

  defaultSize: {
    width: 240,
    height: 160,
  },

  getNewOptions: (options) => ({
    ...options,
    config: {
      content: { mode: TextDimensionMode.Fixed, fixed: '' },
      fit: SvgFit.Contain,
      bindings: [],
    },
    background: {
      color: {
        fixed: 'transparent',
      },
    },
    placement: {
      width: options?.placement?.width ?? 240,
      height: options?.placement?.height ?? 160,
      top: options?.placement?.top ?? 100,
      left: options?.placement?.left ?? 100,
      rotation: options?.placement?.rotation ?? 0,
    },
    links: options?.links ?? [],
  }),

  prepareData: (ctx: DimensionContext, elementOptions: CanvasElementOptions<SvgConfig>) => {
    const config = elementOptions.config;
    const resolveColor = (color?: ColorDimensionConfig) =>
      color && (color.field || color.fixed) ? ctx.getColor(color).value() : undefined;

    return {
      content: config?.content ? (ctx.getText(config.content).value() ?? '') : '',
      fit: config?.fit ?? SvgFit.Contain,
      bindings: (config?.bindings ?? [])
        .filter((binding): binding is SvgBindingConfig & { target: string } => Boolean(binding?.target))
        .map((binding) => ({
          target: binding.target,
          fill: resolveColor(binding.fill),
          stroke: resolveColor(binding.stroke),
          textColor: resolveColor(binding.textColor),
          text: hasText(binding.text) ? (ctx.getText(binding.text).value() ?? '') : undefined,
        })),
    };
  },

  registerOptionsUI: (builder, context) => {
    if (!isSvgElementEnabled()) {
      return;
    }
    const category = [t('canvas.svg-element.category', 'SVG')];
    const settings: SvgEditorSettings = { element: (context as { element?: ElementState }).element };

    builder
      .addCustomEditor({
        category,
        id: 'svgContent',
        path: 'config.content',
        name: t('canvas.svg-element.content', 'SVG content'),
        description: t(
          'canvas.svg-element.content-description',
          'Upload or paste an SVG (for example a draw.io export), or read it from a field.'
        ),
        editor: SvgContentEditor,
        settings,
      })
      .addRadio({
        category,
        path: 'config.fit',
        name: t('canvas.svg-element.fit', 'Fit'),
        settings: {
          options: [
            { value: SvgFit.Contain, label: t('canvas.svg-element.fit-contain', 'Contain') },
            { value: SvgFit.Fill, label: t('canvas.svg-element.fit-fill', 'Stretch') },
          ],
        },
        defaultValue: SvgFit.Contain,
      })
      .addCustomEditor({
        category: [t('canvas.svg-element.category-bindings', 'Shape bindings')],
        id: 'svgBindings',
        path: 'config.bindings',
        name: '',
        editor: SvgBindingsEditor,
        settings,
      });
  },
};

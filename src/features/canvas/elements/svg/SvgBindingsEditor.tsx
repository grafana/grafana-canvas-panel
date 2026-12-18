import * as React from 'react';
import { css, cx } from '@emotion/css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useObservable } from 'react-use';

import { type GrafanaTheme2, type StandardEditorProps, type StandardEditorsRegistryItem } from '@grafana/data';
import { t } from '@grafana/i18n';
import { type ColorDimensionConfig, type TextDimensionConfig } from '@grafana/schema';
import {
  Button,
  Combobox,
  type ComboboxOption,
  Field,
  Icon,
  IconButton,
  Stack,
  Text,
  useStyles2,
  useTheme2,
} from '@grafana/ui';
import { ColorDimensionEditor } from '../../../dimensions/editors/ColorDimensionEditor';
import { TextDimensionEditor } from '../../../dimensions/editors/TextDimensionEditor';
import { type TextDimensionOptions } from '../../../dimensions/types';

import {
  type BindingStatus,
  describeSource,
  getBindingStatus,
  getProcessedFrames,
  getPropertyLabel,
} from './bindingStatus';
import { getActiveTarget, type PickRequest, svgInspectorState, svgShapePicked, updateSvgInspector } from './inspector';
import { getSvgInfo, type SvgTarget } from './sanitize';
import { type SvgBindingConfig, type SvgData, type SvgEditorSettings } from './svg';

type Props = StandardEditorProps<SvgBindingConfig[] | undefined, SvgEditorSettings>;

const colorSettings = {
  settings: {
    isClearable: true,
    placeholder: 'Not bound',
  },
} as unknown as StandardEditorsRegistryItem<ColorDimensionConfig>;

const textSettings = { settings: {} } as StandardEditorsRegistryItem<TextDimensionConfig, TextDimensionOptions>;

export function SvgBindingsEditor({ value, onChange, context, item }: Props) {
  const styles = useStyles2(getStyles);
  const bindings = useMemo(() => value ?? [], [value]);
  const inspector = useObservable(svgInspectorState, svgInspectorState.getValue());

  const element = item.settings?.element;
  const content = (element?.data as SvgData | undefined)?.content ?? element?.options.config?.content?.fixed ?? '';
  const info = getSvgInfo(content);
  const targetOptions = useMemo(() => info.targets.map(toOption), [info.targets]);
  const statuses = bindings.map((binding) =>
    getBindingStatus(binding, getProcessedFrames(element) ?? context.data, info.targets)
  );
  const needsAttention = statuses.filter((status) => status.problems.length).length;

  const update = (index: number, patch: Partial<SvgBindingConfig>) => {
    if ('target' in patch) {
      updateSvgInspector({ focused: patch.target, highlight: patch.target });
    }
    onChange(bindings.map((binding, i) => (i === index ? { ...binding, ...patch } : binding)));
  };

  // A pick remembers a list position, so anything that shifts the list cancels it.
  const remove = (index: number) => {
    const clearFocus = bindings[index]?.target === inspector.focused;
    updateSvgInspector({ pick: undefined, ...(clearFocus && { focused: undefined, highlight: undefined }) });
    onChange(bindings.filter((_, i) => i !== index));
  };

  const add = () => {
    updateSvgInspector({ pick: undefined });
    onChange([{}, ...bindings]);
  };

  const toggleBadge = (target: string) => {
    const { hiddenBadges } = svgInspectorState.getValue();
    updateSvgInspector({
      hiddenBadges: hiddenBadges.includes(target)
        ? hiddenBadges.filter((hidden) => hidden !== target)
        : [...hiddenBadges, target],
    });
  };

  const pickUnavailable = inspector.canPick
    ? undefined
    : t('canvas.svg-element.pick-needs-editing', 'Turn on inline editing in the Canvas options to pick shapes');

  // The subscription outlives renders, so it reads the latest bindings through a ref.
  const latest = useRef({ bindings, onChange });
  useLayoutEffect(() => {
    latest.current = { bindings, onChange };
  });

  const rootRef = useRef<HTMLDivElement>(null);
  // Only the editor that started a pick applies its result, in case another editor is still mounted.
  const ownsPick = useRef(false);
  // A shape picked in the diagram keeps its bindings at the top of the list while it is edited. Clicks
  // inside the list do not pin, so cards never move under the pointer.
  const [pinned, setPinned] = useState<string>();

  useEffect(() => {
    updateSvgInspector({ editorOpen: true });
    const subscription = svgShapePicked.subscribe(({ request, target }) => {
      if (!ownsPick.current) {
        return;
      }
      ownsPick.current = false;
      const { bindings, onChange } = latest.current;
      updateSvgInspector({ focused: target });
      setPinned(target);

      if (request !== 'new') {
        onChange(bindings.map((binding, i) => (i === request ? { ...binding, target } : binding)));
      } else if (!bindings.some((binding) => binding.target === target)) {
        onChange([{ target }, ...bindings]);
      }
    });
    return () => {
      subscription.unsubscribe();
      updateSvgInspector({
        editorOpen: false,
        highlight: undefined,
        focused: undefined,
        pick: undefined,
        hiddenBadges: [],
      });
    };
  }, []);

  // Clicking anywhere outside the editor ends the active binding, highlight and pick. Menus and
  // color pickers opened from the editor render in Grafana's portal, so clicks there are inside.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const portal = document.getElementById('grafana-portal-container');
      if (rootRef.current?.contains(target) || portal?.contains(target)) {
        return;
      }
      setPinned(undefined);
      const { focused, highlight, pick } = svgInspectorState.getValue();
      if (focused !== undefined || highlight !== undefined || pick !== undefined) {
        updateSvgInspector({ focused: undefined, highlight: undefined, pick: undefined });
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  useEffect(() => {
    if (inspector.pick === undefined) {
      ownsPick.current = false;
    }
  }, [inspector.pick]);

  // Bindings for the shape under the pointer while picking come first, then the pinned shape's.
  const hovered = inspector.pick !== undefined ? inspector.hovered : undefined;
  const rank = (binding: SvgBindingConfig) => (binding.target === hovered ? 0 : binding.target === pinned ? 1 : 2);
  const orderedBindings = bindings
    .map((binding, index) => ({ binding, index }))
    .sort((a, b) => rank(a.binding) - rank(b.binding));
  const topTarget = orderedBindings[0]?.binding.target;
  const topIsPromoted = Boolean(topTarget) && (topTarget === hovered || topTarget === pinned);

  useEffect(() => {
    if (topIsPromoted) {
      rootRef.current?.querySelector('[data-binding-index]')?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [topTarget, topIsPromoted]);

  const togglePick = (request: PickRequest) => {
    const starting = inspector.pick !== request;
    ownsPick.current = starting;
    updateSvgInspector({ pick: starting ? request : undefined });
  };

  return (
    <div ref={rootRef}>
      <Stack direction="column" gap={1}>
        {!targetOptions.length && content && (
          <Text variant="bodySmall" color="secondary">
            {info.isDrawio
              ? t(
                  'canvas.svg-element.no-cells',
                  'No shape IDs found. In draw.io, export with "Optimize" turned off, or turn on "Embed cell metadata".'
                )
              : t('canvas.svg-element.no-targets', 'Add an SVG with id attributes or a draw.io export to bind shapes.')}
          </Text>
        )}

        {content && (
          <Stack direction="row" alignItems="center" justifyContent="space-between">
            <Text variant="bodySmall" color={needsAttention ? 'warning' : 'secondary'}>
              {bindings.length
                ? t('canvas.svg-element.binding-summary', '{{count}} bindings, {{problems}} need attention', {
                    count: bindings.length,
                    problems: needsAttention,
                  })
                : t('canvas.svg-element.binding-summary-empty', 'No bindings yet')}
            </Text>
            <IconButton
              name={inspector.showAllBadges ? 'eye' : 'eye-slash'}
              tooltip={
                inspector.showAllBadges
                  ? t('canvas.svg-element.hide-all-badges', 'Only show the badge for the binding you are editing')
                  : t('canvas.svg-element.show-all-badges', 'Show badges for all bindings on the canvas')
              }
              onClick={() => updateSvgInspector({ showAllBadges: !inspector.showAllBadges })}
            />
          </Stack>
        )}

        <Stack direction="row" gap={1} wrap="wrap">
          <Button
            icon="crosshair"
            size="sm"
            variant={inspector.pick === 'new' ? 'primary' : 'secondary'}
            onClick={() => togglePick('new')}
            disabled={!targetOptions.length || Boolean(pickUnavailable)}
            tooltip={targetOptions.length ? pickUnavailable : undefined}
          >
            {t('canvas.svg-element.add-from-diagram', 'Pick from diagram')}
          </Button>
          <Button icon="plus" size="sm" variant="secondary" onClick={add} disabled={!content}>
            {t('canvas.svg-element.add-binding', 'Add shape binding')}
          </Button>
        </Stack>
        {inspector.pick === 'new' && <PickHint />}

        {orderedBindings.map(({ binding, index }) => (
          <div
            key={index}
            data-binding-index={index}
            className={cx(
              styles.binding,
              binding.target && (binding.target === inspector.focused || binding.target === hovered) && styles.active,
              inspector.pick === index && styles.picking
            )}
            onMouseEnter={() => updateSvgInspector({ highlight: binding.target })}
            onMouseLeave={() => updateSvgInspector({ highlight: undefined })}
            // Stays active after the pointer leaves, since color pickers and menus open outside the card.
            onFocus={() => updateSvgInspector({ focused: binding.target })}
            onMouseDown={() => updateSvgInspector({ focused: binding.target })}
          >
            <Stack direction="row" alignItems="center" gap={1}>
              <div className={styles.grow}>
                <Combobox
                  options={targetOptions}
                  value={binding.target ?? null}
                  placeholder={t('canvas.svg-element.pick-shape', 'Pick a shape')}
                  createCustomValue
                  onChange={(option) => update(index, { target: option?.value })}
                />
              </div>
              {binding.target && (
                <BadgeToggle
                  hidden={inspector.hiddenBadges.includes(binding.target)}
                  // Space is kept on other cards so the shape picker does not resize while hovering.
                  visible={binding.target === getActiveTarget(inspector)}
                  onToggle={() => toggleBadge(binding.target!)}
                />
              )}
              <IconButton
                name="crosshair"
                variant={inspector.pick === index ? 'primary' : 'secondary'}
                tooltip={pickUnavailable ?? t('canvas.svg-element.pick-from-diagram', 'Pick the shape in the diagram')}
                disabled={Boolean(pickUnavailable)}
                onClick={() => togglePick(index)}
              />
              <IconButton
                name="trash-alt"
                tooltip={t('canvas.svg-element.remove-binding', 'Remove binding')}
                onClick={() => remove(index)}
              />
            </Stack>

            {inspector.pick === index && <PickHint />}
            <BindingStatusSummary status={statuses[index]} />

            <Field label={getPropertyLabel('fill')} className={styles.field}>
              <ColorDimensionEditor
                value={binding.fill as ColorDimensionConfig}
                onChange={(fill) => update(index, { fill })}
                context={context}
                item={colorSettings}
              />
            </Field>
            <Field label={getPropertyLabel('stroke')} className={styles.field}>
              <ColorDimensionEditor
                value={binding.stroke as ColorDimensionConfig}
                onChange={(stroke) => update(index, { stroke })}
                context={context}
                item={colorSettings}
              />
            </Field>
            <Field label={getPropertyLabel('text')} className={styles.field}>
              <TextDimensionEditor
                value={binding.text as TextDimensionConfig}
                onChange={(text) => update(index, { text })}
                context={context}
                item={textSettings}
              />
            </Field>
            <Field label={getPropertyLabel('textColor')} className={styles.field}>
              <ColorDimensionEditor
                value={binding.textColor as ColorDimensionConfig}
                onChange={(textColor) => update(index, { textColor })}
                context={context}
                item={colorSettings}
              />
            </Field>
          </div>
        ))}
      </Stack>
    </div>
  );
}

function PickHint() {
  return (
    <Text variant="bodySmall" color="info">
      {t('canvas.svg-element.pick-hint', 'Click a shape in the diagram, or click anywhere else to cancel.')}
    </Text>
  );
}

function BadgeToggle({ hidden, visible, onToggle }: { hidden: boolean; visible: boolean; onToggle: () => void }) {
  const styles = useStyles2(getStyles);
  return (
    <span className={cx(!visible && styles.reserved)} aria-hidden={!visible}>
      <IconButton
        name={hidden ? 'eye-slash' : 'eye'}
        tooltip={
          hidden
            ? t('canvas.svg-element.show-binding-badge', 'Show the badge for this binding on the canvas')
            : t('canvas.svg-element.hide-binding-badge', 'Hide the badge for this binding on the canvas')
        }
        onClick={onToggle}
      />
    </span>
  );
}

function BindingStatusSummary({ status }: { status: BindingStatus }) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();

  return (
    <div className={styles.status} data-testid="svg-binding-status">
      {status.properties.map(({ property, source, fixed }) => (
        <div key={property} className={styles.statusLine}>
          {property !== 'text' && (
            <span
              className={styles.dot}
              style={{ background: source?.color ?? theme.visualization.getColorByName(fixed ?? '') }}
            />
          )}
          <span className={styles.statusLabel}>{getPropertyLabel(property)}</span>
          <span className={cx(source && !source.found && styles.missing)}>
            {source
              ? describeSource(source)
              : t('canvas.svg-element.fixed-value', '{{value}} (fixed)', { value: fixed })}
          </span>
        </div>
      ))}
      {status.problems.map((problem) => (
        <div key={problem} className={cx(styles.statusLine, styles.missing)}>
          <Icon name="exclamation-triangle" size="xs" />
          {problem}
        </div>
      ))}
    </div>
  );
}

function toOption(target: SvgTarget): ComboboxOption<string> {
  const meta = Object.entries(target.meta)
    .filter(([key]) => key !== 'label')
    .map(([key, val]) => `${key}=${val}`)
    .join(', ');
  const ref = target.kind === 'cell' ? `cell ${target.id}` : `#${target.id}`;
  return {
    value: target.id,
    label: target.label || target.id,
    description: meta ? `${ref} · ${meta}` : ref,
  };
}

const getStyles = (theme: GrafanaTheme2) => ({
  binding: css({
    padding: theme.spacing(1),
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    '&:hover': {
      borderColor: theme.colors.primary.border,
    },
  }),
  active: css({
    borderColor: theme.colors.primary.border,
  }),
  picking: css({
    borderColor: theme.colors.primary.main,
  }),
  grow: css({
    flexGrow: 1,
    minWidth: 0,
  }),
  reserved: css({
    visibility: 'hidden',
  }),
  field: css({
    marginBottom: 0,
    marginTop: theme.spacing(1),
  }),
  status: css({
    marginTop: theme.spacing(1),
    fontSize: theme.typography.bodySmall.fontSize,
    color: theme.colors.text.secondary,
  }),
  statusLine: css({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(0.5),
  }),
  statusLabel: css({
    color: theme.colors.text.primary,
  }),
  dot: css({
    display: 'inline-block',
    flexShrink: 0,
    width: 8,
    height: 8,
    borderRadius: '50%',
    border: `1px solid ${theme.colors.border.medium}`,
  }),
  missing: css({
    color: theme.colors.warning.text,
  }),
});

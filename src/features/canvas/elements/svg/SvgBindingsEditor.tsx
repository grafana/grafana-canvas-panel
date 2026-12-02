import * as React from 'react';
import { css } from '@emotion/css';
import { useMemo } from 'react';

import { type GrafanaTheme2, type StandardEditorProps, type StandardEditorsRegistryItem } from '@grafana/data';
import { t } from '@grafana/i18n';
import { type ColorDimensionConfig, type TextDimensionConfig } from '@grafana/schema';
import { Button, Combobox, type ComboboxOption, Field, IconButton, Stack, Text, useStyles2 } from '@grafana/ui';
import { ColorDimensionEditor } from '../../../dimensions/editors/ColorDimensionEditor';
import { TextDimensionEditor } from '../../../dimensions/editors/TextDimensionEditor';
import { type TextDimensionOptions } from '../../../dimensions/types';

import { readSvgInfo, type SvgTarget } from './sanitize';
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
  const bindings = value ?? [];

  const element = item.settings?.element;
  const content = (element?.data as SvgData | undefined)?.content ?? element?.options.config?.content?.fixed ?? '';
  const info = useMemo(() => readSvgInfo(content), [content]);
  const targetOptions = useMemo(() => info.targets.map(toOption), [info.targets]);

  const update = (index: number, patch: Partial<SvgBindingConfig>) => {
    onChange(bindings.map((binding, i) => (i === index ? { ...binding, ...patch } : binding)));
  };

  const remove = (index: number) => {
    onChange(bindings.filter((_, i) => i !== index));
  };

  const add = () => {
    onChange([...bindings, {}]);
  };

  return (
    <Stack direction="column" gap={1}>
      {!targetOptions.length && (
        <Text variant="bodySmall" color="secondary">
          {info.isDrawio
            ? t(
                'canvas.svg-element.no-cells',
                'No shape IDs found. In draw.io, export with "Optimize" turned off, or turn on "Embed cell metadata".'
              )
            : t('canvas.svg-element.no-targets', 'Add an SVG with id attributes or a draw.io export to bind shapes.')}
        </Text>
      )}

      {bindings.map((binding, index) => (
        <div key={index} className={styles.binding}>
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
            <IconButton
              name="trash-alt"
              tooltip={t('canvas.svg-element.remove-binding', 'Remove binding')}
              onClick={() => remove(index)}
            />
          </Stack>

          <Field label={t('canvas.svg-element.binding-fill', 'Fill')} className={styles.field}>
            <ColorDimensionEditor
              value={binding.fill as ColorDimensionConfig}
              onChange={(fill) => update(index, { fill })}
              context={context}
              item={colorSettings}
            />
          </Field>
          <Field label={t('canvas.svg-element.binding-stroke', 'Stroke')} className={styles.field}>
            <ColorDimensionEditor
              value={binding.stroke as ColorDimensionConfig}
              onChange={(stroke) => update(index, { stroke })}
              context={context}
              item={colorSettings}
            />
          </Field>
          <Field label={t('canvas.svg-element.binding-text', 'Label text')} className={styles.field}>
            <TextDimensionEditor
              value={binding.text as TextDimensionConfig}
              onChange={(text) => update(index, { text })}
              context={context}
              item={textSettings}
            />
          </Field>
          <Field label={t('canvas.svg-element.binding-text-color', 'Label color')} className={styles.field}>
            <ColorDimensionEditor
              value={binding.textColor as ColorDimensionConfig}
              onChange={(textColor) => update(index, { textColor })}
              context={context}
              item={colorSettings}
            />
          </Field>
        </div>
      ))}

      <Button icon="plus" size="sm" variant="secondary" onClick={add} disabled={!content}>
        {t('canvas.svg-element.add-binding', 'Add shape binding')}
      </Button>
    </Stack>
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
  }),
  grow: css({
    flexGrow: 1,
    minWidth: 0,
  }),
  field: css({
    marginBottom: 0,
    marginTop: theme.spacing(1),
  }),
});

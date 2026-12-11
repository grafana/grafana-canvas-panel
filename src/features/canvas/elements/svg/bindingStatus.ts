import { type DataFrame, type Field, FieldType, formattedValueToString, getFieldDisplayName } from '@grafana/data';
import { t } from '@grafana/i18n';
import { type ColorDimensionConfig, type TextDimensionConfig, TextDimensionMode } from '@grafana/schema';
import { findField, getLastNotNullFieldValue } from '../../../dimensions/utils';
import { type ElementState } from '../../runtime/element';

import { type SvgTarget } from './sanitize';
import { type SvgBindingConfig } from './svg';

export type BindingProperty = 'fill' | 'stroke' | 'text' | 'textColor';

export const BINDING_PROPERTIES: BindingProperty[] = ['fill', 'stroke', 'text', 'textColor'];

export interface FieldSource {
  field: string;
  found: boolean;
  /** Query the field came from */
  refId?: string;
  /** Latest value, formatted with the field's unit and decimals */
  value?: string;
  /** Threshold or color-scheme color for the latest value */
  color?: string;
}

export interface PropertyStatus {
  property: BindingProperty;
  fixed?: string;
  source?: FieldSource;
}

export interface BindingStatus {
  target?: string;
  targetFound: boolean;
  targetLabel?: string;
  properties: PropertyStatus[];
  problems: string[];
}

export function getBindingStatus(
  binding: SvgBindingConfig,
  frames: DataFrame[] | undefined,
  targets: SvgTarget[]
): BindingStatus {
  const match = binding.target ? targets.find((target) => target.id === binding.target) : undefined;
  const properties: PropertyStatus[] = [];

  for (const property of BINDING_PROPERTIES) {
    const config = binding[property];
    const status =
      property === 'text'
        ? describeText(config as TextDimensionConfig | undefined, frames)
        : describeColor(config as ColorDimensionConfig | undefined, frames);
    if (status) {
      properties.push({ property, ...status });
    }
  }

  const problems: string[] = [];
  if (!binding.target) {
    problems.push(t('canvas.svg-element.problem-no-shape', 'No shape picked'));
  } else if (!match) {
    problems.push(
      t('canvas.svg-element.problem-missing-shape', 'Shape "{{target}}" is not in the diagram', {
        target: binding.target,
      })
    );
  }
  for (const { source } of properties) {
    if (source && !source.found) {
      problems.push(
        t('canvas.svg-element.problem-missing-field', 'Field "{{field}}" is not in the query results', {
          field: source.field,
        })
      );
    }
  }
  if (!properties.length) {
    problems.push(t('canvas.svg-element.problem-nothing-bound', 'Nothing is bound yet'));
  }

  return { target: binding.target, targetFound: Boolean(match), targetLabel: match?.label, properties, problems };
}

/** Bindings whose shape is not among the given targets, e.g. after the diagram was replaced. */
export function findUnmatchedBindings(bindings: SvgBindingConfig[], targets: SvgTarget[]): SvgBindingConfig[] {
  const ids = new Set(targets.map((target) => target.id));
  return bindings.filter((binding) => binding.target && !ids.has(binding.target));
}

/**
 * The options pane receives raw query frames; the canvas scene holds frames with field config
 * (units, decimals, thresholds) applied, which is what bindings actually render.
 */
export function getProcessedFrames(element: ElementState | undefined): DataFrame[] | undefined {
  return element?.parent?.scene?.data?.series;
}

export function findFieldSource(frames: DataFrame[] | undefined, name: string): FieldSource {
  for (const frame of frames ?? []) {
    const field = findField(frame, name);
    if (field) {
      return toSource(name, frame, field);
    }
  }
  return { field: name, found: false };
}

/** Text dimensions in field mode without a field name read the first string field. */
function findFirstStringSource(frames: DataFrame[] | undefined): FieldSource {
  for (const frame of frames ?? []) {
    const field = frame.fields.find((f) => f.type === FieldType.string);
    if (field) {
      return toSource(getFieldDisplayName(field, frame, frames), frame, field);
    }
  }
  return { field: 'first text field', found: false };
}

function toSource(name: string, frame: DataFrame, field: Field): FieldSource {
  const raw = getLastNotNullFieldValue<unknown>(field);
  const display = field.display?.(raw);
  return {
    field: name,
    found: true,
    refId: frame.refId,
    value: display ? formattedValueToString(display) : raw == null ? undefined : String(raw),
    color: display?.color,
  };
}

function describeColor(config: ColorDimensionConfig | undefined, frames: DataFrame[] | undefined) {
  if (config?.field) {
    return { source: findFieldSource(frames, config.field) };
  }
  if (config?.fixed) {
    return { fixed: config.fixed };
  }
  return undefined;
}

function describeText(config: TextDimensionConfig | undefined, frames: DataFrame[] | undefined) {
  if (!config) {
    return undefined;
  }
  if ((config.mode ?? TextDimensionMode.Fixed) === TextDimensionMode.Fixed) {
    return config.fixed ? { fixed: config.fixed } : undefined;
  }
  return { source: config.field ? findFieldSource(frames, config.field) : findFirstStringSource(frames) };
}

export function getPropertyLabel(property: BindingProperty): string {
  switch (property) {
    case 'fill':
      return t('canvas.svg-element.binding-fill', 'Fill');
    case 'stroke':
      return t('canvas.svg-element.binding-stroke', 'Stroke');
    case 'text':
      return t('canvas.svg-element.binding-text', 'Label text');
    case 'textColor':
      return t('canvas.svg-element.binding-text-color', 'Label color');
  }
}

export function describeSource(source: FieldSource): string {
  const query = source.refId ? ` (${source.refId})` : '';
  const value = source.found ? (source.value !== undefined ? ` = ${source.value}` : '') : ' not found';
  return `${source.field}${query}${value}`;
}

import { createTheme, type DataFrame, FieldType, getDisplayProcessor, toDataFrame } from '@grafana/data';
import { TextDimensionMode } from '@grafana/schema';

import { describeSource, findUnmatchedBindings, getBindingStatus } from './bindingStatus';
import { type SvgTarget } from './sanitize';

const theme = createTheme();

function frame(refId: string, fields: Parameters<typeof toDataFrame>[0]['fields']): DataFrame {
  const df = toDataFrame({ refId, fields });
  for (const field of df.fields) {
    field.display = getDisplayProcessor({ field, theme });
  }
  return df;
}

const frames = [
  frame('A', [
    {
      name: 'latency',
      type: FieldType.number,
      values: [120, 480],
      config: {
        unit: 'ms',
        thresholds: {
          mode: 'absolute',
          steps: [
            { value: -Infinity, color: 'green' },
            { value: 400, color: 'red' },
          ],
        },
      },
    },
  ]),
  frame('B', [{ name: 'status', type: FieldType.string, values: ['ok', 'degraded'] }]),
];

const targets: SvgTarget[] = [{ id: 'checkout', label: 'Checkout service', kind: 'cell', meta: {} }];

describe('getBindingStatus', () => {
  it('reports the field, query, formatted latest value and threshold color', () => {
    const status = getBindingStatus({ target: 'checkout', fill: { field: 'latency', fixed: '' } }, frames, targets);

    expect(status).toMatchObject({ targetFound: true, targetLabel: 'Checkout service', problems: [] });
    expect(status.properties).toEqual([
      {
        property: 'fill',
        source: {
          field: 'latency',
          found: true,
          refId: 'A',
          value: '480 ms',
          color: theme.visualization.getColorByName('red'),
        },
      },
    ]);
  });

  it('describes fixed values without a source', () => {
    const status = getBindingStatus(
      { target: 'checkout', stroke: { fixed: 'blue' }, text: { mode: TextDimensionMode.Fixed, fixed: 'Paused' } },
      frames,
      targets
    );

    expect(status.properties).toEqual([
      { property: 'stroke', fixed: 'blue' },
      { property: 'text', fixed: 'Paused' },
    ]);
  });

  it('reads the first string field for text in field mode without a field name', () => {
    const status = getBindingStatus(
      { target: 'checkout', text: { mode: TextDimensionMode.Field, fixed: '' } },
      frames,
      targets
    );

    expect(status.properties[0].source).toMatchObject({ field: 'status', refId: 'B', value: 'degraded' });
  });

  it('flags shapes that are missing from the diagram', () => {
    const status = getBindingStatus({ target: 'gone', fill: { fixed: 'red' } }, frames, targets);

    expect(status.targetFound).toBe(false);
    expect(status.problems).toEqual(['Shape "gone" is not in the diagram']);
  });

  it('flags fields that are missing from the query results', () => {
    const status = getBindingStatus({ target: 'checkout', fill: { field: 'cpu', fixed: '' } }, frames, targets);

    expect(status.properties[0].source).toEqual({ field: 'cpu', found: false });
    expect(status.problems).toEqual(['Field "cpu" is not in the query results']);
  });

  it('flags bindings without a shape or any property', () => {
    expect(getBindingStatus({}, frames, targets).problems).toEqual(['No shape picked', 'Nothing is bound yet']);
  });
});

describe('findUnmatchedBindings', () => {
  it('returns bindings whose shape is not in the diagram, ignoring bindings without a shape', () => {
    const missing = { target: 'gone', fill: { fixed: 'red' } };

    expect(findUnmatchedBindings([{ target: 'checkout' }, missing, {}], targets)).toEqual([missing]);
  });
});

describe('describeSource', () => {
  it('includes the query and value when known', () => {
    expect(describeSource({ field: 'latency', found: true, refId: 'A', value: '480 ms' })).toBe('latency (A) = 480 ms');
    expect(describeSource({ field: 'cpu', found: false })).toBe('cpu not found');
  });
});

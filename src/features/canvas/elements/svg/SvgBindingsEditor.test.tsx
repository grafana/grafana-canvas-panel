import { act, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as React from 'react';

import {
  createTheme,
  FieldType,
  getDisplayProcessor,
  type StandardEditorContext,
  type StandardEditorsRegistryItem,
  toDataFrame,
} from '@grafana/data';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  config: { theme2: createTheme(), panels: {}, featureToggles: {} },
}));

import { type ElementState } from '../../runtime/element';

import { svgInspectorState, svgShapePicked, updateSvgInspector } from './inspector';
import { type SvgBindingConfig, type SvgEditorSettings } from './svg';
import { SvgBindingsEditor } from './SvgBindingsEditor';

const drawioSample = readFileSync(join(__dirname, 'testdata', 'drawio-sample.svg'), 'utf8');

const theme = createTheme();
const series = toDataFrame({
  refId: 'A',
  fields: [{ name: 'latency', type: FieldType.number, values: [480], config: { unit: 'ms' } }],
});
series.fields[0].display = getDisplayProcessor({ field: series.fields[0], theme });

const element = {
  data: { content: drawioSample },
  parent: { scene: { data: { series: [series] } } },
} as unknown as ElementState;

function renderEditor(value: SvgBindingConfig[], onChange = jest.fn()) {
  const item = { settings: { element } } as unknown as StandardEditorsRegistryItem<
    SvgBindingConfig[],
    SvgEditorSettings
  >;
  const context = { data: [series] } as StandardEditorContext<unknown>;
  const utils = render(<SvgBindingsEditor value={value} onChange={onChange} context={context} item={item} />);
  return { ...utils, onChange };
}

describe('SvgBindingsEditor', () => {
  beforeAll(() => {
    // Combobox sizes its menu with canvas text measurement, which jsdom does not implement.
    jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ measureText: () => ({ width: 10 }) } as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    act(() => svgInspectorState.next({ showAllBadges: false }));
  });

  it('shows which field and query drive each binding, with the current value', () => {
    renderEditor([{ target: 'checkout', fill: { field: 'latency', fixed: '' } }]);

    const status = screen.getByTestId('svg-binding-status');
    expect(status).toHaveTextContent('Fill');
    expect(status).toHaveTextContent('latency (A) = 480 ms');
    expect(screen.getByText('1 bindings, 0 need attention')).toBeInTheDocument();
  });

  it('warns about missing fields and shapes', () => {
    renderEditor([
      { target: 'checkout', fill: { field: 'cpu', fixed: '' } },
      { target: 'deleted-shape', stroke: { fixed: 'red' } },
    ]);

    expect(screen.getByText('Field "cpu" is not in the query results')).toBeInTheDocument();
    expect(screen.getByText('Shape "deleted-shape" is not in the diagram')).toBeInTheDocument();
    expect(screen.getByText('2 bindings, 2 need attention')).toBeInTheDocument();
  });

  it('highlights the bound shape while hovering a binding', () => {
    renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);
    const card = screen.getByTestId('svg-binding-status').parentElement!;

    fireEvent.mouseEnter(card);
    expect(svgInspectorState.getValue().highlight).toBe('checkout');

    fireEvent.mouseLeave(card);
    expect(svgInspectorState.getValue().highlight).toBeUndefined();
  });

  it('keeps the binding being edited active after the pointer leaves it', () => {
    renderEditor([
      { target: 'checkout', fill: { fixed: 'red' } },
      { target: 'db', fill: { fixed: 'blue' } },
    ]);
    const [checkout, db] = screen.getAllByTestId('svg-binding-status').map((status) => status.parentElement!);

    fireEvent.mouseDown(checkout);
    fireEvent.mouseLeave(checkout);
    expect(svgInspectorState.getValue().focused).toBe('checkout');

    fireEvent.focus(db.querySelector('input')!);
    expect(svgInspectorState.getValue().focused).toBe('db');
  });

  it('stops showing a binding as active once it is removed', () => {
    renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    act(() => updateSvgInspector({ focused: 'checkout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove binding' }));

    expect(svgInspectorState.getValue().focused).toBeUndefined();
  });

  it('adds a binding for a shape picked in the diagram', () => {
    const { onChange } = renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    fireEvent.click(screen.getByRole('button', { name: 'Pick from diagram' }));
    expect(svgInspectorState.getValue().pick).toBe('new');

    act(() => svgShapePicked.next({ request: 'new', target: 'db' }));
    expect(onChange).toHaveBeenCalledWith([{ target: 'checkout', fill: { fixed: 'red' } }, { target: 'db' }]);
    expect(svgInspectorState.getValue().focused).toBe('db');
  });

  it('retargets an existing binding with a picked shape', () => {
    const { onChange } = renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    fireEvent.click(screen.getByRole('button', { name: 'Pick the shape in the diagram' }));
    expect(svgInspectorState.getValue().pick).toBe(0);

    act(() => svgShapePicked.next({ request: 0, target: 'db' }));
    expect(onChange).toHaveBeenCalledWith([{ target: 'db', fill: { fixed: 'red' } }]);
  });

  it('cancels picking with Escape', () => {
    renderEditor([]);

    act(() => updateSvgInspector({ pick: 'new' }));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(svgInspectorState.getValue().pick).toBeUndefined();
  });

  it('stops highlighting and picking when the editor closes', () => {
    const { unmount } = renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    act(() => updateSvgInspector({ highlight: 'checkout', focused: 'checkout', pick: 0 }));
    unmount();

    expect(svgInspectorState.getValue()).toMatchObject({ highlight: undefined, focused: undefined, pick: undefined });
  });
});

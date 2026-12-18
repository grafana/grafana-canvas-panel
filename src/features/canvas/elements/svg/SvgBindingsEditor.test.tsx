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

  beforeEach(() => {
    act(() => updateSvgInspector({ canPick: true }));
  });

  afterEach(() => {
    act(() => svgInspectorState.next({ editorOpen: false, canPick: false, showAllBadges: false, hiddenBadges: [] }));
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

  it('keeps the add buttons above the bindings and adds new bindings at the top', () => {
    const { onChange } = renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    const addButton = screen.getByRole('button', { name: 'Add shape binding' });
    const firstBinding = screen.getByTestId('svg-binding-status');
    expect(addButton.compareDocumentPosition(firstBinding) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(addButton);
    expect(onChange).toHaveBeenCalledWith([{}, { target: 'checkout', fill: { fixed: 'red' } }]);
  });

  it('keeps a shape picked in the diagram at the top while it is edited', () => {
    renderEditor([
      { target: 'checkout', fill: { fixed: 'red' } },
      { target: 'db', stroke: { fixed: 'blue' } },
    ]);
    const statuses = () => screen.getAllByTestId('svg-binding-status');

    fireEvent.click(screen.getByRole('button', { name: 'Pick from diagram' }));
    act(() => svgShapePicked.next({ request: 'new', target: 'db' }));
    expect(statuses()[0]).toHaveTextContent('Stroke');

    // Working in another card does not move anything under the pointer.
    fireEvent.mouseDown(statuses()[1].parentElement!);
    expect(statuses()[0]).toHaveTextContent('Stroke');

    fireEvent.pointerDown(document.body);
    expect(statuses()[0]).toHaveTextContent('Fill');
  });

  it('lists the bindings of the shape under the pointer first while picking', () => {
    renderEditor([
      { target: 'checkout', fill: { fixed: 'red' } },
      { target: 'db', stroke: { fixed: 'blue' } },
    ]);
    const firstStatus = () => screen.getAllByTestId('svg-binding-status')[0].textContent;

    expect(firstStatus()).toContain('Fill');

    act(() => updateSvgInspector({ pick: 'new', hovered: 'db' }));
    expect(firstStatus()).toContain('Stroke');

    act(() => updateSvgInspector({ hovered: undefined }));
    expect(firstStatus()).toContain('Fill');
  });

  it('adds a binding for a shape picked in the diagram', () => {
    const { onChange } = renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    fireEvent.click(screen.getByRole('button', { name: 'Pick from diagram' }));
    expect(svgInspectorState.getValue().pick).toBe('new');

    act(() => svgShapePicked.next({ request: 'new', target: 'db' }));
    expect(onChange).toHaveBeenCalledWith([{ target: 'db' }, { target: 'checkout', fill: { fixed: 'red' } }]);
    expect(svgInspectorState.getValue().focused).toBe('db');
  });

  it('focuses the existing binding instead of adding a duplicate when the picked shape is already bound', () => {
    const { onChange } = renderEditor([
      { target: 'checkout', fill: { fixed: 'red' } },
      { target: 'db', fill: { fixed: 'blue' } },
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Pick from diagram' }));
    act(() => svgShapePicked.next({ request: 'new', target: 'db' }));

    expect(onChange).not.toHaveBeenCalled();
    expect(svgInspectorState.getValue().focused).toBe('db');
  });

  it('ignores picks it did not start, so a second editor cannot add the binding twice', () => {
    const { onChange } = renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    act(() => updateSvgInspector({ pick: 'new' }));
    act(() => svgShapePicked.next({ request: 'new', target: 'db' }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('retargets an existing binding with a picked shape', () => {
    const { onChange } = renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    fireEvent.click(screen.getByRole('button', { name: 'Pick the shape in the diagram' }));
    expect(svgInspectorState.getValue().pick).toBe(0);

    act(() => svgShapePicked.next({ request: 0, target: 'db' }));
    expect(onChange).toHaveBeenCalledWith([{ target: 'db', fill: { fixed: 'red' } }]);
  });

  it('disables picking, with the reason, when the canvas is not editable', () => {
    act(() => updateSvgInspector({ canPick: false }));
    renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    const pickButton = screen.getByRole('button', { name: 'Pick from diagram' });
    expect(pickButton).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(pickButton);
    expect(svgInspectorState.getValue().pick).toBeUndefined();

    const retarget = screen.getByRole('button', {
      name: 'Turn on inline editing in the Canvas options to pick shapes',
    });
    expect(retarget).toBeDisabled();
  });

  it.each([
    ['adding a binding', 'Add shape binding'],
    ['removing a binding', 'Remove binding'],
  ])('cancels a pick when %s shifts the list', (_, buttonName) => {
    renderEditor([
      { target: 'checkout', fill: { fixed: 'red' } },
      { target: 'db', fill: { fixed: 'blue' } },
    ]);

    act(() => updateSvgInspector({ pick: 1 }));
    fireEvent.click(screen.getAllByRole('button', { name: buttonName })[0]);

    expect(svgInspectorState.getValue().pick).toBeUndefined();
  });

  it('clears the active binding, highlight and pick when clicking outside the editor', () => {
    renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    act(() => updateSvgInspector({ focused: 'checkout', highlight: 'checkout', pick: 0 }));
    fireEvent.pointerDown(document.body);

    expect(svgInspectorState.getValue()).toMatchObject({ focused: undefined, highlight: undefined, pick: undefined });
  });

  it('keeps the active binding when clicking in the editor or in a menu it opened', () => {
    const portal = document.createElement('div');
    portal.id = 'grafana-portal-container';
    const menuItem = document.createElement('button');
    portal.appendChild(menuItem);
    document.body.appendChild(portal);
    renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);

    act(() => updateSvgInspector({ focused: 'checkout' }));
    fireEvent.pointerDown(screen.getByTestId('svg-binding-status'));
    fireEvent.pointerDown(menuItem);

    expect(svgInspectorState.getValue().focused).toBe('checkout');
    portal.remove();
  });

  it('hides and shows the badge of the binding being edited from its card', () => {
    renderEditor([
      { target: 'checkout', fill: { fixed: 'red' } },
      { target: 'db', fill: { fixed: 'blue' } },
    ]);
    const hideButton = () => screen.getByRole('button', { name: 'Hide the badge for this binding on the canvas' });

    expect(screen.queryByRole('button', { name: 'Hide the badge for this binding on the canvas' })).toBeNull();

    act(() => updateSvgInspector({ focused: 'db' }));
    fireEvent.click(hideButton());
    expect(svgInspectorState.getValue().hiddenBadges).toEqual(['db']);

    fireEvent.click(screen.getByRole('button', { name: 'Show the badge for this binding on the canvas' }));
    expect(svgInspectorState.getValue().hiddenBadges).toEqual([]);
  });

  it('tells the canvas it is open, and stops highlighting and picking when it closes', () => {
    const { unmount } = renderEditor([{ target: 'checkout', fill: { fixed: 'red' } }]);
    expect(svgInspectorState.getValue().editorOpen).toBe(true);

    act(() => updateSvgInspector({ highlight: 'checkout', focused: 'checkout', pick: 0 }));
    unmount();

    expect(svgInspectorState.getValue()).toMatchObject({
      editorOpen: false,
      highlight: undefined,
      focused: undefined,
      pick: undefined,
    });
  });
});

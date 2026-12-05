import { act, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as React from 'react';

import { createTheme, FieldType, getDisplayProcessor, toDataFrame } from '@grafana/data';
import { type PanelContext, PanelContextRoot } from '@grafana/ui';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  config: { theme2: createTheme(), panels: {}, featureToggles: {} },
}));

const mockIsSvgElementEnabled = jest.fn(() => true);
jest.mock('../../../../featureFlags', () => ({
  ...jest.requireActual('../../../../featureFlags'),
  isSvgElementEnabled: () => mockIsSvgElementEnabled(),
}));

import { svgInspectorState, svgShapePicked, updateSvgInspector } from './inspector';
import { SvgFit } from './sanitize';
import { type SvgConfig, type SvgData, svgItem } from './svg';

const drawioSample = readFileSync(join(__dirname, 'testdata', 'drawio-sample.svg'), 'utf8');
const SvgDisplay = svgItem.display;

const data: SvgData = {
  content: drawioSample,
  fit: SvgFit.Contain,
  bindings: [{ target: 'checkout', text: '120 ms', fill: 'red' }],
};

const checkoutLabel = (container: HTMLElement) =>
  container.querySelector('[data-cell-id="checkout"] foreignObject')?.textContent;

describe('SvgDisplay', () => {
  beforeEach(() => {
    mockIsSvgElementEnabled.mockReturnValue(true);
  });

  it('does not render saved SVG content when the feature flag is off', () => {
    mockIsSvgElementEnabled.mockReturnValue(false);

    const { container, getByText } = render(<SvgDisplay config={{}} data={data} />);

    expect(getByText(/SVG elements are disabled/)).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('shows a placeholder until SVG content is provided', () => {
    const { container, getByText } = render(
      <SvgDisplay config={{}} data={{ content: '', fit: SvgFit.Contain, bindings: [] }} />
    );
    expect(getByText(/Drop an SVG or draw.io export here/)).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('applies bindings to the rendered diagram', () => {
    const { container } = render(<SvgDisplay config={{}} data={data} />);
    expect(checkoutLabel(container)).toBe('120 ms');
  });

  it('keeps bindings applied when the element re-renders with the same data', () => {
    const { container, rerender } = render(<SvgDisplay config={{}} data={data} isSelected={false} />);
    rerender(<SvgDisplay config={{}} data={data} isSelected={true} />);
    expect(checkoutLabel(container)).toBe('120 ms');
  });

  it('reverts shapes whose binding was removed', () => {
    const { container, rerender } = render(<SvgDisplay config={{}} data={data} />);
    rerender(<SvgDisplay config={{}} data={{ ...data, bindings: [] }} />);
    expect(container.querySelector('[data-cell-id="checkout"] foreignObject b')?.textContent).toBe('service');
  });

  it('follows the Grafana theme for draw.io adaptive colors', () => {
    const { container } = render(<SvgDisplay config={{}} data={data} />);
    expect((container.querySelector('[data-svg-scope]') as HTMLElement).style.colorScheme).toBe('dark');
  });
});

describe('SvgDisplay inspector', () => {
  const theme = createTheme();
  const series = toDataFrame({
    refId: 'A',
    fields: [{ name: 'latency', type: FieldType.number, values: [480], config: { unit: 'ms' } }],
  });
  series.fields[0].display = getDisplayProcessor({ field: series.fields[0], theme });

  const config: SvgConfig = {
    bindings: [
      { target: 'checkout', fill: { field: 'latency', fixed: '' } },
      { target: 'db', stroke: { fixed: 'red' } },
    ],
  };

  function renderEditing(isSelected = true) {
    const context = {
      eventsScope: 'canvas-test',
      eventBus: {},
      instanceState: { scene: { isEditingEnabled: true, data: { series: [series] } } },
    } as unknown as PanelContext;
    return render(
      <PanelContextRoot.Provider value={context}>
        <SvgDisplay config={config} data={data} isSelected={isSelected} />
      </PanelContextRoot.Provider>
    );
  }

  const highlighted = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-svg-highlight]')).map((el) => el.getAttribute('data-cell-id'));

  beforeEach(() => {
    mockIsSvgElementEnabled.mockReturnValue(true);
  });

  afterEach(() => {
    act(() => svgInspectorState.next({ showAllBadges: false }));
  });

  it('highlights the shape of the binding being hovered or edited', () => {
    const { container } = renderEditing();

    act(() => updateSvgInspector({ highlight: 'checkout' }));
    expect(highlighted(container)).toEqual(['checkout']);

    act(() => updateSvgInspector({ highlight: undefined, focused: 'db' }));
    expect(highlighted(container)).toEqual(['db']);

    act(() => updateSvgInspector({ focused: undefined }));
    expect(highlighted(container)).toEqual([]);
  });

  it('only inspects the selected element', () => {
    const { container, queryByTestId } = renderEditing(false);

    act(() => updateSvgInspector({ highlight: 'checkout' }));
    expect(highlighted(container)).toEqual([]);
    expect(queryByTestId('svg-binding-badges')).toBeNull();
  });

  it('shows no badges until a binding is being worked on', () => {
    const { queryByTestId } = renderEditing();

    expect(queryByTestId('svg-binding-badges')).toBeNull();
  });

  it('labels only the active binding with its field, query and current value', () => {
    const { getByTestId } = renderEditing();

    act(() => updateSvgInspector({ focused: 'checkout' }));

    const badges = getByTestId('svg-binding-badges');
    expect(badges).toHaveTextContent('Fill: latency (A) = 480 ms');
    expect(badges).not.toHaveTextContent('Stroke');
  });

  it('labels every binding when all badges are switched on', () => {
    const { getByTestId } = renderEditing();

    act(() => updateSvgInspector({ showAllBadges: true }));

    const badges = getByTestId('svg-binding-badges');
    expect(badges).toHaveTextContent('Fill: latency (A) = 480 ms');
    expect(badges).toHaveTextContent('Stroke: red');
  });

  it('reports the clicked shape while a pick is requested, then stops picking', () => {
    const picked = jest.fn();
    const subscription = svgShapePicked.subscribe(picked);
    const { container } = renderEditing();

    act(() => updateSvgInspector({ pick: 'new' }));
    fireEvent.click(container.querySelector('[data-cell-id="api"] rect')!);

    expect(picked).toHaveBeenCalledWith({ request: 'new', target: 'api' });
    expect(svgInspectorState.getValue().pick).toBeUndefined();
    subscription.unsubscribe();
  });

  it('keeps clicks from reaching the canvas selection while picking', () => {
    const onMouseDown = jest.fn();
    const { container } = renderEditing();
    container.addEventListener('mousedown', onMouseDown);

    act(() => updateSvgInspector({ pick: 0 }));
    fireEvent.mouseDown(container.querySelector('[data-cell-id="api"] rect')!);

    expect(onMouseDown).not.toHaveBeenCalled();
  });
});

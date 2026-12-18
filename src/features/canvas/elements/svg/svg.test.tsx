import { act, fireEvent, render, renderHook } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as React from 'react';

import {
  createTheme,
  FieldColorModeId,
  FieldType,
  getDisplayProcessor,
  ThemeContext,
  ThresholdsMode,
  toDataFrame,
} from '@grafana/data';
import { type ColorDimensionConfig, type TextDimensionConfig, TextDimensionMode } from '@grafana/schema';
import { type PanelContext, PanelContextRoot } from '@grafana/ui';
import { Subject } from 'rxjs';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  config: { theme2: createTheme(), panels: {}, featureToggles: {} },
}));

const mockIsSvgElementEnabled = jest.fn(() => true);
jest.mock('../../../../featureFlags', () => ({
  ...jest.requireActual('../../../../featureFlags'),
  isSvgElementEnabled: () => mockIsSvgElementEnabled(),
}));

import { getColorDimension } from '../../../dimensions/color';
import { type DimensionContext } from '../../../dimensions/context';
import { getTextDimension } from '../../../dimensions/text';

import { svgInspectorState, svgShapePicked, updateSvgInspector } from './inspector';
import { prepareSvgMarkup, SvgFit } from './sanitize';
import { type SvgConfig, type SvgData, svgItem } from './svg';
import { BindingBadges, measureScreenScale, useScreenScale } from './SvgInspectorOverlay';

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
    expect(getByText(/Upload an SVG or draw.io export in the element options/)).toBeInTheDocument();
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

  it('follows the Grafana theme for draw.io adaptive colors, including after a theme change', () => {
    const withTheme = (mode: 'dark' | 'light') => (
      <ThemeContext.Provider value={createTheme({ colors: { mode } })}>
        <SvgDisplay config={{}} data={data} />
      </ThemeContext.Provider>
    );
    const scheme = () => (container.querySelector('[data-svg-scope]') as HTMLElement).style.colorScheme;

    const { container, rerender } = render(withTheme('dark'));
    expect(scheme()).toBe('dark');

    rerender(withTheme('light'));
    expect(scheme()).toBe('light');
  });

  it('renders field-driven text and colors resolved by prepareData', () => {
    const theme = createTheme();
    const frame = toDataFrame({
      fields: [
        {
          name: 'latency',
          type: FieldType.number,
          values: [480],
          config: {
            unit: 'ms',
            color: { mode: FieldColorModeId.Thresholds },
            thresholds: { mode: ThresholdsMode.Absolute, steps: [{ value: -Infinity, color: 'orange' }] },
          },
        },
      ],
    });
    frame.fields[0].display = getDisplayProcessor({ field: frame.fields[0], theme });
    const ctx = {
      getColor: (color: ColorDimensionConfig) => getColorDimension(frame, color, theme),
      getText: (text: TextDimensionConfig) => getTextDimension(frame, text),
    } as unknown as DimensionContext;
    const config: SvgConfig = {
      content: { mode: TextDimensionMode.Fixed, fixed: drawioSample },
      bindings: [
        {
          target: 'checkout',
          text: { mode: TextDimensionMode.Field, field: 'latency', fixed: '' },
          fill: { field: 'latency', fixed: '' },
          stroke: { fixed: 'blue' },
        },
      ],
    };

    const prepared = svgItem.prepareData!(ctx, { type: 'svg', name: 'diagram', config });
    const { container } = render(<SvgDisplay config={config} data={prepared} />);

    expect(checkoutLabel(container)).toBe('480 ms');
    const shape = container.querySelector('[data-cell-id="checkout"] rect') as SVGElement;
    expect(shape.style.getPropertyValue('fill')).toBe(theme.visualization.getColorByName('orange'));
    expect(shape.style.getPropertyValue('stroke')).toBe(theme.visualization.getColorByName('blue'));
  });
});

describe('measureScreenScale', () => {
  function zoomedDiagram({ zoom, viewBox, svgSize }: { zoom: number; viewBox: string; svgSize: [number, number] }) {
    const container = document.createElement('div');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', viewBox);
    container.appendChild(svg);
    Object.defineProperty(container, 'offsetWidth', { value: 200 });
    container.getBoundingClientRect = () => ({ width: 200 * zoom, height: 100 * zoom }) as DOMRect;
    svg.getBoundingClientRect = () => ({ width: svgSize[0], height: svgSize[1] }) as DOMRect;
    return container;
  }

  it('reports element pixels per screen pixel under canvas zoom', () => {
    const container = zoomedDiagram({ zoom: 4, viewBox: '0 0 200 100', svgSize: [800, 400] });

    expect(measureScreenScale(container).element).toBe(0.25);
  });

  it('accounts for the diagram being fitted into the element', () => {
    // A 1000-unit-wide diagram contained in 800 screen pixels: 1.25 units per pixel.
    const container = zoomedDiagram({ zoom: 4, viewBox: '0 0 1000 100', svgSize: [800, 400] });

    expect(measureScreenScale(container).diagram).toBe(1.25);
  });

  it('assumes no scaling before the element is laid out', () => {
    expect(measureScreenScale(null)).toEqual({ element: 1, diagram: 1 });
  });
});

describe('useScreenScale', () => {
  let frames: FrameRequestCallback[] = [];
  const runFrames = () => act(() => frames.splice(0).forEach((frame) => frame(0)));

  beforeEach(() => {
    frames = [];
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame));
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function diagramAtZoom() {
    const container = document.createElement('div');
    let zoom = 1;
    Object.defineProperty(container, 'offsetWidth', { value: 200 });
    container.getBoundingClientRect = () => ({ width: 200 * zoom, height: 100 * zoom }) as DOMRect;
    return { ref: { current: container }, setZoom: (next: number) => (zoom = next) };
  }

  it('does not measure while no overlay is shown', () => {
    const { ref } = diagramAtZoom();
    renderHook(() => useScreenScale(ref, false, { zoomed: new Subject(), markup: '' }));

    expect(frames).toHaveLength(0);
  });

  it('measures once, then only again when the canvas zooms, once per frame', () => {
    const { ref, setZoom } = diagramAtZoom();
    const zoomed = new Subject<void>();
    const { result } = renderHook(() => useScreenScale(ref, true, { zoomed, markup: '' }));

    runFrames();
    expect(result.current.element).toBe(1);
    expect(frames).toHaveLength(0);

    setZoom(2);
    zoomed.next();
    zoomed.next();
    expect(frames).toHaveLength(1);

    runFrames();
    expect(result.current.element).toBe(0.5);
    expect(frames).toHaveLength(0);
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

  /** Cells whose own shapes or label carry the marker. */
  const markedCells = (container: HTMLElement, attr: string) =>
    Array.from(
      new Set(
        Array.from(container.querySelectorAll(`[${attr}]`)).map((el) =>
          el.closest('[data-cell-id]')?.getAttribute('data-cell-id')
        )
      )
    );
  const highlighted = (container: HTMLElement) => markedCells(container, 'data-svg-highlight');

  beforeEach(() => {
    mockIsSvgElementEnabled.mockReturnValue(true);
    act(() => updateSvgInspector({ editorOpen: true }));
  });

  afterEach(() => {
    act(() => svgInspectorState.next({ editorOpen: false, canPick: false, showAllBadges: false, hiddenBadges: [] }));
  });

  const display = (isEditingEnabled: boolean) => (
    <PanelContextRoot.Provider
      value={
        {
          eventsScope: 'canvas-test',
          eventBus: {},
          instanceState: { scene: { isEditingEnabled, data: { series: [series] } } },
        } as unknown as PanelContext
      }
    >
      <SvgDisplay config={config} data={data} isSelected={true} />
    </PanelContextRoot.Provider>
  );

  it('offers picking only while selected on an editable canvas, and cancels a pick when that ends', () => {
    const { rerender } = render(display(true));
    expect(svgInspectorState.getValue().canPick).toBe(true);

    act(() => updateSvgInspector({ pick: 'new' }));
    rerender(display(false));

    expect(svgInspectorState.getValue()).toMatchObject({ canPick: false, pick: undefined });
  });

  it('shows bindings on the canvas with inline editing off, without offering picking', () => {
    const { container, getByTestId } = render(display(false));

    act(() => updateSvgInspector({ focused: 'checkout' }));

    expect(highlighted(container)).toEqual(['checkout']);
    expect(getByTestId('svg-binding-badges')).toHaveTextContent('Fill: latency (A) = 480 ms');
    expect(svgInspectorState.getValue().canPick).toBe(false);
  });

  it('leaves out badges hidden from their binding card, but still highlights the shape', () => {
    const { container, queryByTestId } = render(display(true));

    act(() => updateSvgInspector({ focused: 'checkout', hiddenBadges: ['checkout'] }));

    expect(highlighted(container)).toEqual(['checkout']);
    expect(queryByTestId('svg-binding-badges')).toBeNull();

    act(() => updateSvgInspector({ showAllBadges: true }));
    const badges = queryByTestId('svg-binding-badges');
    expect(badges).toHaveTextContent('Stroke');
    expect(badges).not.toHaveTextContent('Fill');
  });

  it('shows nothing on the canvas once the bindings editor closes', () => {
    const { container, queryByTestId } = render(display(true));

    act(() => updateSvgInspector({ focused: 'checkout', editorOpen: false }));

    expect(highlighted(container)).toEqual([]);
    expect(queryByTestId('svg-binding-badges')).toBeNull();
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

  it('highlights a container without lighting up the cells inside it', () => {
    const { container } = renderEditing();

    act(() => updateSvgInspector({ highlight: 'cluster' }));

    expect(highlighted(container)).toEqual(['cluster']);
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

  it('counter-scales badges so they keep their size on screen when the canvas is zoomed', () => {
    const diagram = document.createElement('div');
    // Test-only: a rendered diagram for the badges to measure.
    diagram.innerHTML = prepareSvgMarkup(drawioSample, 's1');
    const { getByTestId } = render(
      <BindingBadges
        containerRef={{ current: diagram }}
        scopeId="s1"
        markup=""
        bindings={[{ target: 'checkout', fill: { fixed: 'red' } }]}
        targets={[{ id: 'checkout', label: 'Checkout', kind: 'cell', meta: {} }]}
        scale={0.25}
      />
    );

    const badge = getByTestId('svg-binding-badges').firstElementChild as HTMLElement;
    expect(badge.style.transform).toBe('scale(0.25)');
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

  it('marks bound shapes while picking, and only then', () => {
    const { container } = renderEditing();
    const bound = () => markedCells(container, 'data-svg-bound');

    expect(bound()).toEqual([]);

    act(() => updateSvgInspector({ pick: 'new' }));
    expect(bound()).toEqual(expect.arrayContaining(['checkout', 'db']));

    act(() => updateSvgInspector({ pick: undefined }));
    expect(bound()).toEqual([]);
  });

  it('shares the shape under the pointer while picking so the editor can list its bindings first', () => {
    const { container } = renderEditing();

    act(() => updateSvgInspector({ pick: 'new' }));
    fireEvent.pointerOver(container.querySelector('[data-cell-id="db"] text')!);
    expect(svgInspectorState.getValue().hovered).toBe('db');

    act(() => updateSvgInspector({ pick: undefined }));
    expect(svgInspectorState.getValue().hovered).toBeUndefined();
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

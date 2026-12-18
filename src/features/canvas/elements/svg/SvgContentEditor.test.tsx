import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import { createTheme, type StandardEditorContext, type StandardEditorsRegistryItem } from '@grafana/data';
import { type TextDimensionConfig, TextDimensionMode } from '@grafana/schema';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  config: { theme2: createTheme(), panels: {}, featureToggles: {} },
}));

// Monaco cannot load in jsdom; the markup editor is shown whenever there is no SVG yet.
jest.mock('@grafana/ui', () => ({
  ...jest.requireActual('@grafana/ui'),
  CodeEditor: () => <textarea aria-label="SVG markup" />,
}));

import { type ElementState } from '../../runtime/element';

import { type SvgBindingConfig, type SvgEditorSettings } from './svg';
import { SvgContentEditor } from './SvgContentEditor';
import { SVG_MAX_BYTES, SVG_WARN_BYTES } from './svgSize';

function svgWithEmbeddedImage(bytes: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="20" height="10"><image xlink:href="data:image/png;base64,${'A'.repeat(bytes)}"/></svg>`;
}

function renderEditor(fixed: string) {
  const item = { settings: {} } as StandardEditorsRegistryItem<TextDimensionConfig | undefined, SvgEditorSettings>;
  const context = { data: [] } as StandardEditorContext<unknown>;
  return render(
    <SvgContentEditor
      value={{ mode: TextDimensionMode.Fixed, fixed }}
      onChange={jest.fn()}
      context={context}
      item={item}
    />
  );
}

describe('SvgContentEditor replacing a diagram', () => {
  const cell = (id: string, label: string) =>
    `<g data-cell-id="${id}"><rect width="10" height="10"/><text>${label}</text></g>`;
  const diagram = (...cells: string[]) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">${cells.join('')}</svg>`;
  const original = diagram(cell('checkout', 'Checkout service'), cell('db', 'Orders DB'));

  function renderWithBindings(fixed: string, bindings: SvgBindingConfig[]) {
    const element = {
      options: { config: { bindings }, placement: { top: 0, left: 0, width: 100, height: 100 } },
      onChange: jest.fn(),
      applyLayoutStylesToDiv: jest.fn(),
    } as unknown as ElementState;
    const onChange = jest.fn();
    const item = { settings: { element } } as StandardEditorsRegistryItem<
      TextDimensionConfig | undefined,
      SvgEditorSettings
    >;
    render(
      <SvgContentEditor
        value={{ mode: TextDimensionMode.Fixed, fixed }}
        onChange={onChange}
        context={{ data: [] } as StandardEditorContext<unknown>}
        item={item}
      />
    );
    return { element, onChange };
  }

  async function upload(svg: string) {
    const input = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>('input[type="file"]');
      expect(found).not.toBeNull();
      return found!;
    });
    await userEvent.upload(input, new File([svg], 'diagram.svg', { type: 'image/svg+xml' }));
  }

  const bindings: SvgBindingConfig[] = [
    { target: 'checkout', fill: { fixed: 'red' } },
    { target: 'db', fill: { fixed: 'blue' } },
  ];

  it('keeps bindings and the element size when every shape is still there', async () => {
    const { element, onChange } = renderWithBindings(original, bindings);
    const updated = diagram(cell('checkout', 'Checkout v2'), cell('db', 'Orders DB'), cell('cache', 'Cache'));

    await upload(updated);

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ mode: TextDimensionMode.Fixed, fixed: updated }));
    expect(screen.getByText('Every binding still matches a shape in the new diagram.')).toBeInTheDocument();
    expect(element.onChange).not.toHaveBeenCalled();
  });

  it('names the shapes that disappeared, using their labels from the old diagram', async () => {
    renderWithBindings(original, bindings);

    await upload(diagram(cell('checkout', 'Checkout service')));

    expect(
      await screen.findByText('Not found in the new diagram: Orders DB. Pick new shapes for these bindings below.')
    ).toBeInTheDocument();
  });

  it('sizes the element to the diagram on the first upload', async () => {
    const { element } = renderWithBindings('', []);

    await upload(original);

    await waitFor(() =>
      expect(element.onChange).toHaveBeenCalledWith(
        expect.objectContaining({ placement: expect.objectContaining({ width: 400, height: 200 }) })
      )
    );
    expect(screen.queryByText(/binding/)).toBeNull();
  });
});

describe('SvgContentEditor size checks', () => {
  it('shows the stored size without a warning for small diagrams', () => {
    renderEditor('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect/></svg>');

    expect(screen.getByText('SVG · 0 bindable shapes · 20×10 · 1 KB')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warns when the saved SVG is large and points at embedded images', () => {
    renderEditor(svgWithEmbeddedImage(SVG_WARN_BYTES));

    expect(screen.getByRole('alert')).toHaveTextContent(/slow dashboards down.*fewer or smaller images/);
  });

  it('flags saved content that is over the limit', () => {
    renderEditor(svgWithEmbeddedImage(SVG_MAX_BYTES));

    expect(screen.getByRole('alert')).toHaveTextContent('over the 1.0 MB limit');
  });
});

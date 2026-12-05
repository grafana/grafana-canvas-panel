import { render, screen } from '@testing-library/react';
import * as React from 'react';

import { createTheme, type StandardEditorContext, type StandardEditorsRegistryItem } from '@grafana/data';
import { type TextDimensionConfig, TextDimensionMode } from '@grafana/schema';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  config: { theme2: createTheme(), panels: {}, featureToggles: {} },
}));

import { type SvgEditorSettings } from './svg';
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

describe('SvgContentEditor size checks', () => {
  it('shows the stored size without a warning for small diagrams', () => {
    renderEditor('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect/></svg>');

    expect(screen.getByText('SVG · 0 bindable shapes · 20×10 · 1 KB')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warns when the saved SVG is large and points at embedded images', () => {
    renderEditor(svgWithEmbeddedImage(SVG_WARN_BYTES));

    expect(screen.getByRole('alert')).toHaveTextContent(/slow dashboards down.*"Embed Images"/);
  });

  it('flags saved content that is over the limit', () => {
    renderEditor(svgWithEmbeddedImage(SVG_MAX_BYTES));

    expect(screen.getByRole('alert')).toHaveTextContent('over the 1.0 MB limit');
  });
});

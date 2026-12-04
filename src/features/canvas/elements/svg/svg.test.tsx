import { render } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as React from 'react';

import { createTheme } from '@grafana/data';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  config: { theme2: createTheme(), panels: {}, featureToggles: {} },
}));

const mockIsSvgElementEnabled = jest.fn(() => true);
jest.mock('../../../../featureFlags', () => ({
  ...jest.requireActual('../../../../featureFlags'),
  isSvgElementEnabled: () => mockIsSvgElementEnabled(),
}));

import { SvgFit } from './sanitize';
import { type SvgData, svgItem } from './svg';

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

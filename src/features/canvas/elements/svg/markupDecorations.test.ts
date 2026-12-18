import { type Monaco, type MonacoEditor, type monacoTypes } from '@grafana/ui';

import { type BindingStatus } from './bindingStatus';
import { buildMarkupDecorations } from './markupDecorations';
import { type SvgTarget } from './sanitize';

const classes = { bound: 'bound', problem: 'problem', shape: 'shape' };

class FakeRange {
  constructor(
    readonly startLineNumber: number,
    readonly startColumn: number,
    readonly endLineNumber: number,
    readonly endColumn: number
  ) {}
}

/** Implements the slice of Monaco's model search the decorations use. */
function fakeEditor(markup: string) {
  const lines = markup.split('\n');
  const model = {
    findMatches: (pattern: string) =>
      lines.flatMap((line, index) =>
        Array.from(line.matchAll(new RegExp(pattern, 'g'))).map((match) => ({
          range: new FakeRange(index + 1, match.index! + 1, index + 1, match.index! + 1 + match[0].length),
          matches: Array.from(match),
        }))
      ),
  };
  const editor = { getModel: () => model } as unknown as MonacoEditor;
  const monaco = { Range: FakeRange } as unknown as Monaco;
  return { editor, monaco, lines };
}

const targets: SvgTarget[] = [
  { id: 'checkout', label: 'Checkout service', kind: 'cell', meta: {} },
  { id: 'db', label: 'Orders DB', kind: 'cell', meta: {} },
];

const markup = [
  '<linearGradient id="grad-1"/>',
  '<g data-cell-id="checkout"><rect/></g>',
  '<g data-cell-id="db"><path/></g>',
].join('\n');

function decorate(statuses: BindingStatus[]) {
  const { editor, monaco, lines } = fakeEditor(markup);
  const decorations = buildMarkupDecorations(editor, monaco, targets, statuses, classes);
  const text = (decoration: monacoTypes.editor.IModelDeltaDecoration) =>
    lines[decoration.range.startLineNumber - 1].slice(decoration.range.startColumn - 1, decoration.range.endColumn - 1);
  const hover = (decoration: monacoTypes.editor.IModelDeltaDecoration) =>
    (decoration.options.hoverMessage as monacoTypes.IMarkdownString).value;
  return { decorations, text, hover };
}

const boundStatus: BindingStatus = {
  target: 'checkout',
  targetFound: true,
  properties: [{ property: 'fill', source: { field: 'latency', found: true, refId: 'A', value: '480 ms' } }],
  problems: [],
};

describe('buildMarkupDecorations', () => {
  it('marks the IDs of bindable shapes and skips other IDs', () => {
    const { decorations, text } = decorate([boundStatus]);

    expect(decorations.map(text)).toEqual(['checkout', 'db']);
  });

  it('highlights bound shapes and explains what drives them on hover', () => {
    const { decorations, hover } = decorate([boundStatus]);
    const [checkout, db] = decorations;

    expect(checkout.options.inlineClassName).toBe('bound');
    expect(hover(checkout)).toContain('`Checkout service`');
    expect(hover(checkout)).toContain('Fill: `latency (A) = 480 ms`');
    expect(db.options.inlineClassName).toBe('shape');
    expect(hover(db)).toContain('Not bound to data');
  });

  it('marks bindings that need attention', () => {
    const { decorations, hover } = decorate([
      {
        ...boundStatus,
        properties: [{ property: 'fill', source: { field: 'cpu', found: false } }],
        problems: ['Field "cpu" is not in the query results'],
      },
    ]);

    expect(decorations[0].options.inlineClassName).toBe('problem');
    expect(hover(decorations[0])).toContain('⚠ Field "cpu" is not in the query results');
  });

  it('keeps diagram labels from being read as markdown', () => {
    const { editor, monaco } = fakeEditor(markup);
    const [checkout] = buildMarkupDecorations(
      editor,
      monaco,
      [{ id: 'checkout', label: 'Evil `[link](javascript:alert(1))`', kind: 'cell', meta: {} }],
      [],
      classes
    );

    expect((checkout.options.hoverMessage as monacoTypes.IMarkdownString).value).toContain(
      "`Evil '[link](javascript:alert(1))'`"
    );
  });
});

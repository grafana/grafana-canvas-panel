import { type Monaco, type MonacoEditor, type monacoTypes } from '@grafana/ui';

import { type BindingStatus, describeSource, getPropertyLabel } from './bindingStatus';
import { type SvgTarget } from './sanitize';

export interface DecorationClasses {
  bound: string;
  problem: string;
  shape: string;
}

const ID_ATTRIBUTE = '\\b(?:data-cell-id|id)="([^"]+)"';

/**
 * Marks the shape IDs in the SVG markup: bound shapes are highlighted, with a hover that shows
 * what drives them, and other bindable shapes are underlined so their IDs are easy to find.
 */
export function buildMarkupDecorations(
  editor: MonacoEditor,
  monaco: Monaco,
  targets: SvgTarget[],
  statuses: BindingStatus[],
  classes: DecorationClasses
): monacoTypes.editor.IModelDeltaDecoration[] {
  const model = editor.getModel();
  if (!model) {
    return [];
  }

  const targetsById = new Map(targets.map((target) => [target.id, target]));
  const statusesByTarget = new Map<string, BindingStatus[]>();
  for (const status of statuses) {
    if (status.target) {
      statusesByTarget.set(status.target, [...(statusesByTarget.get(status.target) ?? []), status]);
    }
  }

  const decorations: monacoTypes.editor.IModelDeltaDecoration[] = [];
  for (const match of model.findMatches(ID_ATTRIBUTE, false, true, true, null, true)) {
    const [text, id] = match.matches ?? [];
    const target = id ? targetsById.get(id) : undefined;
    if (!id || !target) {
      continue;
    }
    const bound = statusesByTarget.get(id) ?? [];
    const start = match.range.startColumn + text.indexOf('"') + 1;
    const hasProblem = bound.some((status) => status.problems.length > 0);

    decorations.push({
      range: new monaco.Range(match.range.startLineNumber, start, match.range.startLineNumber, start + id.length),
      options: {
        inlineClassName: bound.length ? (hasProblem ? classes.problem : classes.bound) : classes.shape,
        hoverMessage: { value: describeForHover(target, bound) },
      },
    });
  }
  return decorations;
}

function describeForHover(target: SvgTarget, bound: BindingStatus[]): string {
  const title = `**${code(target.label || target.id)}** · ${target.kind === 'cell' ? 'draw.io cell' : 'element id'}`;
  if (!bound.length) {
    return `${title}\n\nNot bound to data. Pick it in Shape bindings to drive it from a query.`;
  }
  const lines = bound.flatMap((status) => [
    ...status.properties.map(
      ({ property, source, fixed }) =>
        `- ${getPropertyLabel(property)}: ${source ? code(describeSource(source)) : `${code(fixed ?? '')} (fixed)`}`
    ),
    ...status.problems.map((problem) => `- ⚠ ${problem}`),
  ]);
  return `${title}\n\n${lines.join('\n')}`;
}

/** Diagram labels come from the uploaded file, so keep them out of markdown syntax. */
function code(text: string): string {
  return `\`${text.replace(/`/g, "'")}\``;
}

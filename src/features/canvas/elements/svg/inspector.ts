import { BehaviorSubject, Subject } from 'rxjs';

import { CELL_ID_ATTR, collectParts, tagName } from './parts';

/** A binding index to retarget, or 'new' to add a binding for the picked shape */
export type PickRequest = number | 'new';

export interface SvgInspectorState {
  /** Target of the binding hovered in the bindings editor */
  highlight?: string;
  /** Target of the binding whose inputs have focus, so it stays active while typing */
  focused?: string;
  /** Shape under the pointer on the canvas while picking */
  hovered?: string;
  pick?: PickRequest;
  /** A bindings editor is open, so the selected element shows its bindings on the canvas */
  editorOpen: boolean;
  /** The selected SVG element is on a canvas in editing mode, so it can report clicked shapes */
  canPick: boolean;
  showAllBadges: boolean;
  /** Targets whose badge was hidden from their binding card while the editor is open */
  hiddenBadges: string[];
}

/**
 * Shared between the bindings editor in the options pane and the selected SVG element on the
 * canvas, which live in separate React trees. Only one element can be edited at a time.
 */
export const svgInspectorState = new BehaviorSubject<SvgInspectorState>({
  editorOpen: false,
  canPick: false,
  showAllBadges: false,
  hiddenBadges: [],
});

/** The binding the user is working on in the bindings editor. */
export function getActiveTarget(state: SvgInspectorState): string | undefined {
  return state.highlight ?? state.focused;
}

export const svgShapePicked = new Subject<{ request: PickRequest; target: string }>();

export function updateSvgInspector(patch: Partial<SvgInspectorState>) {
  svgInspectorState.next({ ...svgInspectorState.getValue(), ...patch });
}

/**
 * Finds the binding target for a clicked node: the nearest draw.io cell, or SVG element with an id,
 * that draws something of its own. Root and layer cells only contain other cells, so they are skipped.
 */
export function resolvePickTarget(node: Element | null, container: Element, scopeId: string): string | undefined {
  const prefix = `${scopeId}-`;
  for (let el = node; el && el !== container; el = el.parentElement) {
    if (tagName(el) === 'svg') {
      continue;
    }
    const cellId = el.getAttribute(CELL_ID_ATTR);
    const id = el.getAttribute('id');
    const candidate = cellId ?? (id?.startsWith(prefix) ? id.slice(prefix.length) : undefined);
    if (candidate === undefined) {
      continue;
    }
    const { shapes, labels } = collectParts(el);
    if (shapes.length || labels.length) {
      return candidate;
    }
  }
  return undefined;
}

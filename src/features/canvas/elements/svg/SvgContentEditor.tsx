import * as React from 'react';
import { css } from '@emotion/css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  type FieldNamePickerConfigSettings,
  type GrafanaTheme2,
  type StandardEditorProps,
  type StandardEditorsRegistryItem,
} from '@grafana/data';
import { t } from '@grafana/i18n';
import { type TextDimensionConfig, TextDimensionMode } from '@grafana/schema';
import {
  Alert,
  Button,
  CodeEditor,
  FileDropzone,
  InlineField,
  InlineFieldRow,
  type Monaco,
  type MonacoEditor,
  type monacoTypes,
  RadioButtonGroup,
  Stack,
  Text,
  useStyles2,
} from '@grafana/ui';
import { FieldNamePicker } from '../../../../core/MatchersUI/FieldNamePicker';

import { findUnmatchedBindings, getBindingStatus, getProcessedFrames } from './bindingStatus';
import { prepareSvgImport, resizeElementToSvg } from './importSvg';
import { buildMarkupDecorations } from './markupDecorations';
import { getSvgInfo, type SvgInfo, type SvgTarget } from './sanitize';
import { type SvgBindingConfig, type SvgEditorSettings } from './svg';
import {
  checkSvgSize,
  describeFileTooLarge,
  describeSizeProblem,
  formatBytes,
  SVG_MAX_FILE_BYTES,
  type SvgSizeReport,
} from './svgSize';

const dummyFieldSettings = {
  settings: {},
} as StandardEditorsRegistryItem<string, FieldNamePickerConfigSettings>;

const LABEL_WIDTH = 9;

type Props = StandardEditorProps<TextDimensionConfig | undefined, SvgEditorSettings>;

export function SvgContentEditor({ value, onChange, context, item }: Props) {
  const styles = useStyles2(getStyles);
  const [error, setError] = useState<string>();
  const [showMarkup, setShowMarkup] = useState(false);

  const mode = value?.mode ?? TextDimensionMode.Fixed;
  const fixed = value?.fixed ?? '';
  const info = getSvgInfo(fixed);

  const bindings = item.settings?.element?.options.config?.bindings ?? [];
  const frames = getProcessedFrames(item.settings?.element) ?? context.data;
  const statuses = bindings.map((binding: SvgBindingConfig) => getBindingStatus(binding, frames, info.targets));
  const monacoRef = useRef<{
    editor: MonacoEditor;
    monaco: Monaco;
    decorations: monacoTypes.editor.IEditorDecorationsCollection;
  }>(undefined);

  // Runs after every render so the hovers show the latest query values.
  useEffect(() => {
    const current = monacoRef.current;
    if (current) {
      current.decorations.set(
        buildMarkupDecorations(current.editor, current.monaco, info.targets, statuses, {
          bound: styles.boundId,
          problem: styles.problemId,
          shape: styles.shapeId,
        })
      );
    }
  });

  const size = useMemo(() => checkSvgSize(fixed), [fixed]);
  const [replaceNotice, setReplaceNotice] = useState<ReplaceNotice>();

  const saveContent = (next: string) => {
    setError(undefined);
    setReplaceNotice(
      fixed && bindings.length ? describeReplacement(bindings, info.targets, getSvgInfo(next).targets) : undefined
    );
    onChange({ ...value, mode: TextDimensionMode.Fixed, fixed: next });
  };

  const onFileLoad = (raw: string | ArrayBuffer | null) => {
    const result = prepareSvgImport(typeof raw === 'string' ? raw : '');
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // A replacement diagram keeps the element's placement; only a first upload takes the diagram's size.
    if (!fixed) {
      resizeElementToSvg(item.settings?.element, result.content);
    }
    saveContent(result.content);
  };

  const onFileRejected = useCallback((rejections: Array<{ file: File }>) => {
    const file = rejections[0]?.file;
    setError(
      file && file.size > SVG_MAX_FILE_BYTES
        ? describeFileTooLarge(file.size)
        : t('canvas.svg-element.invalid-file', 'That file is not a valid SVG.')
    );
  }, []);

  const onMarkupBlur = (next: string) => {
    if (next === fixed) {
      return;
    }
    const nextSize = checkSvgSize(next);
    if (nextSize.level === 'blocked') {
      setError(describeSizeProblem(nextSize));
      return;
    }
    saveContent(next);
  };

  const modeOptions = [
    { label: t('canvas.svg-element.mode-fixed', 'Upload / paste'), value: TextDimensionMode.Fixed },
    { label: t('canvas.svg-element.mode-field', 'Field'), value: TextDimensionMode.Field },
  ];

  return (
    <Stack direction="column" gap={1}>
      <InlineFieldRow>
        <InlineField label={t('canvas.svg-element.source', 'Source')} labelWidth={LABEL_WIDTH} grow>
          <RadioButtonGroup
            value={mode}
            options={modeOptions}
            onChange={(next) => onChange({ ...value, fixed, mode: next })}
            fullWidth
          />
        </InlineField>
      </InlineFieldRow>

      {mode === TextDimensionMode.Field && (
        <InlineFieldRow>
          <InlineField label={t('canvas.svg-element.field', 'Field')} labelWidth={LABEL_WIDTH} grow>
            <FieldNamePicker
              context={context}
              value={value?.field ?? ''}
              onChange={(field) => onChange({ ...value, mode, fixed, field })}
              item={dummyFieldSettings}
            />
          </InlineField>
        </InlineFieldRow>
      )}

      {mode === TextDimensionMode.Fixed && (
        <>
          <FileDropzone
            readAs="readAsText"
            onLoad={onFileLoad}
            options={{
              accept: { 'image/svg+xml': ['.svg'] },
              multiple: false,
              maxSize: SVG_MAX_FILE_BYTES,
              onDropRejected: onFileRejected,
            }}
            fileListRenderer={() => null}
          >
            <div className={styles.dropzone}>
              <Text variant="bodySmall" color="secondary">
                {t(
                  'canvas.svg-element.dropzone',
                  'Drop an .svg file here or click to upload (draw.io: File > Export as > SVG)'
                )}
              </Text>
            </div>
          </FileDropzone>

          {error && <Alert severity="error" title={error} />}
          {replaceNotice && (
            <Alert
              severity={replaceNotice.severity}
              title={replaceNotice.text}
              onRemove={() => setReplaceNotice(undefined)}
            />
          )}
          {fixed && size.level !== 'ok' && (
            <Alert severity={size.level === 'blocked' ? 'error' : 'warning'} title={describeSizeProblem(size)} />
          )}

          {fixed && (
            <Stack direction="row" alignItems="center" justifyContent="space-between">
              <Text variant="bodySmall" color={size.level === 'ok' ? 'secondary' : 'warning'}>
                {describeSvg(info, size)}
              </Text>
              <Stack direction="row" gap={0.5}>
                <Button size="sm" variant="secondary" fill="text" onClick={() => setShowMarkup(!showMarkup)}>
                  {showMarkup
                    ? t('canvas.svg-element.hide-markup', 'Hide markup')
                    : t('canvas.svg-element.edit-markup', 'Edit markup')}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  fill="text"
                  icon="trash-alt"
                  aria-label={t('canvas.svg-element.clear', 'Clear SVG')}
                  onClick={() => onChange({ ...value, mode: TextDimensionMode.Fixed, fixed: '' })}
                />
              </Stack>
            </Stack>
          )}

          {(showMarkup || !fixed) && (
            <CodeEditor
              value={fixed}
              language="xml"
              height="200px"
              onBlur={onMarkupBlur}
              onEditorDidMount={(editor, monaco) => {
                monacoRef.current = { editor, monaco, decorations: editor.createDecorationsCollection() };
              }}
              onEditorWillUnmount={() => {
                monacoRef.current = undefined;
              }}
              monacoOptions={{
                minimap: { enabled: false },
                wordWrap: 'on',
                scrollBeyondLastLine: false,
                folding: false,
              }}
            />
          )}
        </>
      )}
    </Stack>
  );
}

interface ReplaceNotice {
  severity: 'success' | 'warning';
  text: string;
}

const MAX_LISTED_SHAPES = 5;

/** Tells the user whether their bindings survived a diagram replacement, naming shapes by their old labels. */
function describeReplacement(
  bindings: SvgBindingConfig[],
  oldTargets: SvgTarget[],
  newTargets: SvgTarget[]
): ReplaceNotice {
  const unmatched = findUnmatchedBindings(bindings, newTargets);
  if (!unmatched.length) {
    return {
      severity: 'success',
      text: t('canvas.svg-element.replace-kept', 'Every binding still matches a shape in the new diagram.'),
    };
  }

  const labels = Array.from(
    new Set(
      unmatched.map((binding) => oldTargets.find((target) => target.id === binding.target)?.label || binding.target!)
    )
  );
  const listed = labels.slice(0, MAX_LISTED_SHAPES).join(', ');
  const shapes =
    labels.length > MAX_LISTED_SHAPES
      ? t('canvas.svg-element.replace-more', '{{listed}} and {{rest}} more', {
          listed,
          rest: labels.length - MAX_LISTED_SHAPES,
        })
      : listed;
  return {
    severity: 'warning',
    text: t(
      'canvas.svg-element.replace-unmatched',
      'Not found in the new diagram: {{shapes}}. Pick new shapes for these bindings below.',
      { shapes }
    ),
  };
}

function describeSvg(info: SvgInfo, size: SvgSizeReport): string {
  const kind = info.isDrawio ? 'draw.io diagram' : 'SVG';
  const dimensions = info.width && info.height ? ` · ${Math.round(info.width)}×${Math.round(info.height)}` : '';
  return `${kind} · ${info.targets.length} bindable shapes${dimensions} · ${formatBytes(size.bytes)}`;
}

const getStyles = (theme: GrafanaTheme2) => ({
  dropzone: css({
    padding: theme.spacing(1.5),
    textAlign: 'center',
  }),
  boundId: css({
    background: theme.colors.primary.transparent,
    borderBottom: `1px solid ${theme.colors.primary.main}`,
  }),
  problemId: css({
    background: theme.colors.warning.transparent,
    borderBottom: `1px solid ${theme.colors.warning.main}`,
  }),
  shapeId: css({
    borderBottom: `1px dotted ${theme.colors.text.secondary}`,
  }),
});

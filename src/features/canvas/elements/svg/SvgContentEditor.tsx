import * as React from 'react';
import { css } from '@emotion/css';
import { useCallback, useEffect, useRef, useState } from 'react';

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

import { getBindingStatus, getProcessedFrames } from './bindingStatus';
import { importSvgIntoElement } from './importSvg';
import { buildMarkupDecorations } from './markupDecorations';
import { getSvgInfo, parseSvgRoot, type readSvgInfo } from './sanitize';
import { type SvgBindingConfig, type SvgEditorSettings } from './svg';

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

  const onFileLoad = useCallback(
    (result: string | ArrayBuffer | null) => {
      if (typeof result !== 'string' || !parseSvgRoot(result)) {
        setError(t('canvas.svg-element.invalid-file', 'That file is not a valid SVG.'));
        return;
      }
      setError(undefined);
      const content = importSvgIntoElement(item.settings?.element, result);
      onChange({ ...value, mode: TextDimensionMode.Fixed, fixed: content });
    },
    [item.settings?.element, onChange, value]
  );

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
            options={{ accept: { 'image/svg+xml': ['.svg'] }, multiple: false }}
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

          {fixed && (
            <Stack direction="row" alignItems="center" justifyContent="space-between">
              <Text variant="bodySmall" color="secondary">
                {describeSvg(info, fixed)}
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
              onBlur={(next) => onChange({ ...value, mode: TextDimensionMode.Fixed, fixed: next })}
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

function describeSvg(info: ReturnType<typeof readSvgInfo>, content: string): string {
  const kind = info.isDrawio ? 'draw.io diagram' : 'SVG';
  const size = info.width && info.height ? ` · ${Math.round(info.width)}×${Math.round(info.height)}` : '';
  const kb = `${Math.max(1, Math.round(new Blob([content]).size / 1024))} KB`;
  return `${kind} · ${info.targets.length} bindable shapes${size} · ${kb}`;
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

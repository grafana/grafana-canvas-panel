import { t } from '@grafana/i18n';

/**
 * Fixed SVG content is saved inside the panel JSON, so it is loaded with the dashboard and copied
 * into every saved dashboard version. Above this size, warn that dashboards will get slower.
 */
export const SVG_WARN_BYTES = 256 * 1024;

/** Content above this size is not saved. */
export const SVG_MAX_BYTES = 1024 * 1024;

/**
 * Files above this size are not read at all. It is larger than SVG_MAX_BYTES because draw.io
 * exports often shrink a lot once the embedded diagram is removed.
 */
export const SVG_MAX_FILE_BYTES = 10 * 1024 * 1024;

export type SvgSizeLevel = 'ok' | 'warn' | 'blocked';

export interface SvgSizeReport {
  bytes: number;
  /** Bytes taken by base64 images and fonts embedded as data: URLs */
  embeddedBytes: number;
  level: SvgSizeLevel;
}

const DATA_URL = /(?:href="|url\(\s*['"]?)(data:[^"')\s]+)/g;

export function byteSize(text: string): number {
  return new Blob([text]).size;
}

export function checkSvgSize(content: string): SvgSizeReport {
  const bytes = byteSize(content);
  let embeddedBytes = 0;
  for (const match of content.matchAll(DATA_URL)) {
    embeddedBytes += match[1].length;
  }
  const level: SvgSizeLevel = bytes > SVG_MAX_BYTES ? 'blocked' : bytes > SVG_WARN_BYTES ? 'warn' : 'ok';
  return { bytes, embeddedBytes, level };
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Explains a size problem and, when embedded images or fonts are most of it, how to fix it. */
export function describeSizeProblem(report: SvgSizeReport): string {
  const size = formatBytes(report.bytes);
  const message =
    report.level === 'blocked'
      ? t('canvas.svg-element.size-blocked', 'This SVG is {{size}}, over the {{limit}} limit.', {
          size,
          limit: formatBytes(SVG_MAX_BYTES),
        })
      : t(
          'canvas.svg-element.size-warning',
          'This SVG is {{size}}. It is saved in the dashboard and in every dashboard version, so large diagrams slow dashboards down.',
          { size }
        );

  if (report.embeddedBytes < report.bytes / 4) {
    return message;
  }
  return `${message} ${t(
    'canvas.svg-element.size-embedded',
    'Embedded images and fonts make up {{embedded}}. In draw.io, export with "Embed Images" and "Embed Fonts" turned off.',
    { embedded: formatBytes(report.embeddedBytes) }
  )}`;
}

export function describeFileTooLarge(bytes: number): string {
  return t('canvas.svg-element.file-too-large', 'This file is {{size}}. SVG files over {{limit}} are not imported.', {
    size: formatBytes(bytes),
    limit: formatBytes(SVG_MAX_FILE_BYTES),
  });
}

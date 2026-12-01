import { Transform } from 'class-transformer';

/**
 * Input clean-up for optional text fields, run before validation.
 * An empty (or whitespace-only) string becomes `null`, which means "clear this field".
 * Non-strings pass through unchanged so the validators can reject them.
 */

/** One-line text: trims and collapses all whitespace (incl. newlines/tabs) to single spaces. */
export const SingleLineOrNull = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const cleaned = value.trim().replace(/\s+/gu, ' ');
    return cleaned === '' ? null : cleaned;
  });

/** Multi-line text: normalises line endings, turns tabs into spaces, trims, and allows at most one blank line in a row. */
export const MultiLineOrNull = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const cleaned = value
      .replace(/\r\n?/gu, '\n')
      .replace(/\t/gu, ' ')
      .replace(/[  ]+\n/gu, '\n')
      .replace(/\n{3,}/gu, '\n\n')
      .trim();
    return cleaned === '' ? null : cleaned;
  });

/** No control characters at all (use after SingleLineOrNull). */
export const NO_CONTROL_CHARS = /^[^\p{Cc}]*$/u;
/** No control characters except line breaks (use after MultiLineOrNull). */
export const NO_CONTROL_CHARS_EXCEPT_NEWLINE = /^(?:[^\p{Cc}]|\n)*$/u;

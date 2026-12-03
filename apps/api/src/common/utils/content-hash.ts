import { createHash } from 'node:crypto';

/**
 * Hash of a note's text, used to detect the same note being uploaded twice.
 * Whitespace and line endings are normalised first, so a copy pasted from Windows
 * (\r\n) and one from Linux (\n) produce the same hash.
 */
export function contentHash(text: string): string {
  const normalised = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  return createHash('sha256').update(normalised, 'utf8').digest('hex');
}

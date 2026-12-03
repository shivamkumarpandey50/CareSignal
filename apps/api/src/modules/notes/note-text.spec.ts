import { BadRequestException, UnsupportedMediaTypeException } from '@nestjs/common';
import { contentHash } from '../../common/utils/content-hash';
import { checkNoteText, textFromUpload, type UploadedNoteFile } from './note-text';
import { MAX_NOTE_LENGTH, MIN_NOTE_LENGTH } from './notes.constants';

const NOTE = 'Discharge summary. SpO2 91% on room air. Follow-up in the medicine clinic next week.';

const upload = (mimetype: string, text: string): UploadedNoteFile => ({
  originalname: 'note',
  mimetype,
  size: text.length,
  buffer: Buffer.from(text, 'utf8'),
});

describe('checkNoteText', () => {
  it('trims and accepts a normal note', () => {
    expect(checkNoteText(`  ${NOTE}\n\n`)).toBe(NOTE);
  });

  it('rejects text that is too short, e.g. a scanned PDF with no text layer', () => {
    expect(() => checkNoteText('x'.repeat(MIN_NOTE_LENGTH - 1))).toThrow(BadRequestException);
    // Whitespace does not count.
    expect(() => checkNoteText(`   ${'x'.repeat(MIN_NOTE_LENGTH - 1)}   `)).toThrow(BadRequestException);
  });

  it('rejects text that is too long', () => {
    expect(() => checkNoteText('x'.repeat(MAX_NOTE_LENGTH + 1))).toThrow(BadRequestException);
    expect(checkNoteText('x'.repeat(MAX_NOTE_LENGTH))).toHaveLength(MAX_NOTE_LENGTH);
  });
});

describe('textFromUpload', () => {
  it('reads a .txt file as UTF-8', async () => {
    await expect(textFromUpload(upload('text/plain', `${NOTE} Patient’s temp 38 °C.`))).resolves.toContain('38 °C');
  });

  it('refuses other file types with 415', async () => {
    await expect(textFromUpload(upload('image/png', NOTE))).rejects.toThrow(UnsupportedMediaTypeException);
    await expect(textFromUpload(upload('application/msword', NOTE))).rejects.toThrow(UnsupportedMediaTypeException);
  });
});

describe('contentHash (duplicate detection)', () => {
  it('gives the same hash for the same note copied from Windows or Linux', () => {
    expect(contentHash('Line one\r\nLine two')).toBe(contentHash('Line one\nLine two'));
    expect(contentHash('  SpO2   91%\t on air  ')).toBe(contentHash('SpO2 91% on air'));
  });

  it('gives a different hash when the clinical content changes', () => {
    expect(contentHash('SpO2 91%')).not.toBe(contentHash('SpO2 81%'));
    expect(contentHash(NOTE)).toMatch(/^[0-9a-f]{64}$/);
  });
});

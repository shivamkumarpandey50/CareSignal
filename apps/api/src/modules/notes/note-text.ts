import { BadRequestException, UnsupportedMediaTypeException } from '@nestjs/common';
import { MAX_NOTE_LENGTH, MIN_NOTE_LENGTH } from './notes.constants';

/** The parts of an uploaded file we use (filled by multer). */
export interface UploadedNoteFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** Turns an uploaded .txt or .pdf into plain text. */
export async function textFromUpload(file: UploadedNoteFile): Promise<string> {
  let text: string;

  if (file.mimetype === 'text/plain') {
    text = file.buffer.toString('utf8');
  } else if (file.mimetype === 'application/pdf') {
    // unpdf is an ES module; loading it lazily keeps startup fast when nobody uploads PDFs.
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(file.buffer));
    ({ text } = await extractText(pdf, { mergePages: true }));
  } else {
    throw new UnsupportedMediaTypeException('Only .txt and .pdf notes are supported');
  }

  return checkNoteText(text);
}

export function checkNoteText(raw: string): string {
  const text = raw.trim();
  if (text.length < MIN_NOTE_LENGTH) {
    // Usually a scanned PDF (an image with no text layer). OCR is out of scope for this demo.
    throw new BadRequestException(`The note must contain at least ${MIN_NOTE_LENGTH} characters of text`);
  }
  if (text.length > MAX_NOTE_LENGTH) {
    throw new BadRequestException(`The note must be at most ${MAX_NOTE_LENGTH} characters`);
  }
  return text;
}

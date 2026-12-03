import { IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { MAX_NOTE_LENGTH, MIN_NOTE_LENGTH } from '../notes.constants';

/** POST /notes (JSON): a note pasted as text. */
export class CreateNoteDto {
  @IsUUID()
  patientId: string;

  @IsOptional()
  @IsUUID()
  encounterId?: string;

  @IsString()
  @Length(MIN_NOTE_LENGTH, MAX_NOTE_LENGTH)
  text: string;
}

/** POST /notes/upload (multipart): the same fields, with the note as a .pdf or .txt file. */
export class UploadNoteDto {
  @IsUUID()
  patientId: string;

  @IsOptional()
  @IsUUID()
  encounterId?: string;
}

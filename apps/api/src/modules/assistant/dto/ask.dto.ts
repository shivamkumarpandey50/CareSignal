import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class AskDto {
  /** e.g. "Which high risk patients missed their follow-up?" */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(500) // long inputs cost money and make prompt injection easier
  question: string;
}

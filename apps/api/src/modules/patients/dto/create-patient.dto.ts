import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { Sex } from '../../../generated/prisma/enums';

export class CreatePatientDto {
  @Matches(/^MRN-\d{6}$/, { message: 'mrn must look like MRN-123456' })
  mrn: string;

  @IsString()
  @Length(2, 100)
  name: string;

  @IsInt()
  @Min(0)
  @Max(120)
  age: number;

  @IsEnum(Sex)
  sex: Sex;

  @IsOptional()
  @Matches(/^\+?[0-9][0-9 -]{6,19}$/, { message: 'phone must contain only digits, spaces, dashes and an optional +' })
  phone?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(2, 50, { each: true })
  conditions?: string[];
}

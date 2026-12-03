import { IsEnum, IsISO8601, IsOptional } from 'class-validator';
import { EncounterType } from '../../../generated/prisma/enums';

export class CreateEncounterDto {
  @IsEnum(EncounterType)
  type: EncounterType;

  /** ISO 8601, e.g. "2026-11-20T09:30:00Z" */
  @IsISO8601()
  admittedAt: string;

  @IsOptional()
  @IsISO8601()
  dischargedAt?: string;
}

import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { RiskTier } from '../../../generated/prisma/enums';

/** GET /patients?search=ram&tier=HIGH&page=1&pageSize=20 */
export class ListPatientsQueryDto extends PaginationQueryDto {
  /** Matches name or MRN, case-insensitive. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsEnum(RiskTier)
  tier?: RiskTier;
}

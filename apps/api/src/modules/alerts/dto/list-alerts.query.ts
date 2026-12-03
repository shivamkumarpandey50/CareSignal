import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { RiskTier } from '../../../generated/prisma/enums';

export const ALERT_VIEWS = ['active', 'snoozed', 'resolved', 'all'] as const;
export type AlertView = (typeof ALERT_VIEWS)[number];

/** GET /alerts?view=active&tier=HIGH&patientId=...&page=1&pageSize=20 */
export class ListAlertsQueryDto extends PaginationQueryDto {
  /** active = needs attention now (open, acknowledged, or snoozed with the snooze time over). */
  @IsOptional()
  @IsIn(ALERT_VIEWS)
  view: AlertView = 'active';

  @IsOptional()
  @IsIn([RiskTier.MEDIUM, RiskTier.HIGH])
  tier?: RiskTier;

  @IsOptional()
  @IsUUID()
  patientId?: string;
}

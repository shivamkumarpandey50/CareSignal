import { IsInt, Max, Min } from 'class-validator';
import { SNOOZE_MAX_MINUTES, SNOOZE_MIN_MINUTES } from '../alerts.constants';

/** POST /alerts/:id/snooze { "minutes": 120 }: hide the alert, it comes back by itself after that. */
export class SnoozeAlertDto {
  @IsInt()
  @Min(SNOOZE_MIN_MINUTES)
  @Max(SNOOZE_MAX_MINUTES)
  minutes: number;
}

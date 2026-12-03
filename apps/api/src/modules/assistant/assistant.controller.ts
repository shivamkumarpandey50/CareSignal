import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserThrottlerGuard } from '../../common/guards/user-throttler.guard';
import type { AuthUser } from '../../common/types/auth-user';
import { Role } from '../../generated/prisma/enums';
import { AssistantService } from './assistant.service';
import { AskDto } from './dto/ask.dto';

@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /**
   * Read-only questions about patients, risk and alerts. ADMIN and DOCTOR only:
   * coordinators work from the alert list and do not need free-form access to patient data.
   * 10 questions per minute per user: each one can cost several paid model calls.
   */
  @Post('ask')
  @Roles(Role.ADMIN, Role.DOCTOR)
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK) // answers a question, creates nothing
  ask(@Body() dto: AskDto, @CurrentUser() user: AuthUser) {
    return this.assistant.ask(dto.question, user);
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  type MessageEvent,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import { interval, map, merge, type Observable } from 'rxjs';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { Role } from '../../generated/prisma/enums';
import { AuditRead } from '../audit/audit-read.decorator';
import { AlertEventsService } from './alert-events.service';
import { AlertNotifierService } from './alert-notifier.service';
import { AlertsService } from './alerts.service';
import { ListAlertsQueryDto } from './dto/list-alerts.query';
import { SnoozeAlertDto } from './dto/snooze-alert.dto';

/** Keeps idle connections open through proxies that close silent connections. */
const HEARTBEAT_MS = 25_000;

// Any logged-in role can see and work on alerts: doctors review, coordinators follow up.
@Controller('alerts')
export class AlertsController {
  constructor(
    private readonly alerts: AlertsService,
    private readonly events: AlertEventsService,
    private readonly notifier: AlertNotifierService,
  ) {}

  @Get()
  @AuditRead({ entity: 'Alert', from: 'response', view: 'alert-list' })
  list(@Query() query: ListAlertsQueryDto) {
    return this.alerts.list(query);
  }

  /**
   * Server-Sent Events: one long HTTP response; the server writes an event whenever an alert
   * is created or changes. One-way (server -> browser) is all we need, so no WebSocket.
   * Auth uses the normal Bearer header: the web app reads the stream with fetch(), because the
   * browser's EventSource cannot send headers (a token in the URL would end up in logs).
   */
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    return merge(
      this.events.stream().pipe(map((event): MessageEvent => ({ type: event.type, data: event.alert }))),
      interval(HEARTBEAT_MS).pipe(map((): MessageEvent => ({ type: 'ping', data: '' }))),
    );
  }

  @Post(':id/acknowledge')
  @HttpCode(HttpStatus.OK)
  acknowledge(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.alerts.acknowledge(id, user);
  }

  @Post(':id/snooze')
  @HttpCode(HttpStatus.OK)
  snooze(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SnoozeAlertDto, @CurrentUser() user: AuthUser) {
    return this.alerts.snooze(id, dto.minutes, user);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.alerts.resolve(id, user);
  }

  /** Sends the MEDIUM digest now (normally it runs on DIGEST_CRON). */
  @Post('digest/send')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.ACCEPTED)
  async sendDigest() {
    await this.notifier.enqueueDigestNow();
    return { status: 'QUEUED' };
  }
}

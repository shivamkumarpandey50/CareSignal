import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { AlertEventsService } from './alert-events.service';
import { AlertNotifierService } from './alert-notifier.service';
import { ALERTS_QUEUE } from './alerts.constants';
import { AlertsController } from './alerts.controller';
import { AlertsProcessor } from './alerts.processor';
import { AlertsService } from './alerts.service';

@Module({
  imports: [BullModule.registerQueue({ name: ALERTS_QUEUE }), MailModule],
  controllers: [AlertsController],
  providers: [AlertsService, AlertEventsService, AlertNotifierService, AlertsProcessor],
  exports: [AlertsService],
})
export class AlertsModule {}

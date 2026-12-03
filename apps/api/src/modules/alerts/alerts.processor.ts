import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { AlertNotifierService } from './alert-notifier.service';
import { ALERTS_QUEUE, MEDIUM_DIGEST_JOB, NOTIFY_HIGH_JOB, type NotifyHighJobData } from './alerts.constants';

/** One queue, two kinds of job: the email for one HIGH alert, and the MEDIUM digest. */
@Processor(ALERTS_QUEUE, { concurrency: 2 })
export class AlertsProcessor extends WorkerHost {
  private readonly logger = new Logger(AlertsProcessor.name);

  constructor(private readonly notifier: AlertNotifierService) {
    super();
  }

  async process(job: Job) {
    switch (job.name) {
      case NOTIFY_HIGH_JOB:
        return this.notifier.sendHighAlert((job.data as NotifyHighJobData).alertId);
      case MEDIUM_DIGEST_JOB:
        return this.notifier.sendDigest();
      default:
        throw new Error(`Unknown alerts job "${job.name}"`);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error) {
    this.logger.error(`Alerts job ${job?.name} (${job?.id}) failed: ${error.message}`);
  }
}

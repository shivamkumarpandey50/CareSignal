import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import type { Env } from '../../config/env.schema';
import { AlertStatus, RiskTier, Role } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import {
  ALERTS_QUEUE,
  DIGEST_SCHEDULER_ID,
  MEDIUM_DIGEST_JOB,
  NOTIFY_ATTEMPTS,
  NOTIFY_BACKOFF_MS,
  NOTIFY_HIGH_JOB,
  NOTIFY_SWEEP_INTERVAL_MS,
  type NotifyHighJobData,
} from './alerts.constants';

/**
 * Who hears about an alert, and when:
 *   HIGH   -> one email per alert, right away (queued job, retried if sending fails)
 *   MEDIUM -> no email now; one daily digest email lists all new MEDIUM alerts
 *   LOW    -> never an alert; the patient is only shown on the dashboard
 * `notifiedAt` records that an alert was emailed, so nothing is sent twice by design.
 */
@Injectable()
export class AlertNotifierService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AlertNotifierService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService<Env, true>,
    @InjectQueue(ALERTS_QUEUE) private readonly queue: Queue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      // "Upsert": safe to call on every start and from several instances; there is only one schedule.
      await this.queue.upsertJobScheduler(
        DIGEST_SCHEDULER_ID,
        {
          pattern: this.config.get('DIGEST_CRON', { infer: true }),
          tz: this.config.get('DIGEST_TIMEZONE', { infer: true }),
        },
        { name: MEDIUM_DIGEST_JOB, opts: { removeOnComplete: true, removeOnFail: true } },
      );
    } catch (error) {
      this.logger.error(`Could not schedule the MEDIUM digest: ${String(error)}`);
    }

    this.timer = setInterval(() => void this.sweep(), NOTIFY_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** jobId = alert id, so the same alert is never queued twice at the same time. */
  async enqueueHigh(alertId: string): Promise<void> {
    await this.queue.add(NOTIFY_HIGH_JOB, { alertId } satisfies NotifyHighJobData, {
      jobId: `notify-${alertId}`,
      attempts: NOTIFY_ATTEMPTS,
      backoff: { type: 'exponential', delay: NOTIFY_BACKOFF_MS },
      removeOnComplete: true,
      removeOnFail: true,
    });
  }

  /** Never fails the caller: if Redis is down now, the sweep queues it later. */
  async enqueueHighSafely(alertId: string): Promise<void> {
    try {
      await this.enqueueHigh(alertId);
    } catch (error) {
      this.logger.warn(`Could not queue the email for alert ${alertId}; the sweep will retry: ${String(error)}`);
    }
  }

  /** For the demo and for admins: send the digest now instead of waiting for the schedule. */
  async enqueueDigestNow(): Promise<void> {
    await this.queue.add(MEDIUM_DIGEST_JOB, {}, { removeOnComplete: true, removeOnFail: true });
  }

  /** Returns false when there is nothing to send (already sent, resolved, or deleted). */
  async sendHighAlert(alertId: string): Promise<boolean> {
    const alert = await this.prisma.alert.findUnique({
      where: { id: alertId },
      select: { id: true, tier: true, reason: true, status: true, notifiedAt: true, createdAt: true },
    });
    if (!alert || alert.tier !== RiskTier.HIGH || alert.notifiedAt || alert.status === AlertStatus.RESOLVED) {
      return false;
    }

    await this.mail.send({
      to: await this.recipients(),
      subject: '[CareSignal] HIGH risk alert needs review',
      text: [
        'A patient needs review: HIGH risk alert.',
        '',
        `Reason: ${alert.reason}`,
        `Raised: ${alert.createdAt.toISOString()}`,
        `Open the alert: ${this.alertLink(alert.id)}`,
        '',
        'For privacy, patient details are shown only after you log in.',
      ].join('\n'),
    });

    // If this update fails after the email went out, a retry sends the email again:
    // at-least-once delivery. A repeated email is better than a missed HIGH alert.
    await this.prisma.alert.updateMany({ where: { id: alert.id, notifiedAt: null }, data: { notifiedAt: new Date() } });
    return true;
  }

  /** One email for all MEDIUM alerts not sent yet. Returns how many alerts it listed. */
  async sendDigest(): Promise<number> {
    const alerts = await this.prisma.alert.findMany({
      where: { tier: RiskTier.MEDIUM, notifiedAt: null, status: { not: AlertStatus.RESOLVED } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, status: true, createdAt: true },
      take: 200,
    });
    if (alerts.length === 0) return 0;

    await this.mail.send({
      to: await this.recipients(),
      subject: `[CareSignal] Daily digest: ${alerts.length} MEDIUM risk alert(s)`,
      text: [
        `${alerts.length} new MEDIUM risk alert(s) since the last digest:`,
        '',
        ...alerts.map((a) => `- ${a.createdAt.toISOString()} (${a.status}): ${this.alertLink(a.id)}`),
        '',
        'For privacy, patient details are shown only after you log in.',
      ].join('\n'),
    });

    await this.prisma.alert.updateMany({
      where: { id: { in: alerts.map((a) => a.id) }, notifiedAt: null },
      data: { notifiedAt: new Date() },
    });
    return alerts.length;
  }

  /**
   * Safety net, like the notes recovery sweep: a HIGH alert is saved in Postgres and its email
   * job is queued in Redis afterwards. If queueing failed, the alert would never be emailed.
   */
  async sweep(): Promise<number> {
    try {
      const alerts = await this.prisma.alert.findMany({
        where: {
          tier: RiskTier.HIGH,
          notifiedAt: null,
          status: { not: AlertStatus.RESOLVED },
          createdAt: { lt: new Date(Date.now() - NOTIFY_SWEEP_INTERVAL_MS) }, // give the normal path time first
        },
        select: { id: true },
        take: 100,
      });
      for (const alert of alerts) await this.enqueueHigh(alert.id);
      return alerts.length;
    } catch (error) {
      this.logger.warn(`Alert email sweep failed: ${String(error)}`);
      return 0;
    }
  }

  private async recipients(): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: { role: { in: [Role.DOCTOR, Role.COORDINATOR] } },
      select: { email: true },
    });
    return users.map((u) => u.email);
  }

  private alertLink(alertId: string): string {
    return `${this.config.get('WEB_URL', { infer: true })}/alerts?focus=${alertId}`;
  }
}

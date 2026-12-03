import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { paginate } from '../../common/dto/pagination.dto';
import type { AuthUser } from '../../common/types/auth-user';
import type { Env } from '../../config/env.schema';
import type { Alert, Prisma } from '../../generated/prisma/client';
import { AlertStatus, AuditAction, RiskTier } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { RiskFactor } from '../risk/risk.types';
import { decideAlert } from './alert-dedupe';
import { AlertEventsService } from './alert-events.service';
import { AlertNotifierService } from './alert-notifier.service';
import { dedupeKeyFor } from './alerts.constants';
import type { ListAlertsQueryDto } from './dto/list-alerts.query';

/** What the alert check needs from a RiskAssessment. */
export interface AssessmentForAlert {
  id: string;
  patientId: string;
  tier: RiskTier;
  score: number;
  factors: Prisma.JsonValue;
}

/** What changed inside the transaction, so we can tell the world AFTER it commits. */
export interface AlertChange {
  created: Alert;
  /** Set when a MEDIUM alert was closed because the patient became HIGH. */
  escalatedFrom: Alert | null;
}

type AlertAction = 'acknowledge' | 'snooze' | 'resolve';

/** Allowed status changes. Anything else is a 409 Conflict. */
const ALLOWED_FROM: Record<AlertAction, AlertStatus[]> = {
  acknowledge: [AlertStatus.OPEN, AlertStatus.SNOOZED],
  snooze: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED, AlertStatus.SNOOZED],
  resolve: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED, AlertStatus.SNOOZED],
};

const PATIENT_SELECT = {
  id: true,
  name: true,
  mrn: true,
  currentRiskTier: true,
  currentRiskScore: true,
} as const satisfies Prisma.PatientSelect;

@Injectable()
export class AlertsService {
  private readonly cooldownMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: AlertEventsService,
    private readonly notifier: AlertNotifierService,
    config: ConfigService<Env, true>,
  ) {
    this.cooldownMs = config.get('ALERT_COOLDOWN_HOURS', { infer: true }) * 60 * 60 * 1000;
  }

  // ─── Raising alerts (called by RiskService inside its transaction) ────────────

  /**
   * Decides whether a new risk assessment should raise an alert, and saves it.
   * Runs inside the same transaction as the assessment: both are saved, or neither.
   */
  async evaluate(
    tx: Prisma.TransactionClient,
    assessment: AssessmentForAlert,
    now: Date,
  ): Promise<AlertChange | null> {
    if (assessment.tier === RiskTier.LOW) return null; // LOW: dashboard only

    const dedupeKey = dedupeKeyFor(assessment.patientId);

    // Two risk jobs for the same patient can run at the same moment. Without a lock both would
    // read "no alert yet" and both would create one. This Postgres lock is held until the
    // transaction ends, so the second job waits and then sees the first job's alert.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dedupeKey}::text))`;

    const previous = await tx.alert.findFirst({ where: { dedupeKey }, orderBy: { createdAt: 'desc' } });
    const decision = decideAlert(assessment.tier, previous, now, this.cooldownMs);
    if (decision === 'SKIP') return null;

    let escalatedFrom: Alert | null = null;
    if (decision === 'ESCALATE' && previous) {
      escalatedFrom = await tx.alert.update({
        where: { id: previous.id },
        data: { status: AlertStatus.RESOLVED, resolvedAt: now, snoozedUntil: null },
      });
    }

    const created = await tx.alert.create({
      data: {
        patientId: assessment.patientId,
        riskAssessmentId: assessment.id,
        tier: assessment.tier,
        reason: `RISK_${assessment.tier}`,
        message: buildMessage(assessment),
        dedupeKey,
      },
    });
    return { created, escalatedFrom };
  }

  /**
   * Side effects only after the commit: if the transaction had rolled back, we would have
   * pushed an event or sent an email for an alert that does not exist.
   */
  async afterCommit(change: AlertChange | null): Promise<void> {
    if (!change) return;
    if (change.escalatedFrom) this.events.publish('alert.updated', change.escalatedFrom);
    this.events.publish('alert.created', change.created);
    if (change.created.tier === RiskTier.HIGH) {
      await this.notifier.enqueueHighSafely(change.created.id);
    }
  }

  // ─── Reading ─────────────────────────────────────────────────────────────────

  async list(query: ListAlertsQueryDto) {
    const now = new Date();
    const byView: Record<ListAlertsQueryDto['view'], Prisma.AlertWhereInput> = {
      // A snoozed alert whose time is over needs attention again; no job has to "wake it up".
      active: {
        OR: [
          { status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] } },
          { status: AlertStatus.SNOOZED, snoozedUntil: { lte: now } },
        ],
      },
      snoozed: { status: AlertStatus.SNOOZED, snoozedUntil: { gt: now } },
      resolved: { status: AlertStatus.RESOLVED },
      all: {},
    };

    const where: Prisma.AlertWhereInput = {
      ...byView[query.view],
      ...(query.tier && { tier: query.tier }),
      ...(query.patientId && { patientId: query.patientId }),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.alert.findMany({
        where,
        include: { patient: { select: PATIENT_SELECT } },
        // Postgres sorts enums in the order they are declared (LOW, MEDIUM, HIGH): desc = HIGH first.
        orderBy: [{ tier: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.alert.count({ where }),
    ]);
    return paginate(rows, total, query);
  }

  // ─── Actions by the care team ──────────────────────────────────────────────────

  acknowledge(id: string, user: AuthUser) {
    return this.transition(id, user, 'acknowledge', {
      status: AlertStatus.ACKNOWLEDGED,
      acknowledgedAt: new Date(),
      snoozedUntil: null,
    });
  }

  snooze(id: string, minutes: number, user: AuthUser) {
    return this.transition(id, user, 'snooze', {
      status: AlertStatus.SNOOZED,
      snoozedUntil: new Date(Date.now() + minutes * 60_000),
    });
  }

  resolve(id: string, user: AuthUser) {
    return this.transition(id, user, 'resolve', {
      status: AlertStatus.RESOLVED,
      resolvedAt: new Date(),
      snoozedUntil: null,
    });
  }

  /**
   * The allowed "from" statuses are part of the WHERE, so the check and the change are one
   * atomic UPDATE (same idea as claiming a note). Two people clicking at the same time cannot
   * both succeed: the second one gets 0 rows and a 409.
   */
  private async transition(id: string, user: AuthUser, action: AlertAction, data: Prisma.AlertUpdateManyMutationInput) {
    const alert = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.alert.updateMany({ where: { id, status: { in: ALLOWED_FROM[action] } }, data });
      if (count === 0) {
        const current = await tx.alert.findUnique({ where: { id }, select: { status: true } });
        if (!current) throw new NotFoundException('Alert not found');
        throw new ConflictException(`Cannot ${action} an alert that is ${current.status}`);
      }
      await this.audit.log(
        { userId: user.id, action: AuditAction.UPDATE, entity: 'Alert', entityId: id, metadata: { action } },
        tx,
      );
      return tx.alert.findUniqueOrThrow({ where: { id } });
    });

    this.events.publish('alert.updated', alert);
    return alert;
  }
}

/** e.g. "HIGH risk (score 14): SpO2 90% (below 92%); Age 78; Respiratory rate 22/min (22 or more)" */
function buildMessage(assessment: AssessmentForAlert): string {
  const factors = Array.isArray(assessment.factors) ? (assessment.factors as unknown as RiskFactor[]) : [];
  const top = factors.slice(0, 3).map((f) => f.detail);
  return `${assessment.tier} risk (score ${assessment.score})${top.length ? `: ${top.join('; ')}` : ''}`;
}

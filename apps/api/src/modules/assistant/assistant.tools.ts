import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import { AlertStatus, NoteStatus, RiskTier } from '../../generated/prisma/enums';
import { ACTIVE_STATUSES } from '../alerts/alerts.constants';
import type { ToolDefinition } from '../llm/llm-provider';
import type { RiskFactor } from '../risk/risk.types';
import type { PatientRefs } from './patient-refs';

/**
 * The ONLY things the assistant can do. Every tool:
 *   - reads, never writes (and runs inside a READ ONLY transaction, so Postgres refuses writes anyway)
 *   - validates its arguments with Zod (the LLM's arguments are untrusted input)
 *   - returns small, selected fields, with patients as refs ("PATIENT_1"), never names or MRNs
 *   - limits how many rows it returns
 */
export interface ToolContext {
  db: Prisma.TransactionClient;
  refs: PatientRefs;
  now: Date;
}

/** An error the LLM should see and can react to, e.g. an unknown patient ref. */
export class ToolError extends Error {}

interface AssistantTool<Schema extends z.ZodObject> {
  name: string;
  description: string;
  schema: Schema;
  run(args: z.infer<Schema>, ctx: ToolContext): Promise<unknown>;
}

// Helps TypeScript connect each tool's schema to the type of `args` in its run().
const defineTool = <Schema extends z.ZodObject>(tool: AssistantTool<Schema>) => tool;

const DAY_MS = 24 * 60 * 60 * 1000;
const limit = z.number().int().min(1).max(20).default(10).describe('How many rows to return (1-20).');
const patientRef = z
  .string()
  .regex(/^PATIENT_\d+$/)
  .describe('A patient ref returned by another tool, e.g. "PATIENT_1".');
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

const IDENTITY = { id: true, name: true, mrn: true } as const;

export const ASSISTANT_TOOLS = [
  defineTool({
    name: 'list_patients',
    description: 'List patients by current risk, highest score first. Optionally only one risk tier.',
    schema: z.strictObject({ tier: z.enum(RiskTier).optional(), limit }),
    async run({ tier, limit }, { db, refs }) {
      const where: Prisma.PatientWhereInput = tier ? { currentRiskTier: tier } : {};
      const [patients, totalMatching] = await Promise.all([
        db.patient.findMany({
          where,
          select: { ...IDENTITY, age: true, sex: true, conditions: true, currentRiskTier: true, currentRiskScore: true },
          orderBy: [{ currentRiskScore: { sort: 'desc', nulls: 'last' } }, { mrn: 'asc' }],
          take: limit,
        }),
        db.patient.count({ where }),
      ]);
      return {
        totalMatching,
        patients: patients.map((p) => ({
          ref: refs.refFor(p),
          age: p.age,
          sex: p.sex,
          conditions: p.conditions,
          riskTier: p.currentRiskTier ?? 'NOT_SCORED',
          riskScore: p.currentRiskScore,
        })),
      };
    },
  }),

  defineTool({
    name: 'find_overdue_high_risk_patients',
    description:
      'HIGH risk patients who have at least one missed follow-up (not completed, due date in the past). ' +
      'Highest risk score first.',
    schema: z.strictObject({ limit }),
    async run({ limit }, { db, refs, now }) {
      // "Overdue" is the same rule everywhere: not completed and due before now.
      const overdue = { completedAt: null, dueDate: { lt: now } } satisfies Prisma.FollowUpWhereInput;
      const patients = await db.patient.findMany({
        where: { currentRiskTier: RiskTier.HIGH, followUps: { some: overdue } },
        select: {
          ...IDENTITY,
          currentRiskScore: true,
          followUps: { where: overdue, orderBy: { dueDate: 'asc' }, select: { dueDate: true } },
        },
        orderBy: [{ currentRiskScore: { sort: 'desc', nulls: 'last' } }, { mrn: 'asc' }],
        take: limit,
      });
      return {
        patients: patients.map((p) => {
          const oldest = p.followUps[0].dueDate; // `some` above guarantees at least one
          return {
            ref: refs.refFor(p),
            riskTier: RiskTier.HIGH,
            riskScore: p.currentRiskScore,
            overdueFollowUps: p.followUps.length,
            oldestDueDate: isoDate(oldest),
            daysOverdue: Math.floor((now.getTime() - oldest.getTime()) / DAY_MS),
          };
        }),
      };
    },
  }),

  defineTool({
    name: 'get_patient_risk',
    description:
      'Details for ONE patient: current risk, the factors behind the score, latest vitals, next follow-up ' +
      'and open alerts. Needs a patientRef from another tool.',
    schema: z.strictObject({ patientRef }),
    async run({ patientRef }, { db, refs, now }) {
      const id = refs.idFor(patientRef);
      if (!id) throw new ToolError(`Unknown patientRef "${patientRef}". Use a ref returned by another tool.`);

      const patient = await db.patient.findUniqueOrThrow({
        where: { id },
        select: {
          ...IDENTITY,
          age: true,
          conditions: true,
          currentRiskTier: true,
          currentRiskScore: true,
          riskAssessments: { orderBy: { createdAt: 'desc' }, take: 1 },
          vitals: { orderBy: { recordedAt: 'desc' }, take: 20, select: { type: true, value: true, unit: true, recordedAt: true } },
          followUps: { where: { completedAt: null }, orderBy: { dueDate: 'asc' }, take: 1, select: { dueDate: true } },
          _count: { select: { alerts: { where: { status: { in: ACTIVE_STATUSES } } } } },
        },
      });

      const assessment = patient.riskAssessments[0];
      const factors = (assessment?.factors ?? []) as unknown as RiskFactor[];
      const latestVitals = new Map<string, (typeof patient.vitals)[number]>();
      for (const vital of patient.vitals) if (!latestVitals.has(vital.type)) latestVitals.set(vital.type, vital);
      const nextFollowUp = patient.followUps[0];

      return {
        ref: patientRef,
        age: patient.age,
        conditions: patient.conditions,
        riskTier: patient.currentRiskTier ?? 'NOT_SCORED',
        riskScore: patient.currentRiskScore,
        assessedAt: assessment?.createdAt.toISOString() ?? null,
        engineVersion: assessment?.engineVersion ?? null,
        factors: factors.map((f) => ({ code: f.code, weight: f.weight, detail: refs.scrub(f.detail, patient) })),
        latestVitals: [...latestVitals.values()].map((v) => ({
          type: v.type,
          value: v.value,
          unit: v.unit,
          recordedOn: isoDate(v.recordedAt),
        })),
        nextFollowUp: nextFollowUp
          ? { dueDate: isoDate(nextFollowUp.dueDate), overdue: nextFollowUp.dueDate < now }
          : null,
        activeAlerts: patient._count.alerts,
      };
    },
  }),

  defineTool({
    name: 'list_open_alerts',
    description: 'Alerts that still need attention (open, acknowledged or snoozed), HIGH first, newest first.',
    schema: z.strictObject({ tier: z.enum([RiskTier.MEDIUM, RiskTier.HIGH]).optional(), limit }),
    async run({ tier, limit }, { db, refs }) {
      const alerts = await db.alert.findMany({
        where: { status: { in: ACTIVE_STATUSES }, ...(tier && { tier }) },
        select: { tier: true, status: true, message: true, createdAt: true, patient: { select: IDENTITY } },
        orderBy: [{ tier: 'desc' }, { createdAt: 'desc' }],
        take: limit,
      });
      return {
        alerts: alerts.map((a) => ({
          ref: refs.refFor(a.patient),
          tier: a.tier,
          status: a.status,
          message: refs.scrub(a.message, a.patient),
          raisedOn: isoDate(a.createdAt),
        })),
      };
    },
  }),

  defineTool({
    name: 'get_alert_summary',
    description: 'Counts only: active alerts by tier and status, patients by risk tier, notes waiting for review.',
    schema: z.strictObject({}),
    async run(_args, { db }) {
      const [alertsByTier, alertsByStatus, patientsByTier, notesNeedingReview, notesFailed] = await Promise.all([
        db.alert.groupBy({ by: ['tier'], where: { status: { in: ACTIVE_STATUSES } }, _count: { _all: true } }),
        db.alert.groupBy({ by: ['status'], where: { status: { not: AlertStatus.RESOLVED } }, _count: { _all: true } }),
        db.patient.groupBy({ by: ['currentRiskTier'], _count: { _all: true } }),
        db.clinicalNote.count({ where: { status: NoteStatus.NEEDS_REVIEW } }),
        db.clinicalNote.count({ where: { status: NoteStatus.FAILED } }),
      ]);
      const toRecord = <K extends string>(rows: Array<{ key: K | null; count: number }>) =>
        Object.fromEntries(rows.map((r) => [r.key ?? 'NOT_SCORED', r.count]));
      return {
        activeAlertsByTier: { HIGH: 0, MEDIUM: 0, ...toRecord(alertsByTier.map((r) => ({ key: r.tier, count: r._count._all }))) },
        activeAlertsByStatus: toRecord(alertsByStatus.map((r) => ({ key: r.status, count: r._count._all }))),
        patientsByRiskTier: toRecord(patientsByTier.map((r) => ({ key: r.currentRiskTier, count: r._count._all }))),
        notesNeedingReview,
        notesFailed,
      };
    },
  }),
];

export type AnyAssistantTool = (typeof ASSISTANT_TOOLS)[number];

export const TOOLS_BY_NAME = new Map<string, AnyAssistantTool>(ASSISTANT_TOOLS.map((tool) => [tool.name, tool]));

/** What the LLM is told about the tools. The JSON Schema comes from the same Zod schema we validate with. */
export const TOOL_DEFINITIONS: ToolDefinition[] = ASSISTANT_TOOLS.map((tool) => {
  const { $schema: _ignored, ...parameters } = z.toJSONSchema(tool.schema, { io: 'input' });
  return { name: tool.name, description: tool.description, parameters };
});

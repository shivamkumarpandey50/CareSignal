import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import type { RiskTier } from '../src/generated/prisma/enums';
import { calculateRisk } from '../src/modules/risk/risk-engine';
import { RISK_CONFIG } from '../src/modules/risk/risk.config';
import { RiskService } from '../src/modules/risk/risk.service';
import { PrismaService } from '../src/prisma/prisma.service';

// Risk scoring with the real database and queue (needs Postgres + Redis and seeded data).
// The patient's risk fields are put back, and the assessments created here are deleted, in afterAll.

describe('Risk scoring (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let risk: RiskService;
  let doctorToken: string;
  let coordinatorToken: string;
  let patientId: string;
  let before: { currentRiskTier: RiskTier | null; currentRiskScore: number | null; riskUpdatedAt: Date | null };
  const startedAt = new Date();

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: process.env.SEED_USER_PASSWORD ?? 'Demo@12345' });
    return res.body.accessToken as string;
  }

  /** Waits for the queue worker to save a new assessment for the patient. */
  async function waitForAssessment() {
    for (let i = 0; i < 40; i++) {
      const found = await prisma.riskAssessment.findFirst({
        where: { patientId, createdAt: { gte: startedAt } },
        orderBy: { createdAt: 'desc' },
      });
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('No risk assessment was saved in time');
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    risk = app.get(RiskService);
    doctorToken = await login('doctor@caresignal.test');
    coordinatorToken = await login('coordinator@caresignal.test');

    // A patient without notes, so the notes e2e suite never scores the same patient.
    const patient = await prisma.patient.findFirstOrThrow({
      where: { notes: { none: {} } },
      orderBy: { mrn: 'desc' },
      select: { id: true, currentRiskTier: true, currentRiskScore: true, riskUpdatedAt: true },
    });
    ({ id: patientId, ...before } = patient);
  });

  afterAll(async () => {
    // Alerts point to assessments, so they go first.
    await prisma.alert.deleteMany({ where: { patientId, createdAt: { gte: startedAt } } });
    await prisma.riskAssessment.deleteMany({ where: { patientId, createdAt: { gte: startedAt } } });
    await prisma.patient.update({ where: { id: patientId }, data: before });
    await app.close();
  });

  it('a doctor can ask for a new score; the worker saves it and copies it to the patient', async () => {
    const res = await request(app.getHttpServer())
      .post(`/patients/${patientId}/risk/recalculate`)
      .set(auth(doctorToken));
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ patientId, status: 'QUEUED' });

    const assessment = await waitForAssessment();
    expect(assessment.engineVersion).toBe(RISK_CONFIG.version);

    // The saved result is exactly what the pure engine gives for the data at that moment.
    const input = await risk.loadInput(patientId, assessment.createdAt);
    const expected = calculateRisk(input);
    expect(assessment).toMatchObject({ score: expected.score, tier: expected.tier, factors: expected.factors });

    // The copy on the patient row (used by the dashboard list) matches the assessment.
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: patientId } });
    expect(patient).toMatchObject({
      currentRiskScore: assessment.score,
      currentRiskTier: assessment.tier,
      riskUpdatedAt: assessment.createdAt,
    });
  });

  it('never lets an older score overwrite a newer one on the patient row', async () => {
    // Pretend a newer score was already saved (far in the future).
    const newer = new Date('2099-01-01T00:00:00.000Z');
    await prisma.patient.update({
      where: { id: patientId },
      data: { currentRiskScore: 99, currentRiskTier: 'HIGH', riskUpdatedAt: newer },
    });

    const assessment = await risk.assess(patientId);

    // The assessment history still gets the row...
    expect(await prisma.riskAssessment.count({ where: { id: assessment.id } })).toBe(1);
    // ...but the patient keeps the newer score.
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: patientId } });
    expect(patient).toMatchObject({ currentRiskScore: 99, currentRiskTier: 'HIGH', riskUpdatedAt: newer });
  });

  it('only ADMIN and DOCTOR can recalculate, and only for a real patient', async () => {
    const asCoordinator = await request(app.getHttpServer())
      .post(`/patients/${patientId}/risk/recalculate`)
      .set(auth(coordinatorToken));
    const unknownPatient = await request(app.getHttpServer())
      .post('/patients/00000000-0000-4000-8000-000000000000/risk/recalculate')
      .set(auth(doctorToken));
    const allAsDoctor = await request(app.getHttpServer()).post('/risk/recalculate-all').set(auth(doctorToken));

    expect(asCoordinator.status).toBe(403);
    expect(unknownPatient.status).toBe(404);
    expect(allAsDoctor.status).toBe(403);
  });
});

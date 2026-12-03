import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { buildSampleBundle } from '../src/modules/fhir/sample-bundle';
import { PrismaService } from '../src/prisma/prisma.service';

// FHIR import with the real database and queue (needs Postgres + Redis and seeded users).
// The sample bundle gets MRNs and ids unique to this run, so it never touches the demo data,
// and everything it creates is deleted again in afterAll.

describe('FHIR import (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let coordinatorToken: string;
  let adminToken: string;
  let doctorToken: string;

  const run = Date.now().toString(36);
  const mrn1 = `MRN-E2E${run}-1`;
  const mrn2 = `MRN-E2E${run}-2`;
  // Same structure and dates as the sample, but ids and MRNs of its own.
  const bundle = JSON.parse(
    JSON.stringify(buildSampleBundle())
      .replaceAll('fhir-sample', `e2e-${run}`)
      .replaceAll('MRN-F000', `MRN-E2E${run}-`),
  );

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const importBundle = (body: unknown, token = coordinatorToken) =>
    request(app.getHttpServer()).post('/fhir/import').set(auth(token)).send(body as object);

  async function login(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: process.env.SEED_USER_PASSWORD ?? 'Demo@12345' });
    return res.body.accessToken as string;
  }

  async function patientIds(): Promise<string[]> {
    const patients = await prisma.patient.findMany({ where: { mrn: { in: [mrn1, mrn2] } }, select: { id: true } });
    return patients.map((p) => p.id);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    coordinatorToken = await login('coordinator@caresignal.test');
    adminToken = await login('admin@caresignal.test');
    doctorToken = await login('doctor@caresignal.test');
  });

  afterAll(async () => {
    const ids = await patientIds();
    const where = { patientId: { in: ids } };
    await prisma.alert.deleteMany({ where });
    await prisma.riskAssessment.deleteMany({ where });
    await prisma.vital.deleteMany({ where });
    await prisma.encounter.deleteMany({ where });
    await prisma.auditLog.deleteMany({ where: { entity: 'Patient', entityId: { in: ids } } });
    await prisma.patient.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('lets only ADMIN and COORDINATOR import', async () => {
    await importBundle(bundle, doctorToken).expect(403);
    await request(app.getHttpServer()).post('/fhir/import').send(bundle).expect(401);
  });

  it('rejects a body that is not a FHIR Bundle with 400 and says why', async () => {
    const res = await importBundle({ resourceType: 'Patient', id: 'x' }, adminToken).expect(400);
    expect(res.body.message).toEqual(expect.arrayContaining([expect.stringContaining('resourceType')]));
    expect(await patientIds()).toEqual([]);
  });

  it('imports patients, conditions, encounters and vitals, and reports what it skipped', async () => {
    const res = await importBundle(bundle).expect(200);

    expect(res.body).toMatchObject({
      patients: { created: 2, updated: 0 },
      encounters: { created: 2, alreadyImported: 0 },
      vitals: { created: 6, alreadyImported: 0 },
      conditionsAdded: 3,
      riskAssessmentsQueued: 2,
    });
    expect(res.body.skipped.map((s: { id: string }) => s.id)).toEqual([
      `e2e-${run}-obs-6`, // cholesterol: not a vital sign
      `e2e-${run}-med-1`, // MedicationRequest: not imported
      `e2e-${run}-cond-4`, // resolved asthma
    ]);

    const patient = await prisma.patient.findUniqueOrThrow({
      where: { mrn: mrn1 },
      include: { vitals: true, encounters: true },
    });
    expect(patient).toMatchObject({ name: 'Ravi Demo', sex: 'MALE', conditions: ['CHF', 'COPD'] });
    expect(patient.encounters[0]).toMatchObject({ type: 'INPATIENT', externalId: `fhir:Encounter/e2e-${run}-enc-1` });
    // Converted on the way in: 100.9 F -> 38.3 C.
    expect(patient.vitals.find((v) => v.type === 'TEMPERATURE')).toMatchObject({ value: 38.3, unit: 'C' });
  });

  it('is idempotent: importing the same bundle again creates nothing and queues no scoring', async () => {
    // Also checks FHIR's own media type is accepted.
    const res = await request(app.getHttpServer())
      .post('/fhir/import')
      .set(auth(coordinatorToken))
      .set('Content-Type', 'application/fhir+json')
      .send(JSON.stringify(bundle))
      .expect(200);

    expect(res.body).toMatchObject({
      patients: { created: 0, updated: 2 },
      encounters: { created: 0, alreadyImported: 2 },
      vitals: { created: 0, alreadyImported: 6 },
      conditionsAdded: 0,
      riskAssessmentsQueued: 0,
    });
    expect(await prisma.vital.count({ where: { patientId: { in: await patientIds() } } })).toBe(6);
  });

  it('scores the imported patients in the background: the sick one HIGH, the well one LOW', async () => {
    const tierOf = async (mrn: string) => {
      for (let i = 0; i < 40; i++) {
        const { currentRiskTier } = await prisma.patient.findUniqueOrThrow({ where: { mrn } });
        if (currentRiskTier) return currentRiskTier;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      throw new Error('The imported patient was not scored in time');
    };
    expect(await tierOf(mrn1)).toBe('HIGH');
    expect(await tierOf(mrn2)).toBe('LOW');
  });

  it('writes one audit row per patient per import, with counts only', async () => {
    const rows = await prisma.auditLog.findMany({
      where: { entity: 'Patient', entityId: { in: await patientIds() }, metadata: { path: ['source'], equals: 'fhir-import' } },
    });
    expect(rows).toHaveLength(4); // 2 patients x 2 imports
    expect(rows.map((r) => r.action).sort()).toEqual(['CREATE', 'CREATE', 'UPDATE', 'UPDATE']);
    expect(JSON.stringify(rows.map((r) => r.metadata))).not.toContain('Ravi');
  });

  it('refuses a body over 5 MB with 413 and the usual JSON error shape', async () => {
    const big = JSON.stringify({ resourceType: 'Bundle', padding: 'x'.repeat(5.5 * 1024 * 1024) });
    const res = await request(app.getHttpServer())
      .post('/fhir/import')
      .set(auth(adminToken))
      .set('Content-Type', 'application/json')
      .send(big)
      .expect(413);
    expect(res.body).toMatchObject({ statusCode: 413, path: '/fhir/import' });
  });

  it('serves a sample bundle to importers only', async () => {
    const res = await request(app.getHttpServer()).get('/fhir/sample-bundle').set(auth(adminToken)).expect(200);
    expect(res.body).toMatchObject({ resourceType: 'Bundle', type: 'transaction' });
    await request(app.getHttpServer()).get('/fhir/sample-bundle').set(auth(doctorToken)).expect(403);
  });
});

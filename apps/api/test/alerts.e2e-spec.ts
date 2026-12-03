import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import type { Prisma } from '../src/generated/prisma/client';
import { AlertStatus, RiskTier } from '../src/generated/prisma/enums';
import { AlertNotifierService } from '../src/modules/alerts/alert-notifier.service';
import { AlertsService } from '../src/modules/alerts/alerts.service';
import { MailService } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

// Alerts with the real database, queue and SSE (needs Postgres + Redis and seeded data).
// Assessments are created directly with a chosen tier, so the test does not depend on the
// seeded vitals. Everything created here is deleted in afterAll.

describe('Alerts (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let alerts: AlertsService;
  let notifier: AlertNotifierService;
  let sendMail: jest.SpyInstance;
  let baseUrl: string;
  let coordinatorToken: string;
  let doctorToken: string;
  let patients: { id: string; name: string; mrn: string }[];
  const startedAt = new Date();

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: process.env.SEED_USER_PASSWORD ?? 'Demo@12345' });
    return res.body.accessToken as string;
  }

  /** What RiskService does after scoring: save the assessment, check alerts, then side effects. */
  async function score(patientId: string, tier: RiskTier) {
    const factors = [{ code: 'LOW_SPO2', weight: 3, detail: 'SpO2 89% (below 92%)' }];
    const change = await prisma.$transaction(async (tx) => {
      const assessment = await tx.riskAssessment.create({
        data: {
          patientId,
          tier,
          score: tier === RiskTier.HIGH ? 9 : 5,
          factors: factors as Prisma.InputJsonValue,
          engineVersion: 'e2e',
        },
      });
      return alerts.evaluate(tx, assessment, new Date());
    });
    await alerts.afterCommit(change);
    return change;
  }

  const activeAlerts = (patientId: string) =>
    prisma.alert.findMany({ where: { patientId, status: { not: AlertStatus.RESOLVED } } });

  async function waitFor<T>(check: () => Promise<T | null | undefined | false>): Promise<T> {
    for (let i = 0; i < 40; i++) {
      const value = await check();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Condition not met in time');
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0); // a real port, because the SSE test reads a streaming response with fetch
    baseUrl = await app.getUrl();

    prisma = app.get(PrismaService);
    alerts = app.get(AlertsService);
    notifier = app.get(AlertNotifierService);
    sendMail = jest.spyOn(app.get(MailService), 'send');
    coordinatorToken = await login('coordinator@caresignal.test');
    doctorToken = await login('doctor@caresignal.test');

    // Patients that the other e2e suites do not use.
    patients = await prisma.patient.findMany({
      where: { notes: { none: {} } },
      orderBy: { mrn: 'asc' },
      take: 3,
      select: { id: true, name: true, mrn: true },
    });
    // Start clean: no earlier alerts for these patients.
    await prisma.alert.deleteMany({ where: { patientId: { in: patients.map((p) => p.id) } } });
  });

  afterAll(async () => {
    const ids = patients.map((p) => p.id);
    await prisma.alert.deleteMany({ where: { patientId: { in: ids } } });
    await prisma.riskAssessment.deleteMany({ where: { patientId: { in: ids }, engineVersion: 'e2e' } });
    await app.close();
  });

  it('pushes a new HIGH alert over SSE and emails it without patient details', async () => {
    const [patient] = patients;

    // Open the live stream first, like the dashboard does.
    const controller = new AbortController();
    const stream = await fetch(`${baseUrl}/alerts/stream`, {
      headers: auth(doctorToken),
      signal: controller.signal,
    });
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');

    const change = await score(patient.id, RiskTier.HIGH);
    expect(change?.created).toMatchObject({
      status: AlertStatus.OPEN,
      tier: RiskTier.HIGH,
      reason: 'RISK_HIGH',
      dedupeKey: `${patient.id}:risk`,
    });

    // SSE: read the stream until our alert arrives.
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';
    while (!received.includes(change!.created.id)) {
      const { value } = await reader.read();
      received += decoder.decode(value);
    }
    controller.abort();
    expect(received).toContain('event: alert.created');
    expect(received).not.toContain(patient.name);

    // Email: sent by the queue worker, then notifiedAt is set.
    const notified = await waitFor(() =>
      prisma.alert.findFirst({ where: { id: change!.created.id, notifiedAt: { not: null } } }),
    );
    expect(notified.notifiedAt).toBeInstanceOf(Date);
    const email = sendMail.mock.calls.map(([message]) => message).find((m) => m.text.includes(change!.created.id));
    expect(email!.subject).toContain('HIGH');
    expect(email!.text).not.toContain(patient.name);
    expect(email!.text).not.toContain(patient.mrn);
  });

  it('does not raise the same alert twice while one is active', async () => {
    const [patient] = patients;
    expect(await score(patient.id, RiskTier.HIGH)).toBeNull();
    expect(await activeAlerts(patient.id)).toHaveLength(1);
  });

  it('lets the care team acknowledge, snooze and resolve, and refuses invalid changes', async () => {
    const [patient] = patients;
    const [alert] = await activeAlerts(patient.id);
    const post = (path: string, body?: object) =>
      request(app.getHttpServer()).post(`/alerts/${alert.id}/${path}`).set(auth(coordinatorToken)).send(body);

    const ack = await post('acknowledge');
    expect(ack.status).toBe(200);
    expect(ack.body).toMatchObject({ status: AlertStatus.ACKNOWLEDGED });
    expect((await post('acknowledge')).status).toBe(409);

    expect((await post('snooze', { minutes: 1 })).status).toBe(400); // below the minimum
    const snooze = await post('snooze', { minutes: 60 });
    expect(snooze.status).toBe(200);
    expect(snooze.body.status).toBe(AlertStatus.SNOOZED);
    expect(new Date(snooze.body.snoozedUntil).getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);

    const resolve = await post('resolve');
    expect(resolve.status).toBe(200);
    expect(resolve.body.status).toBe(AlertStatus.RESOLVED);
    expect((await post('resolve')).status).toBe(409);

    // Every action is in the audit log.
    const audited = await prisma.auditLog.findMany({ where: { entity: 'Alert', entityId: alert.id } });
    expect(audited.map((a) => (a.metadata as { action: string }).action).sort()).toEqual([
      'acknowledge',
      'resolve',
      'snooze',
    ]);
  });

  it('respects the cooldown after an alert was resolved', async () => {
    const [patient] = patients;
    expect(await score(patient.id, RiskTier.HIGH)).toBeNull();
    expect(await activeAlerts(patient.id)).toHaveLength(0);
  });

  it('escalates MEDIUM to HIGH: closes the MEDIUM alert and opens a HIGH one', async () => {
    const [, patient] = patients;
    const medium = await score(patient.id, RiskTier.MEDIUM);
    expect(medium?.created.tier).toBe(RiskTier.MEDIUM);

    const high = await score(patient.id, RiskTier.HIGH);
    expect(high?.escalatedFrom?.id).toBe(medium!.created.id);
    expect(high?.escalatedFrom?.status).toBe(AlertStatus.RESOLVED);

    const active = await activeAlerts(patient.id);
    expect(active.map((a) => a.tier)).toEqual([RiskTier.HIGH]);
  });

  it('sends MEDIUM alerts once, in the digest', async () => {
    const [, , patient] = patients;
    const medium = await score(patient.id, RiskTier.MEDIUM);
    sendMail.mockClear();

    expect(await notifier.sendDigest()).toBeGreaterThanOrEqual(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].text).toContain(medium!.created.id);
    expect(sendMail.mock.calls[0][0].text).not.toContain(patient.name);

    // Already sent: the next digest has nothing new.
    expect(await notifier.sendDigest()).toBe(0);
  });

  it('lists active alerts, HIGH first, and checks auth', async () => {
    const list = await request(app.getHttpServer())
      .get('/alerts')
      .query({ view: 'active', patientId: patients[1].id })
      .set(auth(doctorToken));
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({ tier: RiskTier.HIGH, patient: expect.objectContaining({ id: patients[1].id }) }),
    ]);

    const noToken = await request(app.getHttpServer()).get('/alerts/stream');
    const digestAsDoctor = await request(app.getHttpServer()).post('/alerts/digest/send').set(auth(doctorToken));
    const unknown = await request(app.getHttpServer())
      .post('/alerts/00000000-0000-4000-8000-000000000000/resolve')
      .set(auth(doctorToken));

    expect(noToken.status).toBe(401);
    expect(digestAsDoctor.status).toBe(403);
    expect(unknown.status).toBe(404);
  });
});

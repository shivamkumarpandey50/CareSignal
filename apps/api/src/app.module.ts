import { BullModule } from '@nestjs/bullmq';
import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware';
import { type Env, validateEnv } from './config/env.schema';
import { HealthController } from './health/health.controller';
import { AlertsModule } from './modules/alerts/alerts.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { EncountersModule } from './modules/encounters/encounters.module';
import { FhirModule } from './modules/fhir/fhir.module';
import { NotesModule } from './modules/notes/notes.module';
import { PatientsModule } from './modules/patients/patients.module';
import { RiskModule } from './modules/risk/risk.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // apps/api/.env first (optional), then the shared root .env. Real env vars (Docker) always win.
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
    }),
    // Limits are set per route with @Throttle (login now, the assistant in M6).
    // In-memory counters are fine for one api instance; with several, store them in Redis.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        // maxRetriesPerRequest: null is required by BullMQ workers (they block on Redis waiting for jobs).
        connection: { url: config.get('REDIS_URL', { infer: true }), maxRetriesPerRequest: null },
      }),
    }),
    PrismaModule,
    AuditModule,
    AuthModule,
    UsersModule,
    PatientsModule,
    EncountersModule,
    NotesModule,
    RiskModule,
    AlertsModule,
    AssistantModule,
    FhirModule,
  ],
  controllers: [HealthController],
  providers: [
    // Guards run in this order: first "who are you?" (401), then "are you allowed?" (403).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestLoggerMiddleware).forRoutes('*path');
  }
}

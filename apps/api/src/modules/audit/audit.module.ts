import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditReadInterceptor } from './audit-read.interceptor';
import { AuditService } from './audit.service';

// Global: every feature module that changes data needs AuditService.
@Global()
@Module({
  providers: [AuditService, { provide: APP_INTERCEPTOR, useClass: AuditReadInterceptor }],
  exports: [AuditService],
})
export class AuditModule {}

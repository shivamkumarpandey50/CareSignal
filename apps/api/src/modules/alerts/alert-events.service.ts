import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import type { AlertStatus, RiskTier } from '../../generated/prisma/enums';

/**
 * What is pushed to browsers. Only ids and alert fields: no patient name or MRN.
 * The dashboard loads patient details through the normal (audited) API.
 */
export interface AlertEventPayload {
  id: string;
  patientId: string;
  tier: RiskTier;
  reason: string;
  message: string;
  status: AlertStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface AlertEvent {
  type: 'alert.created' | 'alert.updated';
  alert: AlertEventPayload;
}

/**
 * An in-memory event bus for Server-Sent Events: services publish, every open SSE
 * connection receives. This works for ONE api process. With several api instances an
 * event must reach all of them, so publish through Redis pub/sub instead of a Subject.
 */
@Injectable()
export class AlertEventsService implements OnModuleDestroy {
  private readonly events = new Subject<AlertEvent>();

  publish(type: AlertEvent['type'], alert: AlertEventPayload): void {
    const { id, patientId, tier, reason, message, status, createdAt, updatedAt } = alert;
    this.events.next({ type, alert: { id, patientId, tier, reason, message, status, createdAt, updatedAt } });
  }

  stream(): Observable<AlertEvent> {
    return this.events.asObservable();
  }

  onModuleDestroy(): void {
    this.events.complete(); // closes open SSE connections on shutdown
  }
}

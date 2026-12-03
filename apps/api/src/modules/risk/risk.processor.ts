import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { RISK_QUEUE, type RiskJobData } from './risk.constants';
import { RiskService } from './risk.service';

@Processor(RISK_QUEUE, { concurrency: 5 })
export class RiskProcessor extends WorkerHost {
  private readonly logger = new Logger(RiskProcessor.name);

  constructor(private readonly risk: RiskService) {
    super();
  }

  async process(job: Job<RiskJobData>) {
    const assessment = await this.risk.assess(job.data.patientId);
    this.logger.log(`Patient ${job.data.patientId} scored ${assessment.score} (${assessment.tier})`);
    // M5: alerts are created here from the new assessment.
    return { assessmentId: assessment.id, score: assessment.score, tier: assessment.tier };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<RiskJobData> | undefined, error: Error) {
    this.logger.error(`Risk job for patient ${job?.data.patientId} failed: ${error.message}`);
  }
}

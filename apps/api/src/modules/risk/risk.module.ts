import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PatientsModule } from '../patients/patients.module';
import { RISK_QUEUE } from './risk.constants';
import { RiskController } from './risk.controller';
import { RiskProcessor } from './risk.processor';
import { RiskService } from './risk.service';

@Module({
  imports: [BullModule.registerQueue({ name: RISK_QUEUE }), PatientsModule],
  controllers: [RiskController],
  providers: [RiskService, RiskProcessor],
  exports: [RiskService],
})
export class RiskModule {}

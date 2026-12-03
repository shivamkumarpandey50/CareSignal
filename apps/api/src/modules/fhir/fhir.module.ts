import { Module } from '@nestjs/common';
import { RiskModule } from '../risk/risk.module';
import { FhirController } from './fhir.controller';
import { FhirService } from './fhir.service';

@Module({
  imports: [RiskModule],
  controllers: [FhirController],
  providers: [FhirService],
})
export class FhirModule {}

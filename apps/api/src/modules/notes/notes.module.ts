import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { MaskingModule } from '../masking/masking.module';
import { PatientsModule } from '../patients/patients.module';
import { RiskModule } from '../risk/risk.module';
import { NotePipelineService } from './note-pipeline.service';
import { NOTES_QUEUE } from './notes.constants';
import { NotesController } from './notes.controller';
import { NotesProcessor } from './notes.processor';
import { NotesRecoveryService } from './notes-recovery.service';
import { NotesService } from './notes.service';

@Module({
  imports: [BullModule.registerQueue({ name: NOTES_QUEUE }), PatientsModule, MaskingModule, LlmModule, RiskModule],
  controllers: [NotesController],
  providers: [NotesService, NotePipelineService, NotesProcessor, NotesRecoveryService],
  exports: [NotesService],
})
export class NotesModule {}

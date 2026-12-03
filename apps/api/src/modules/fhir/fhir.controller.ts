import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserThrottlerGuard } from '../../common/guards/user-throttler.guard';
import type { AuthUser } from '../../common/types/auth-user';
import { Role } from '../../generated/prisma/enums';
import { FhirService } from './fhir.service';
import { buildSampleBundle } from './sample-bundle';

@Controller('fhir')
export class FhirController {
  constructor(private readonly fhir: FhirService) {}

  /**
   * Imports a FHIR R4 Bundle (Patient, Condition, Encounter, Observation) and returns a report.
   * The body is typed `unknown` on purpose: the class-validator DTO pipe skips it, and Zod checks it
   * in the service, because FHIR is deeply nested and full of fields we must accept but ignore.
   * ADMIN and COORDINATOR only (the people who load data); 5 imports per minute per user.
   */
  @Post('import')
  @Roles(Role.ADMIN, Role.COORDINATOR)
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK) // returns a report; it may create nothing on a re-import
  import(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.fhir.import(body, user);
  }

  /** A synthetic bundle with dates relative to now, for the demo and for trying the import. */
  @Get('sample-bundle')
  @Roles(Role.ADMIN, Role.COORDINATOR)
  sampleBundle() {
    return buildSampleBundle();
  }
}

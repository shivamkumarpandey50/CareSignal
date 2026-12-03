import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { NoteStatus } from '../../../generated/prisma/enums';

/** GET /notes?patientId=&status=NEEDS_REVIEW&page=1 */
export class ListNotesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @IsOptional()
  @IsEnum(NoteStatus)
  status?: NoteStatus;
}

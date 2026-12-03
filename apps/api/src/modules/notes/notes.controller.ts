import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { Role } from '../../generated/prisma/enums';
import { AuditRead } from '../audit/audit-read.decorator';
import { CreateNoteDto, UploadNoteDto } from './dto/create-note.dto';
import { ListNotesQueryDto } from './dto/list-notes.query';
import { textFromUpload, type UploadedNoteFile } from './note-text';
import { MAX_UPLOAD_BYTES } from './notes.constants';
import { NotesService } from './notes.service';

@Controller('notes')
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  /** 202 Accepted: "we have it and will process it", not "it is done". Poll statusUrl. */
  @Post()
  @Roles(Role.ADMIN, Role.COORDINATOR)
  @HttpCode(HttpStatus.ACCEPTED)
  create(@Body() dto: CreateNoteDto, @CurrentUser() user: AuthUser) {
    return this.notes.submit(dto, user);
  }

  @Post('upload')
  @Roles(Role.ADMIN, Role.COORDINATOR)
  @HttpCode(HttpStatus.ACCEPTED)
  // Files above the limit are rejected by multer with 413 before they are fully read.
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async upload(
    @UploadedFile() file: UploadedNoteFile | undefined,
    @Body() dto: UploadNoteDto,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) throw new BadRequestException('Attach the note as a "file" field (.txt or .pdf)');
    const text = await textFromUpload(file);
    return this.notes.submit({ ...dto, text }, user);
  }

  @Get()
  @AuditRead({ entity: 'ClinicalNote', from: 'response', view: 'note-list' })
  list(@Query() query: ListNotesQueryDto) {
    return this.notes.list(query);
  }

  /** Full note: raw text, status and the extracted data. */
  @Get(':id')
  @AuditRead({ entity: 'ClinicalNote', from: 'param', param: 'id', view: 'note-detail' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.notes.findOne(id);
  }

  @Post(':id/reprocess')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.ACCEPTED)
  reprocess(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.notes.reprocess(id, user);
  }
}

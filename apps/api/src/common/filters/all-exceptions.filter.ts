import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { STATUS_CODES } from 'node:http';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client';
import type { AppRequest } from '../types/auth-user';

/** The one error shape every endpoint returns. The web app only has to handle this. */
export interface ErrorResponse {
  statusCode: number;
  error: string; // e.g. "Not Found"
  message: string | string[]; // an array for validation errors, one entry per problem
  path: string;
  timestamp: string;
  requestId?: string; // matches the X-Request-Id header and the request log line
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<AppRequest>();
    const response = ctx.getResponse<Response>();

    const { statusCode, message } = toStatusAndMessage(exception);

    if (statusCode >= 500) {
      // Full details go to the server log only. The client gets a generic message,
      // so stack traces and SQL never leak out of the API.
      this.logger.error(
        `${request.method} ${request.path} failed (requestId=${request.requestId ?? '-'})`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const body: ErrorResponse = {
      statusCode,
      error: STATUS_CODES[statusCode] ?? 'Error',
      message,
      path: request.path,
      timestamp: new Date().toISOString(),
      requestId: request.requestId,
    };
    response.status(statusCode).json(body);
  }
}

export function toStatusAndMessage(exception: unknown): { statusCode: number; message: string | string[] } {
  if (exception instanceof HttpException) {
    const res = exception.getResponse();
    // ValidationPipe and most Nest exceptions return { message: string | string[] }.
    const message =
      typeof res === 'object' && res !== null && 'message' in res
        ? (res as { message: string | string[] }).message
        : exception.message;
    return { statusCode: exception.getStatus(), message };
  }

  // Database errors we expect and can explain to the client.
  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    switch (exception.code) {
      case 'P2002': // unique constraint
        return { statusCode: HttpStatus.CONFLICT, message: 'A record with these values already exists' };
      case 'P2025': // record to update/delete not found
        return { statusCode: HttpStatus.NOT_FOUND, message: 'Record not found' };
      case 'P2003': // foreign key: referenced row does not exist
        return { statusCode: HttpStatus.BAD_REQUEST, message: 'A related record does not exist' };
    }
  }

  return { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Internal server error' };
}

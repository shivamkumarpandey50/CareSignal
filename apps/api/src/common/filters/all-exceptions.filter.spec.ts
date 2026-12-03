import { BadRequestException, HttpStatus, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { toStatusAndMessage } from './all-exceptions.filter';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('db error', { code, clientVersion: 'test' });

describe('toStatusAndMessage', () => {
  it('keeps the status and message of Nest HTTP exceptions', () => {
    expect(toStatusAndMessage(new NotFoundException('Patient not found'))).toEqual({
      statusCode: 404,
      message: 'Patient not found',
    });
  });

  it('keeps the list of validation messages from ValidationPipe', () => {
    const error = new BadRequestException(['age must be an integer', 'sex must be one of: MALE, FEMALE, OTHER']);
    expect(toStatusAndMessage(error)).toEqual({
      statusCode: 400,
      message: ['age must be an integer', 'sex must be one of: MALE, FEMALE, OTHER'],
    });
  });

  it.each([
    ['P2002', HttpStatus.CONFLICT],
    ['P2025', HttpStatus.NOT_FOUND],
    ['P2003', HttpStatus.BAD_REQUEST],
  ])('maps Prisma error %s to HTTP %d', (code, status) => {
    expect(toStatusAndMessage(prismaError(code)).statusCode).toBe(status);
  });

  it('hides the details of unexpected errors behind a generic 500', () => {
    const result = toStatusAndMessage(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    expect(result).toEqual({ statusCode: 500, message: 'Internal server error' });
  });

  it('treats an unknown Prisma error code as a 500', () => {
    expect(toStatusAndMessage(prismaError('P1001')).statusCode).toBe(500);
  });
});

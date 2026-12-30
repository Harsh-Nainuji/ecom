import { NextResponse } from 'next/server.js';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly exposeMessage: boolean;

  constructor(code: string, message: string, statusCode = 400, exposeMessage = true) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.exposeMessage = exposeMessage;
  }
}

export const Errors = {
  unauthorized: (msg = 'Authentication required') => new AppError('UNAUTHORIZED', msg, 401),
  forbidden: (msg = 'Access denied') => new AppError('FORBIDDEN', msg, 403),
  notFound: (msg = 'Resource not found') => new AppError('NOT_FOUND', msg, 404),
  conflict: (msg = 'Resource conflict') => new AppError('CONFLICT', msg, 409),
  badRequest: (msg = 'Invalid request') => new AppError('BAD_REQUEST', msg, 400),
  unavailable: (msg = 'Service unavailable') => new AppError('SERVICE_UNAVAILABLE', msg, 503),
  badGateway: (msg = 'Upstream gateway error') => new AppError('BAD_GATEWAY', msg, 502),
  internal: (msg = 'Internal server error') => new AppError('INTERNAL_ERROR', msg, 500, false),
};

export function toErrorResponse(err: unknown, headers?: Record<string, string>) {
  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: err.exposeMessage ? err.message : 'An internal error occurred. Please try again.',
        code: err.code,
      },
      { status: err.statusCode, headers }
    );
  }

  console.error('[API Error]', err instanceof Error ? err.message : 'Unknown error');
  return NextResponse.json(
    { error: 'An internal error occurred. Please try again.', code: 'INTERNAL_ERROR' },
    { status: 500, headers }
  );
}

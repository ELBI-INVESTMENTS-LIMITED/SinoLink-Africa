import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppError } from './app-error';

const CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'UNPROCESSABLE',
  429: 'RATE_LIMITED',
};

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    status: number;
    details: { field?: string; issue: string }[];
    correlation_id: string;
    retryable: boolean;
  };
}

export function buildEnvelope(exception: unknown, correlationId: string): ErrorEnvelope {
  if (exception instanceof AppError) {
    return {
      error: {
        code: exception.code,
        message: exception.message,
        status: exception.getStatus(),
        details: exception.details,
        correlation_id: correlationId,
        retryable: exception.retryable,
      },
    };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const body = exception.getResponse();
    const raw = typeof body === 'object' ? (body as { message?: string | string[] }).message : body;
    // class-validator reports an array of messages: surface them as details.
    if (Array.isArray(raw)) {
      return {
        error: {
          code: 'VALIDATION_FAILED',
          message: 'The request is invalid.',
          status,
          details: raw.map((issue) => ({ issue })),
          correlation_id: correlationId,
          retryable: false,
        },
      };
    }
    return {
      error: {
        code: CODES[status] ?? 'ERROR',
        message: typeof raw === 'string' ? raw : exception.message,
        status,
        details: [],
        correlation_id: correlationId,
        retryable: status === 429 || status === 502 || status === 503 || status === 504,
      },
    };
  }
  // Unexpected: never leak internals to the client.
  return {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      details: [],
      correlation_id: correlationId,
      retryable: false,
    },
  };
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { correlationId?: string }>();
    const res = http.getResponse<Response>();
    const envelope = buildEnvelope(exception, req.correlationId ?? 'unknown');
    if (envelope.error.status >= 500) {
      this.log.error(`${req.method} ${req.url} [${envelope.error.correlation_id}]`, (exception as Error)?.stack);
    }
    res.status(envelope.error.status).json(envelope);
  }
}

import { HttpException } from '@nestjs/common';

// Domain error with a stable machine-readable code (SDD 6.4).
export class AppError extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    status: number,
    public readonly details: { field?: string; issue: string }[] = [],
    public readonly retryable = false,
  ) {
    super(message, status);
  }
}

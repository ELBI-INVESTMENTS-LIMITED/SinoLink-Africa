import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

// Reuses a well-formed inbound X-Request-ID, otherwise issues one; echoed on the response.
export function correlationMiddleware(req: Request & { correlationId?: string }, res: Response, next: NextFunction) {
  const inbound = req.header('x-request-id');
  req.correlationId = inbound && /^[\w-]{8,64}$/.test(inbound) ? inbound : randomUUID();
  res.setHeader('X-Request-ID', req.correlationId);
  next();
}

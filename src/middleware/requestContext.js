import crypto from 'node:crypto';
import { logger } from '../lib/logger.js';

/**
 * Attaches a stable requestId (honoring incoming X-Request-Id from Nginx/clients)
 * and a request-scoped Pino child logger so every log line is traceable.
 */
export function requestContext(req, res, next) {
  const requestId = req.get('x-request-id') || crypto.randomUUID();
  req.id = requestId;
  req.log = logger.child({
    requestId,
    method: req.method,
    path: req.originalUrl,
  });
  res.setHeader('X-Request-Id', requestId);
  next();
}


import crypto from 'node:crypto';
import { logger } from '../lib/logger.js';

/**
 * Attaches a stable requestId (honoring incoming X-Request-Id from Nginx/clients),
 * logs request completion with durationMs, and records HTTP metrics.
 */
export function createRequestContext(metrics = null) {
  const instanceId = process.env.INSTANCE_ID || crypto.randomUUID().slice(0, 8);

  return function requestContext(req, res, next) {
    const startNs = process.hrtime.bigint();
    const requestId = req.get('x-request-id') || crypto.randomUUID();
    req.id = requestId;
    req.log = logger.child({
      requestId,
      instanceId,
      method: req.method,
      path: req.originalUrl,
    });

    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Instance-Id', instanceId);

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      metrics?.observeRequest({ statusCode: res.statusCode, durationMs });

      req.log.info(
        {
          statusCode: res.statusCode,
          durationMs: Number(durationMs.toFixed(2)),
          userId: req.user?.id,
        },
        'Request completed'
      );
    });

    next();
  };
}

export const requestContext = createRequestContext();

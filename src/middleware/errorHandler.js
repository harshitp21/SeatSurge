import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
      requestId: req.id,
    },
  });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  const log = req.log || logger;

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        requestId: req.id,
      },
    });
  }

  // Fallback mapping for PostgreSQL integrity constraint errors if not caught upstream.
  if (err?.code === '23505') {
    return res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: 'Resource already exists or conflicts with an existing record',
        requestId: req.id,
      },
    });
  }

  if (err?.code === '23503' || err?.code === '22P02') {
    return res.status(400).json({
      error: {
        code: 'BAD_REQUEST',
        message: 'Invalid reference or identifier format',
        requestId: req.id,
      },
    });
  }

  log.error({ err }, 'Unhandled request error');

  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
      requestId: req.id,
    },
  });
}


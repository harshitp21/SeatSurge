import crypto from 'node:crypto';
import { ConflictError, ValidationError } from '../lib/errors.js';
import { redisKeys } from '../lib/redisKeys.js';

const IDEMPOTENCY_TTL_SECONDS = 86400;

function hashPayload(body) {
  return crypto.createHash('sha256').update(JSON.stringify(body || {})).digest('hex');
}

/**
 * Enforces Idempotency-Key semantics on checkout requests:
 * - Missing header -> 400
 * - Same key currently PROCESSING -> 409
 * - Same key COMPLETED with same payload -> replays exact saved response
 * - Same key COMPLETED with different payload -> 409
 */
export function requireIdempotency(redis, ttlSeconds = IDEMPOTENCY_TTL_SECONDS) {
  return async (req, res, next) => {
    const key = req.get('idempotency-key')?.trim();
    if (!key) {
      return next(new ValidationError('Idempotency-Key header is required'));
    }
    if (key.length > 128) {
      return next(new ValidationError('Idempotency-Key must be at most 128 characters'));
    }

    req.idempotencyKey = key;
    const redisKey = redisKeys.idempotency(req.user.id, key);
    const requestHash = hashPayload(req.body);

    const processingRecord = JSON.stringify({
      status: 'PROCESSING',
      requestHash,
    });

    const lockAcquired = await redis.set(redisKey, processingRecord, 'EX', ttlSeconds, 'NX');
    if (lockAcquired !== 'OK') {
      const existingRaw = await redis.get(redisKey);
      if (existingRaw) {
        const existing = JSON.parse(existingRaw);
        if (existing.status === 'PROCESSING') {
          return next(
            new ConflictError('A request with this Idempotency-Key is already in progress')
          );
        }
        if (existing.requestHash !== requestHash) {
          return next(
            new ConflictError('Idempotency-Key cannot be reused with a different request payload')
          );
        }
        return res.status(existing.statusCode).json(existing.body);
      }

      return next(new ConflictError('Idempotency conflict, please retry'));
    }

    let finalized = false;
    const originalJson = res.json.bind(res);

    res.json = (body) => {
      finalized = true;
      const statusCode = res.statusCode || 200;

      if (statusCode >= 500) {
        redis.del(redisKey).catch(() => {});
      } else {
        const completedRecord = JSON.stringify({
          status: 'COMPLETED',
          requestHash,
          statusCode,
          body,
        });
        redis.set(redisKey, completedRecord, 'EX', ttlSeconds).catch(() => {});
      }

      return originalJson(body);
    };

    res.on('close', () => {
      if (!finalized && !res.writableEnded) {
        redis.del(redisKey).catch(() => {});
      }
    });

    return next();
  };
}

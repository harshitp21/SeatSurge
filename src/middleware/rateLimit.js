import crypto from 'node:crypto';
import { SLIDING_WINDOW_RATE_LIMIT_LUA } from '../lib/luaScripts.js';
import { logger } from '../lib/logger.js';
import { redisKeys } from '../lib/redisKeys.js';

/**
 * Redis Lua sliding-window rate limiter supporting both per-IP and per-user limits.
 * Returns HTTP 429 with Retry-After when either bucket is exceeded.
 */
export function createRateLimiter({
  redis,
  bucket,
  windowMs = 60000,
  ipLimit = null,
  userLimit = null,
  enabled = true,
}) {
  return async (req, res, next) => {
    if (!enabled || !redis) {
      return next();
    }

    const checks = [];
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    if (ipLimit) {
      checks.push({
        key: redisKeys.rateLimitIp(bucket, clientIp),
        limit: ipLimit,
        scope: 'ip',
      });
    }
    if (userLimit && req.user?.id) {
      checks.push({
        key: redisKeys.rateLimitUser(bucket, req.user.id),
        limit: userLimit,
        scope: 'user',
      });
    }

    if (checks.length === 0) {
      return next();
    }

    const nowMs = Date.now();
    try {
      let minRemaining = Infinity;
      let activeLimit = checks[0].limit;

      for (const check of checks) {
        const member = `${nowMs}:${crypto.randomUUID()}`;
        const [allowed, currentCount, retryAfterMs] = await redis.eval(
          SLIDING_WINDOW_RATE_LIMIT_LUA,
          1,
          check.key,
          String(nowMs),
          String(windowMs),
          String(check.limit),
          member
        );

        if (Number(allowed) !== 1) {
          const retryAfterSeconds = Math.max(1, Math.ceil(Number(retryAfterMs) / 1000));
          res.setHeader('Retry-After', String(retryAfterSeconds));
          res.setHeader('X-RateLimit-Limit', String(check.limit));
          res.setHeader('X-RateLimit-Remaining', '0');

          return res.status(429).json({
            error: {
              code: 'RATE_LIMITED',
              message: `Rate limit exceeded (${check.scope}). Try again in ${retryAfterSeconds}s.`,
              retryAfterSeconds,
              requestId: req.id,
            },
          });
        }

        const remaining = Math.max(0, check.limit - Number(currentCount));
        if (remaining < minRemaining) {
          minRemaining = remaining;
          activeLimit = check.limit;
        }
      }

      res.setHeader('X-RateLimit-Limit', String(activeLimit));
      res.setHeader('X-RateLimit-Remaining', String(minRemaining));
      return next();
    } catch (err) {
      logger.warn({ err, bucket }, 'Rate limiter Redis error, allowing request');
      return next();
    }
  };
}

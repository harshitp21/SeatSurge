import crypto from 'node:crypto';
import { ForbiddenError, NotFoundError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { redisKeys } from '../lib/redisKeys.js';

export class WaitingRoomService {
  constructor({ showRepository, redis }) {
    this.showRepository = showRepository;
    this.redis = redis;
    this.loopTimer = null;
  }

  async configureWaitingRoom({ showId, enabled, admitPerSecond = 20, tokenTtlSeconds = 120 }) {
    const show = await this.showRepository.findById(showId);
    if (!show) {
      throw new NotFoundError('Show not found');
    }

    const enabledKey = redisKeys.waitingRoomEnabled(showId);
    const activeSetKey = redisKeys.waitingRoomActiveShows();

    if (enabled) {
      const config = { enabled: true, admitPerSecond, tokenTtlSeconds };
      await this.redis.set(enabledKey, JSON.stringify(config));
      await this.redis.sadd(activeSetKey, showId);
      return { showId, ...config };
    }

    await this.redis.del(enabledKey);
    await this.redis.srem(activeSetKey, showId);
    return { showId, enabled: false };
  }

  async getConfig(showId) {
    const raw = await this.redis.get(redisKeys.waitingRoomEnabled(showId));
    if (!raw) return null;
    return JSON.parse(raw);
  }

  async joinQueue({ showId, userId }) {
    const show = await this.showRepository.findById(showId);
    if (!show) {
      throw new NotFoundError('Show not found');
    }

    const tokenKey = redisKeys.waitingRoomToken(showId, userId);
    const existingToken = await this.redis.get(tokenKey);
    if (existingToken) {
      const ttl = await this.redis.ttl(tokenKey);
      return {
        status: 'ADMITTED',
        showId,
        admissionToken: existingToken,
        expiresInSeconds: ttl,
      };
    }

    const queueKey = redisKeys.waitingRoomQueue(showId);
    // NX ensures re-joining keeps the user's original FIFO timestamp score.
    await this.redis.zadd(queueKey, 'NX', Date.now(), userId);

    const [rank, queueSize] = await Promise.all([
      this.redis.zrank(queueKey, userId),
      this.redis.zcard(queueKey),
    ]);

    return {
      status: 'QUEUED',
      showId,
      position: rank !== null ? rank + 1 : 1,
      queueSize,
    };
  }

  async getStatus({ showId, userId }) {
    const tokenKey = redisKeys.waitingRoomToken(showId, userId);
    const admissionToken = await this.redis.get(tokenKey);
    if (admissionToken) {
      const ttl = await this.redis.ttl(tokenKey);
      return {
        status: 'ADMITTED',
        showId,
        admissionToken,
        expiresInSeconds: ttl,
      };
    }

    const queueKey = redisKeys.waitingRoomQueue(showId);
    const [rank, queueSize] = await Promise.all([
      this.redis.zrank(queueKey, userId),
      this.redis.zcard(queueKey),
    ]);

    if (rank !== null) {
      return {
        status: 'QUEUED',
        showId,
        position: rank + 1,
        queueSize,
      };
    }

    const config = await this.getConfig(showId);
    if (!config) {
      return {
        status: 'BYPASS',
        showId,
        waitingRoomEnabled: false,
      };
    }

    return {
      status: 'NOT_IN_QUEUE',
      showId,
      waitingRoomEnabled: true,
    };
  }

  /**
   * Pops up to `count` earliest users from the show's sorted set and grants
   * each a short-lived admission token in Redis.
   */
  async admitBatch(showId, countOverride = null) {
    const config = await this.getConfig(showId);
    if (!config || !config.enabled) return [];

    const count = countOverride ?? config.admitPerSecond;
    const queueKey = redisKeys.waitingRoomQueue(showId);
    const popped = await this.redis.zpopmin(queueKey, count);

    const admitted = [];
    // ZPOPMIN returns [member1, score1, member2, score2, ...]
    for (let i = 0; i < popped.length; i += 2) {
      const userId = popped[i];
      const token = crypto.randomUUID();
      await this.redis.set(
        redisKeys.waitingRoomToken(showId, userId),
        token,
        'EX',
        config.tokenTtlSeconds
      );
      admitted.push({ userId, admissionToken: token });
    }

    return admitted;
  }

  async processAllActiveQueues() {
    const showIds = await this.redis.smembers(redisKeys.waitingRoomActiveShows());
    for (const showId of showIds) {
      await this.admitBatch(showId);
    }
  }

  startAdmissionLoop(intervalMs = 1000) {
    if (this.loopTimer) return;
    this.loopTimer = setInterval(() => {
      this.processAllActiveQueues().catch((err) => {
        logger.error({ err }, 'Waiting room admission loop error');
      });
    }, intervalMs);
    this.loopTimer.unref();
  }

  stopAdmissionLoop() {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  /**
   * Called by HoldService.createHold before locking seats.
   * No-ops if waiting room is not enabled for the show.
   */
  async assertCanHold({ showId, userId, admissionToken }) {
    const config = await this.getConfig(showId);
    if (!config || !config.enabled) {
      return;
    }

    if (!admissionToken) {
      throw new ForbiddenError('Waiting room is active: valid admission token required');
    }

    const storedToken = await this.redis.get(redisKeys.waitingRoomToken(showId, userId));
    if (!storedToken || storedToken !== admissionToken) {
      throw new ForbiddenError('Invalid or expired waiting room admission token');
    }
  }
}

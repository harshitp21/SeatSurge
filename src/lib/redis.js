import Redis from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let singletonRedis = null;

/**
 * Creates a configured ioredis client.
 * lazyConnect avoids opening sockets just by importing modules in unit tests.
 */
export function createRedisClient(overrides = {}) {
  const options = {
    commandTimeout: env.REDIS_COMMAND_TIMEOUT_MS,
    maxRetriesPerRequest: 2,
    lazyConnect: true,
    ...overrides,
  };
  if (options.commandTimeout === undefined) {
    delete options.commandTimeout;
  }

  const client = new Redis(env.REDIS_URL, options);

  client.on('error', (err) => {
    logger.error({ err }, 'Redis client error');
  });

  return client;
}

export function getRedis() {
  if (!singletonRedis) {
    singletonRedis = createRedisClient();
  }
  return singletonRedis;
}

export async function closeRedis() {
  if (singletonRedis && singletonRedis.status !== 'end') {
    await singletonRedis.quit().catch(() => singletonRedis.disconnect());
  }
}

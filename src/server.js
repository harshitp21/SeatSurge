import { env } from './config/env.js';
import { createApp } from './app.js';
import { logger } from './lib/logger.js';
import { closePool } from './lib/db.js';
import { closeRedis } from './lib/redis.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'SeatSurge API listening');
});

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down SeatSurge API');
  server.close(async () => {
    await Promise.all([closePool(), closeRedis()]);
    logger.info('Shutdown complete');
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));


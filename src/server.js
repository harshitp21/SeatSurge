import { env } from './config/env.js';
import { createApp } from './app.js';
import { logger } from './lib/logger.js';
import { closePool } from './lib/db.js';
import { closeRedis } from './lib/redis.js';
import { closeQueues } from './lib/queues.js';

let shuttingDown = false;

const app = createApp({
  isShuttingDown: () => shuttingDown,
});

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV, instanceId: process.env.INSTANCE_ID || 'local' },
    'SeatSurge API listening'
  );
});

// Keep Node's idle keep-alive sockets open longer than Nginx's upstream keepalive_timeout (30s)
// so Nginx closes idle pooled connections cleanly instead of hitting premature upstream closes.
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown initiated: draining in-flight requests');

  // Safety timeout so hanging keep-alive connections do not block container stop indefinitely.
  const forceTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  server.close(async () => {
    await Promise.all([closeQueues(), closePool(), closeRedis()]);
    clearTimeout(forceTimer);
    logger.info('Graceful shutdown complete');
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

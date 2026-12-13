import { Queue } from 'bullmq';
import { createRedisClient } from './redis.js';

export const QUEUE_NAMES = Object.freeze({
  PAYMENT: 'payment-queue',
  PAYMENT_DLQ: 'payment-dlq',
  EMAIL: 'email-queue',
});

let bullConnection = null;
let queues = null;

export function getBullConnection() {
  if (!bullConnection) {
    // BullMQ uses blocking commands (BZPOPMIN/BLMOVE), so it requires
    // maxRetriesPerRequest: null and must omit short commandTimeout.
    bullConnection = createRedisClient({
      maxRetriesPerRequest: null,
      commandTimeout: undefined,
    });
  }
  return bullConnection;
}

export function getQueues() {
  if (!queues) {
    const connection = getBullConnection();
    queues = {
      paymentQueue: new Queue(QUEUE_NAMES.PAYMENT, { connection }),
      paymentDlq: new Queue(QUEUE_NAMES.PAYMENT_DLQ, { connection }),
      emailQueue: new Queue(QUEUE_NAMES.EMAIL, { connection }),
    };
  }
  return queues;
}

export async function closeQueues() {
  if (queues) {
    await Promise.all([
      queues.paymentQueue.close(),
      queues.paymentDlq.close(),
      queues.emailQueue.close(),
    ]);
    queues = null;
  }
  if (bullConnection && bullConnection.status !== 'end') {
    await bullConnection.quit().catch(() => bullConnection.disconnect());
    bullConnection = null;
  }
}

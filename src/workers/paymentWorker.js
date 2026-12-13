import { Worker } from 'bullmq';
import { QUEUE_NAMES } from '../lib/queues.js';
import { logger } from '../lib/logger.js';

export function createPaymentWorker({ connection, paymentService, concurrency = 10 }) {
  const worker = new Worker(
    QUEUE_NAMES.PAYMENT,
    async (job) => {
      // BullMQ job.attemptsMade is 0-based during execution
      const attemptNumber = job.attemptsMade + 1;
      logger.info(
        { jobId: job.id, bookingId: job.data.bookingId, attemptNumber },
        'Processing payment job'
      );
      return paymentService.processPaymentJob(job.data, attemptNumber);
    },
    {
      connection,
      concurrency,
    }
  );

  worker.on('completed', (job, result) => {
    logger.info({ jobId: job.id, result }, 'Payment job completed');
  });

  worker.on('failed', (job, err) => {
    logger.warn(
      { jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message },
      'Payment job attempt failed'
    );
  });

  return worker;
}

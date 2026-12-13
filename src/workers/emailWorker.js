import { Worker } from 'bullmq';
import { QUEUE_NAMES } from '../lib/queues.js';
import { logger } from '../lib/logger.js';

export function createEmailWorker({ connection, concurrency = 5 }) {
  const worker = new Worker(
    QUEUE_NAMES.EMAIL,
    async (job) => {
      // Mocked email sender: decouples notification delivery from payment transaction latency.
      logger.info(
        {
          jobId: job.id,
          bookingId: job.data.bookingId,
          userId: job.data.userId,
          showId: job.data.showId,
          seatCount: job.data.seatCount,
          totalAmount: job.data.totalAmount,
        },
        'Confirmation email dispatched (mock)'
      );
      return { sent: true };
    },
    {
      connection,
      concurrency,
    }
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'Email job failed');
  });

  return worker;
}

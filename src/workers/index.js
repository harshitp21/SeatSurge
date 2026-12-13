import { closePool } from '../lib/db.js';
import { logger } from '../lib/logger.js';
import { closeQueues, getBullConnection, getQueues } from '../lib/queues.js';
import { closeRedis, getRedis } from '../lib/redis.js';
import { AuditRepository } from '../repositories/AuditRepository.js';
import { BookingRepository } from '../repositories/BookingRepository.js';
import { EventRepository } from '../repositories/EventRepository.js';
import { PaymentRepository } from '../repositories/PaymentRepository.js';
import { ShowRepository } from '../repositories/ShowRepository.js';
import { VenueRepository } from '../repositories/VenueRepository.js';
import { CatalogService } from '../services/CatalogService.js';
import { HoldService } from '../services/HoldService.js';
import { PaymentService } from '../services/PaymentService.js';
import { WaitingRoomService } from '../services/WaitingRoomService.js';
import { MockPaymentStrategy } from '../strategies/MockPaymentStrategy.js';
import { createDomainEventBus } from '../events/eventBus.js';
import { registerBookingListeners } from '../events/registerBookingListeners.js';
import { createPaymentWorker } from './paymentWorker.js';
import { createEmailWorker } from './emailWorker.js';

const redis = getRedis();
const connection = getBullConnection();
const { paymentDlq, emailQueue } = getQueues();

const bookingRepository = new BookingRepository();
const paymentRepository = new PaymentRepository();
const showRepository = new ShowRepository();
const venueRepository = new VenueRepository();
const eventRepository = new EventRepository();
const auditRepository = new AuditRepository();

const catalogService = new CatalogService({
  eventRepository,
  showRepository,
  venueRepository,
  bookingRepository,
  redis,
});

const holdService = new HoldService({
  showRepository,
  venueRepository,
  bookingRepository,
  redis,
});

const eventBus = createDomainEventBus();
registerBookingListeners(eventBus, { emailQueue, auditRepository });

const paymentStrategy = new MockPaymentStrategy({
  minDelayMs: Number(process.env.MOCK_PAYMENT_MIN_DELAY_MS ?? 15),
  maxDelayMs: Number(process.env.MOCK_PAYMENT_MAX_DELAY_MS ?? 60),
  failureRate: Number(process.env.MOCK_PAYMENT_FAILURE_RATE ?? 0.0),
  timeoutRate: Number(process.env.MOCK_PAYMENT_TIMEOUT_RATE ?? 0.0),
});

const paymentService = new PaymentService({
  bookingRepository,
  paymentRepository,
  holdService,
  catalogService,
  paymentStrategy,
  dlqQueue: paymentDlq,
  eventBus,
});

const paymentWorker = createPaymentWorker({ connection, paymentService });
const emailWorker = createEmailWorker({ connection });
const waitingRoomService = new WaitingRoomService({ showRepository, redis });
waitingRoomService.startAdmissionLoop(1000);

logger.info('SeatSurge BullMQ workers & waiting room admission loop started');

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down BullMQ workers');
  waitingRoomService.stopAdmissionLoop();
  await Promise.all([paymentWorker.close(), emailWorker.close()]);
  await Promise.all([closeQueues(), closePool(), closeRedis()]);
  logger.info('Workers shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

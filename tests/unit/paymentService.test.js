import crypto from 'node:crypto';
import { BOOKING_STATUS } from '../../src/config/constants.js';
import { createDomainEventBus } from '../../src/events/eventBus.js';
import { registerBookingListeners } from '../../src/events/registerBookingListeners.js';
import { PaymentService } from '../../src/services/PaymentService.js';
import { MockPaymentStrategy } from '../../src/strategies/MockPaymentStrategy.js';

function createState() {
  const bookingId = crypto.randomUUID();
  const showId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const seat = { id: crypto.randomUUID(), basePrice: 15000 };

  const bookings = new Map([
    [
      bookingId,
      {
        id: bookingId,
        userId,
        showId,
        status: BOOKING_STATUS.PENDING,
        totalAmount: 15000,
        idempotencyKey: 'idem-1',
      },
    ],
  ]);
  const payments = new Map();
  const dlqJobs = [];
  const emailJobs = [];
  const auditLogs = [];
  const releasedHolds = [];
  const invalidatedShows = [];

  return {
    bookingId,
    showId,
    userId,
    seat,
    bookings,
    payments,
    dlqJobs,
    emailJobs,
    auditLogs,
    releasedHolds,
    invalidatedShows,
    bookingRepository: {
      findById: async (id) => bookings.get(id) || null,
      confirmBookingTransaction: async ({ bookingId: bid, providerRef, attempts }) => {
        const current = bookings.get(bid);
        if (!current || current.status !== BOOKING_STATUS.PENDING) {
          return { applied: false, reason: 'ALREADY_PROCESSED' };
        }
        current.status = BOOKING_STATUS.CONFIRMED;
        payments.set(bid, { bookingId: bid, status: 'SUCCEEDED', providerRef, attempts });
        return { applied: true, booking: current };
      },
      markFailedTransaction: async ({ bookingId: bid, attempts, errorCode }) => {
        const current = bookings.get(bid);
        if (!current || current.status !== BOOKING_STATUS.PENDING) return null;
        current.status = BOOKING_STATUS.FAILED;
        payments.set(bid, { bookingId: bid, status: 'FAILED', providerRef: errorCode, attempts });
        return current;
      },
    },
    paymentRepository: {
      findByBookingId: async (bid) => payments.get(bid) || null,
      upsertAttempt: async ({ bookingId: bid, status, providerRef, attempts }) => {
        const record = { bookingId: bid, status, providerRef, attempts };
        payments.set(bid, record);
        return record;
      },
    },
    holdService: {
      releaseHoldSystem: async (payload) => {
        releasedHolds.push(payload);
      },
    },
    catalogService: {
      invalidateBookedSeats: async (sid) => {
        invalidatedShows.push(sid);
      },
    },
    dlqQueue: {
      add: async (name, data) => {
        dlqJobs.push({ name, data });
      },
    },
    emailQueue: {
      add: async (name, data) => {
        emailJobs.push({ name, data });
      },
    },
    auditRepository: {
      create: async (entry) => {
        auditLogs.push(entry);
      },
    },
  };
}

describe('PaymentService', () => {
  test('confirms booking, releases Redis lock, invalidates cache, emits email+audit, and is idempotent on replay', async () => {
    const state = createState();
    const eventBus = createDomainEventBus();
    registerBookingListeners(eventBus, {
      emailQueue: state.emailQueue,
      auditRepository: state.auditRepository,
    });

    let chargeCount = 0;
    const paymentStrategy = {
      charge: async (args) => {
        chargeCount += 1;
        return new MockPaymentStrategy({ minDelayMs: 0, maxDelayMs: 0, failureRate: 0, timeoutRate: 0 }).charge(args);
      },
    };

    const paymentService = new PaymentService({
      ...state,
      paymentStrategy,
      eventBus,
    });

    const jobData = {
      bookingId: state.bookingId,
      holdId: 'hold-1',
      userId: state.userId,
      showId: state.showId,
      seats: [state.seat],
      totalAmount: 15000,
      idempotencyKey: 'idem-1',
    };

    const firstResult = await paymentService.processPaymentJob(jobData, 1);
    expect(firstResult.status).toBe('CONFIRMED');
    expect(state.bookings.get(state.bookingId).status).toBe(BOOKING_STATUS.CONFIRMED);
    expect(state.releasedHolds).toHaveLength(1);
    expect(state.invalidatedShows).toEqual([state.showId]);

    // Allow microtasks from EventEmitter async listeners to settle
    await new Promise((r) => setTimeout(r, 10));
    expect(state.emailJobs).toHaveLength(1);
    expect(state.auditLogs).toHaveLength(1);

    // Replaying the same job must NOT charge again or create duplicate records
    const replayResult = await paymentService.processPaymentJob(jobData, 1);
    expect(replayResult.status).toBe('SKIPPED');
    expect(chargeCount).toBe(1);
    expect(state.emailJobs).toHaveLength(1);
  });

  test('retries transient failures and moves to DLQ + marks FAILED + releases seats on final attempt', async () => {
    const state = createState();
    const eventBus = createDomainEventBus();
    registerBookingListeners(eventBus, {
      emailQueue: state.emailQueue,
      auditRepository: state.auditRepository,
    });

    const failingStrategy = new MockPaymentStrategy({
      minDelayMs: 0,
      maxDelayMs: 0,
      failureRate: 1,
      timeoutRate: 0,
    });

    const paymentService = new PaymentService({
      ...state,
      paymentStrategy: failingStrategy,
      eventBus,
      maxAttempts: 3,
    });

    const jobData = {
      bookingId: state.bookingId,
      holdId: 'hold-1',
      userId: state.userId,
      showId: state.showId,
      seats: [state.seat],
      totalAmount: 15000,
      idempotencyKey: 'idem-1',
    };

    await expect(paymentService.processPaymentJob(jobData, 1)).rejects.toThrow();
    await expect(paymentService.processPaymentJob(jobData, 2)).rejects.toThrow();

    const finalResult = await paymentService.processPaymentJob(jobData, 3);
    expect(finalResult.status).toBe('FAILED');
    expect(state.bookings.get(state.bookingId).status).toBe(BOOKING_STATUS.FAILED);
    expect(state.dlqJobs).toHaveLength(1);
    expect(state.releasedHolds).toHaveLength(1);
  });
});

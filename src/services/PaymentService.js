import { BOOKING_STATUS } from '../config/constants.js';
import { DOMAIN_EVENTS } from '../events/eventBus.js';
import { logger } from '../lib/logger.js';
import { BookingStateMachine } from './BookingStateMachine.js';

export class PaymentService {
  constructor({
    bookingRepository,
    paymentRepository,
    holdService,
    catalogService,
    paymentStrategy,
    dlqQueue,
    eventBus,
    maxAttempts = 3,
    metrics = null,
  }) {
    this.bookingRepository = bookingRepository;
    this.paymentRepository = paymentRepository;
    this.holdService = holdService;
    this.catalogService = catalogService;
    this.paymentStrategy = paymentStrategy;
    this.dlqQueue = dlqQueue;
    this.eventBus = eventBus;
    this.maxAttempts = maxAttempts;
    this.metrics = metrics;
  }

  /**
   * Idempotently processes a payment job for a PENDING booking.
   * Re-running the same job never creates a second payment or double-books seats.
   */
  async processPaymentJob(jobData, attemptNumber = 1) {
    const { bookingId, holdId, userId, showId, seats, totalAmount, idempotencyKey } = jobData;

    const booking = await this.bookingRepository.findById(bookingId);
    if (!booking) {
      logger.warn({ bookingId }, 'Payment job skipped: booking not found');
      return { status: 'SKIPPED', reason: 'NOT_FOUND' };
    }

    if (booking.status !== BOOKING_STATUS.PENDING) {
      logger.info({ bookingId, status: booking.status }, 'Payment job skipped: already terminal');
      return { status: 'SKIPPED', reason: 'ALREADY_PROCESSED', bookingStatus: booking.status };
    }

    const existingPayment = await this.paymentRepository.findByBookingId(bookingId);
    if (existingPayment && existingPayment.status === 'SUCCEEDED') {
      logger.info({ bookingId }, 'Payment job skipped: payment already succeeded');
      return { status: 'SKIPPED', reason: 'PAYMENT_ALREADY_SUCCEEDED' };
    }

    BookingStateMachine.assertTransition(booking.status, BOOKING_STATUS.CONFIRMED);

    let chargeResult;
    try {
      chargeResult = await this.paymentStrategy.charge({
        bookingId,
        userId,
        amount: totalAmount,
        idempotencyKey,
      });
    } catch (err) {
      await this.paymentRepository.upsertAttempt({
        bookingId,
        status: 'PENDING',
        providerRef: err.code || 'PAYMENT_RETRY',
        attempts: attemptNumber,
      });

      if (attemptNumber >= this.maxAttempts) {
        await this.#handleFinalFailure(jobData, booking, attemptNumber, err);
        return { status: 'FAILED', bookingId, reason: err.message };
      }

      throw err;
    }

    try {
      const txResult = await this.bookingRepository.confirmBookingTransaction({
        bookingId,
        showId,
        seats,
        providerRef: chargeResult.providerRef,
        attempts: attemptNumber,
      });

      if (!txResult.applied) {
        return { status: 'SKIPPED', reason: txResult.reason };
      }

      await Promise.all([
        this.holdService.releaseHoldSystem({
          holdId,
          showId,
          seatIds: seats.map((s) => s.id),
        }),
        this.catalogService.invalidateBookedSeats(showId),
      ]);

      this.metrics?.incBookingsConfirmed();

      this.eventBus?.emit(DOMAIN_EVENTS.BOOKING_CONFIRMED, {
        bookingId,
        userId,
        showId,
        seats,
        totalAmount,
        providerRef: chargeResult.providerRef,
      });

      return { status: 'CONFIRMED', bookingId, providerRef: chargeResult.providerRef };
    } catch (err) {
      // Postgres 23505 on booking_seats(show_id, seat_id) is the final double-booking safety net.
      if (err?.code === '23505') {
        await this.#handleFinalFailure(
          jobData,
          booking,
          attemptNumber,
          new Error('Seats were already booked by another transaction')
        );
        return { status: 'FAILED', bookingId, reason: 'SEAT_CONFLICT' };
      }
      throw err;
    }
  }

  async #handleFinalFailure(jobData, booking, attempts, err) {
    const { bookingId, holdId, userId, showId, seats } = jobData;
    BookingStateMachine.assertTransition(booking.status, BOOKING_STATUS.FAILED);

    await this.bookingRepository.markFailedTransaction({
      bookingId,
      attempts,
      errorCode: err.code || 'PAYMENT_FAILED',
    });

    await this.holdService.releaseHoldSystem({
      holdId,
      showId,
      seatIds: seats.map((s) => s.id),
    });

    if (this.dlqQueue) {
      await this.dlqQueue.add('payment-failed', {
        ...jobData,
        attempts,
        failedAt: new Date().toISOString(),
        error: err.message,
      });
    }

    this.eventBus?.emit(DOMAIN_EVENTS.BOOKING_FAILED, {
      bookingId,
      userId,
      showId,
      reason: err.message,
    });
  }
}

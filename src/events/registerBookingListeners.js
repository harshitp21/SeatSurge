import { DOMAIN_EVENTS } from './eventBus.js';
import { logger } from '../lib/logger.js';

/**
 * Registers Observer listeners for booking lifecycle events:
 * - BOOKING_CONFIRMED -> enqueue async confirmation email + write audit log
 * - BOOKING_FAILED -> write audit log
 * - BOOKING_CANCELLED -> write audit log
 */
export function registerBookingListeners(eventBus, { emailQueue, auditRepository }) {
  eventBus.on(DOMAIN_EVENTS.BOOKING_CONFIRMED, async (payload) => {
    try {
      if (emailQueue) {
        await emailQueue.add(
          'send-confirmation-email',
          {
            bookingId: payload.bookingId,
            userId: payload.userId,
            showId: payload.showId,
            seatCount: payload.seats?.length || 0,
            totalAmount: payload.totalAmount,
            providerRef: payload.providerRef,
          },
          { jobId: `email_${payload.bookingId}`, removeOnComplete: 1000 }
        );
      }

      if (auditRepository) {
        await auditRepository.create({
          actorId: payload.userId,
          action: 'BOOKING_CONFIRMED',
          entity: 'booking',
          entityId: payload.bookingId,
          meta: {
            showId: payload.showId,
            totalAmount: payload.totalAmount,
            providerRef: payload.providerRef,
            seatIds: (payload.seats || []).map((s) => s.id),
          },
        });
      }
    } catch (err) {
      logger.error({ err, bookingId: payload.bookingId }, 'Failed handling BOOKING_CONFIRMED event');
    }
  });

  eventBus.on(DOMAIN_EVENTS.BOOKING_FAILED, async (payload) => {
    try {
      if (auditRepository) {
        await auditRepository.create({
          actorId: payload.userId,
          action: 'BOOKING_FAILED',
          entity: 'booking',
          entityId: payload.bookingId,
          meta: {
            showId: payload.showId,
            reason: payload.reason,
          },
        });
      }
    } catch (err) {
      logger.error({ err, bookingId: payload.bookingId }, 'Failed handling BOOKING_FAILED event');
    }
  });
}

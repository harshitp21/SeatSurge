import crypto from 'node:crypto';
import { BOOKING_STATUS, ROLES } from '../../src/config/constants.js';
import { ConflictError, ForbiddenError } from '../../src/lib/errors.js';
import { BookingService } from '../../src/services/BookingService.js';

describe('BookingService cancellation', () => {
  test('cancels CONFIRMED booking before show start, frees seats, invalidates cache', async () => {
    const bookingId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const showId = crypto.randomUUID();
    const seatId = crypto.randomUUID();

    const booking = {
      id: bookingId,
      userId,
      showId,
      status: BOOKING_STATUS.CONFIRMED,
      totalAmount: 15000,
    };
    const invalidatedShows = [];

    const service = new BookingService({
      bookingRepository: {
        findById: async () => booking,
        cancelBookingTransaction: async () => {
          booking.status = BOOKING_STATUS.CANCELLED;
          return { applied: true, booking, releasedSeatIds: [seatId] };
        },
      },
      showRepository: {
        findById: async () => ({
          id: showId,
          startsAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      },
      holdService: {},
      catalogService: {
        invalidateBookedSeats: async (sid) => invalidatedShows.push(sid),
      },
      paymentQueue: {},
    });

    const result = await service.cancelBooking({ bookingId, userId, role: ROLES.USER });
    expect(result.status).toBe(BOOKING_STATUS.CANCELLED);
    expect(result.releasedSeatIds).toEqual([seatId]);
    expect(invalidatedShows).toEqual([showId]);
  });

  test('rejects cancellation after show start, by another user, or when status is not CONFIRMED', async () => {
    const bookingId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const showId = crypto.randomUUID();

    const service = new BookingService({
      bookingRepository: {
        findById: async () => ({
          id: bookingId,
          userId,
          showId,
          status: BOOKING_STATUS.CONFIRMED,
        }),
      },
      showRepository: {
        findById: async () => ({
          id: showId,
          startsAt: new Date(Date.now() - 1000).toISOString(),
        }),
      },
      holdService: {},
      paymentQueue: {},
    });

    await expect(
      service.cancelBooking({ bookingId, userId: 'other-user', role: ROLES.USER })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      service.cancelBooking({ bookingId, userId, role: ROLES.USER })
    ).rejects.toThrow(ConflictError);

    const pendingService = new BookingService({
      bookingRepository: {
        findById: async () => ({
          id: bookingId,
          userId,
          showId,
          status: BOOKING_STATUS.PENDING,
        }),
      },
      showRepository: {
        findById: async () => ({ id: showId, startsAt: new Date(Date.now() + 86400000).toISOString() }),
      },
      holdService: {},
      paymentQueue: {},
    });

    await expect(
      pendingService.cancelBooking({ bookingId, userId, role: ROLES.USER })
    ).rejects.toThrow(ConflictError);
  });
});

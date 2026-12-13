import { BOOKING_STATUS, ROLES } from '../config/constants.js';
import { ForbiddenError, NotFoundError } from '../lib/errors.js';

export class BookingService {
  constructor({ bookingRepository, holdService, paymentQueue }) {
    this.bookingRepository = bookingRepository;
    this.holdService = holdService;
    this.paymentQueue = paymentQueue;
  }

  async initiateCheckout({ userId, holdId, idempotencyKey }) {
    // Database-level idempotency fallback if Redis was flushed or restarted.
    const existingBooking = await this.bookingRepository.findByUserAndIdempotencyKey(
      userId,
      idempotencyKey
    );
    if (existingBooking) {
      return {
        bookingId: existingBooking.id,
        status: existingBooking.status,
        showId: existingBooking.showId,
        totalAmount: existingBooking.totalAmount,
        createdAt: existingBooking.createdAt,
      };
    }

    const hold = await this.holdService.getHoldForUser(holdId, userId);

    const booking = await this.bookingRepository.createPending({
      userId,
      showId: hold.showId,
      totalAmount: hold.totalAmount,
      idempotencyKey,
    });

    // Job ID = booking.id prevents BullMQ from enqueuing duplicate payment jobs.
    await this.paymentQueue.add(
      'process-payment',
      {
        bookingId: booking.id,
        holdId,
        userId,
        showId: hold.showId,
        seats: hold.seats,
        totalAmount: hold.totalAmount,
        idempotencyKey,
      },
      {
        jobId: booking.id,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      }
    );

    return {
      bookingId: booking.id,
      status: BOOKING_STATUS.PENDING,
      showId: booking.showId,
      totalAmount: booking.totalAmount,
      createdAt: booking.createdAt,
    };
  }

  async getBookingById({ bookingId, userId, role }) {
    const booking = await this.bookingRepository.findDetailById(bookingId);
    if (!booking) {
      throw new NotFoundError('Booking not found');
    }
    if (role !== ROLES.ADMIN && booking.userId !== userId) {
      throw new ForbiddenError('You do not have access to this booking');
    }
    return booking;
  }

  async listUserBookings(userId) {
    return this.bookingRepository.listByUserId(userId);
  }
}

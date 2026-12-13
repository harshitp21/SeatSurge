import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { requireIdempotency } from '../middleware/idempotency.js';
import { validate } from '../middleware/validate.js';

const createBookingSchema = z.object({
  holdId: z.string().uuid(),
});

const bookingIdParamSchema = z.object({
  id: z.string().uuid(),
});

export function createBookingRouter(
  bookingController,
  { redis, bookingRateLimiter = null }
) {
  const router = Router();
  const checkoutMiddlewares = [authenticate];
  if (bookingRateLimiter) {
    checkoutMiddlewares.push(bookingRateLimiter);
  }
  checkoutMiddlewares.push(requireIdempotency(redis), validate(createBookingSchema));

  router.post('/bookings', ...checkoutMiddlewares, bookingController.createBooking);
  router.get('/bookings', authenticate, bookingController.listBookings);
  router.get(
    '/bookings/:id',
    authenticate,
    validate(bookingIdParamSchema, 'params'),
    bookingController.getBooking
  );
  router.post(
    '/bookings/:id/cancel',
    authenticate,
    validate(bookingIdParamSchema, 'params'),
    bookingController.cancelBooking
  );

  return router;
}

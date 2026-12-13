/**
 * PaymentStrategy interface.
 * Concrete providers (Mock, Stripe, Razorpay, etc.) implement charge().
 */
export class PaymentStrategy {
  // eslint-disable-next-line no-unused-vars
  async charge({ bookingId, userId, amount, idempotencyKey }) {
    throw new Error('PaymentStrategy.charge() must be implemented by subclass');
  }
}

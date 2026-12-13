import crypto from 'node:crypto';
import { PaymentStrategy } from './PaymentStrategy.js';

export class PaymentGatewayError extends Error {
  constructor(message, { retryable = true, code = 'PAYMENT_FAILED' } = {}) {
    super(message);
    this.name = 'PaymentGatewayError';
    this.retryable = retryable;
    this.code = code;
  }
}

export class MockPaymentStrategy extends PaymentStrategy {
  constructor({
    minDelayMs = 20,
    maxDelayMs = 120,
    failureRate = 0.05,
    timeoutRate = 0.02,
    randomFn = Math.random,
  } = {}) {
    super();
    this.minDelayMs = minDelayMs;
    this.maxDelayMs = maxDelayMs;
    this.failureRate = failureRate;
    this.timeoutRate = timeoutRate;
    this.randomFn = randomFn;
  }

  async charge({ bookingId, amount }) {
    const jitter = this.minDelayMs + this.randomFn() * Math.max(0, this.maxDelayMs - this.minDelayMs);
    if (jitter > 0) {
      await new Promise((resolve) => setTimeout(resolve, jitter));
    }

    const roll = this.randomFn();
    if (roll < this.timeoutRate) {
      throw new PaymentGatewayError(`Payment gateway timed out for booking ${bookingId}`, {
        retryable: true,
        code: 'PAYMENT_TIMEOUT',
      });
    }

    if (roll < this.timeoutRate + this.failureRate) {
      throw new PaymentGatewayError(
        `Payment declined by mock gateway for amount ${amount}`,
        { retryable: true, code: 'PAYMENT_DECLINED' }
      );
    }

    return {
      status: 'SUCCEEDED',
      providerRef: `mock_pay_${crypto.randomUUID().slice(0, 12)}`,
    };
  }
}

import { EventEmitter } from 'node:events';

export const DOMAIN_EVENTS = Object.freeze({
  BOOKING_CONFIRMED: 'booking.confirmed',
  BOOKING_FAILED: 'booking.failed',
  BOOKING_CANCELLED: 'booking.cancelled',
});

export function createDomainEventBus() {
  return new EventEmitter();
}

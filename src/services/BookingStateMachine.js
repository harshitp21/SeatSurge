import { BOOKING_STATUS } from '../config/constants.js';
import { ConflictError } from '../lib/errors.js';

const ALLOWED_TRANSITIONS = Object.freeze({
  [BOOKING_STATUS.PENDING]: new Set([
    BOOKING_STATUS.CONFIRMED,
    BOOKING_STATUS.FAILED,
    BOOKING_STATUS.EXPIRED,
  ]),
  [BOOKING_STATUS.CONFIRMED]: new Set([BOOKING_STATUS.CANCELLED]),
  [BOOKING_STATUS.FAILED]: new Set(),
  [BOOKING_STATUS.EXPIRED]: new Set(),
  [BOOKING_STATUS.CANCELLED]: new Set(),
});

export class BookingStateMachine {
  static canTransition(fromStatus, toStatus) {
    const allowed = ALLOWED_TRANSITIONS[fromStatus];
    return Boolean(allowed && allowed.has(toStatus));
  }

  static assertTransition(fromStatus, toStatus) {
    if (!this.canTransition(fromStatus, toStatus)) {
      throw new ConflictError(
        `Illegal booking status transition from ${fromStatus} to ${toStatus}`
      );
    }
  }
}

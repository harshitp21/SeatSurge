import { BOOKING_STATUS } from '../../src/config/constants.js';
import { ConflictError } from '../../src/lib/errors.js';
import { BookingStateMachine } from '../../src/services/BookingStateMachine.js';

describe('BookingStateMachine', () => {
  test('allows valid lifecycle transitions', () => {
    expect(BookingStateMachine.canTransition(BOOKING_STATUS.PENDING, BOOKING_STATUS.CONFIRMED)).toBe(true);
    expect(BookingStateMachine.canTransition(BOOKING_STATUS.PENDING, BOOKING_STATUS.FAILED)).toBe(true);
    expect(BookingStateMachine.canTransition(BOOKING_STATUS.PENDING, BOOKING_STATUS.EXPIRED)).toBe(true);
    expect(BookingStateMachine.canTransition(BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.CANCELLED)).toBe(true);
  });

  test('rejects illegal transitions with ConflictError', () => {
    expect(() =>
      BookingStateMachine.assertTransition(BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.PENDING)
    ).toThrow(ConflictError);

    expect(() =>
      BookingStateMachine.assertTransition(BOOKING_STATUS.FAILED, BOOKING_STATUS.CONFIRMED)
    ).toThrow(ConflictError);

    expect(() =>
      BookingStateMachine.assertTransition(BOOKING_STATUS.CANCELLED, BOOKING_STATUS.CONFIRMED)
    ).toThrow(ConflictError);
  });
});

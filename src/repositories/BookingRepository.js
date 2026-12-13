import { pool, withTransaction } from '../lib/db.js';
import { BOOKING_STATUS } from '../config/constants.js';

export class BookingRepository {
  constructor(db = pool) {
    this.db = db;
  }

  async createPending({ userId, showId, totalAmount, idempotencyKey }) {
    const { rows } = await this.db.query(
      `INSERT INTO bookings (user_id, show_id, status, total_amount, idempotency_key)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, show_id, status, total_amount, idempotency_key, created_at, updated_at`,
      [userId, showId, BOOKING_STATUS.PENDING, totalAmount, idempotencyKey]
    );
    return this.#mapBooking(rows[0]);
  }

  async findById(id) {
    const { rows } = await this.db.query(
      `SELECT id, user_id, show_id, status, total_amount, idempotency_key, created_at, updated_at
       FROM bookings
       WHERE id = $1`,
      [id]
    );
    return rows[0] ? this.#mapBooking(rows[0]) : null;
  }

  async findByUserAndIdempotencyKey(userId, idempotencyKey) {
    const { rows } = await this.db.query(
      `SELECT id, user_id, show_id, status, total_amount, idempotency_key, created_at, updated_at
       FROM bookings
       WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, idempotencyKey]
    );
    return rows[0] ? this.#mapBooking(rows[0]) : null;
  }

  async findDetailById(id) {
    const booking = await this.findById(id);
    if (!booking) return null;

    const [{ rows: seatRows }, { rows: paymentRows }] = await Promise.all([
      this.db.query(
        `SELECT bs.seat_id, bs.price, s.row_label, s.seat_number, s.category
         FROM booking_seats bs
         JOIN seats s ON s.id = bs.seat_id
         WHERE bs.booking_id = $1
         ORDER BY s.row_label ASC, s.seat_number ASC`,
        [id]
      ),
      this.db.query(
        `SELECT id, status, provider_ref, attempts, created_at
         FROM payments
         WHERE booking_id = $1`,
        [id]
      ),
    ]);

    return {
      ...booking,
      seats: seatRows.map((row) => ({
        seatId: row.seat_id,
        rowLabel: row.row_label,
        seatNumber: row.seat_number,
        category: row.category,
        price: row.price,
      })),
      payment: paymentRows[0]
        ? {
            id: paymentRows[0].id,
            status: paymentRows[0].status,
            providerRef: paymentRows[0].provider_ref,
            attempts: paymentRows[0].attempts,
            createdAt: paymentRows[0].created_at,
          }
        : null,
    };
  }

  async listByUserId(userId) {
    const { rows } = await this.db.query(
      `SELECT b.id, b.user_id, b.show_id, b.status, b.total_amount, b.idempotency_key,
              b.created_at, b.updated_at, s.starts_at AS show_starts_at, e.title AS event_title
       FROM bookings b
       JOIN shows s ON s.id = b.show_id
       JOIN events e ON e.id = s.event_id
       WHERE b.user_id = $1
       ORDER BY b.created_at DESC`,
      [userId]
    );
    return rows.map((row) => ({
      ...this.#mapBooking(row),
      showStartsAt: row.show_starts_at,
      eventTitle: row.event_title,
    }));
  }

  /**
   * Atomically confirms a PENDING booking in a single Postgres transaction:
   * 1. Locks booking row FOR UPDATE to prevent concurrent duplicate confirmation.
   * 2. Inserts booking_seats (UNIQUE(show_id, seat_id) acts as final double-booking guard).
   * 3. Marks booking CONFIRMED and records the SUCCEEDED payment.
   */
  async confirmBookingTransaction({ bookingId, showId, seats, providerRef, attempts }) {
    return withTransaction(async (client) => {
      const { rows: locked } = await client.query(
        `SELECT id, status FROM bookings WHERE id = $1 FOR UPDATE`,
        [bookingId]
      );
      if (!locked[0]) {
        return { applied: false, reason: 'NOT_FOUND' };
      }
      if (locked[0].status !== BOOKING_STATUS.PENDING) {
        return { applied: false, reason: 'ALREADY_PROCESSED', status: locked[0].status };
      }

      if (seats.length > 0) {
        const values = [];
        const placeholders = seats.map((seat, idx) => {
          const offset = idx * 4;
          values.push(bookingId, showId, seat.id, seat.basePrice);
          return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4})`;
        });

        await client.query(
          `INSERT INTO booking_seats (booking_id, show_id, seat_id, price)
           VALUES ${placeholders.join(', ')}`,
          values
        );
      }

      const { rows: updatedRows } = await client.query(
        `UPDATE bookings
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING id, user_id, show_id, status, total_amount, idempotency_key, created_at, updated_at`,
        [bookingId, BOOKING_STATUS.CONFIRMED]
      );

      await client.query(
        `INSERT INTO payments (booking_id, status, provider_ref, attempts)
         VALUES ($1, 'SUCCEEDED', $2, $3)
         ON CONFLICT (booking_id) DO UPDATE SET
           status = 'SUCCEEDED',
           provider_ref = EXCLUDED.provider_ref,
           attempts = GREATEST(payments.attempts, EXCLUDED.attempts)`,
        [bookingId, providerRef, attempts]
      );

      return { applied: true, booking: this.#mapBooking(updatedRows[0]) };
    });
  }

  async markFailedTransaction({ bookingId, attempts, errorCode = 'PAYMENT_FAILED' }) {
    return withTransaction(async (client) => {
      const { rows: locked } = await client.query(
        `SELECT id, status FROM bookings WHERE id = $1 FOR UPDATE`,
        [bookingId]
      );
      if (!locked[0] || locked[0].status !== BOOKING_STATUS.PENDING) {
        return null;
      }

      const { rows: updated } = await client.query(
        `UPDATE bookings
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING id, user_id, show_id, status, total_amount, idempotency_key, created_at, updated_at`,
        [bookingId, BOOKING_STATUS.FAILED]
      );

      await client.query(
        `INSERT INTO payments (booking_id, status, provider_ref, attempts)
         VALUES ($1, 'FAILED', $2, $3)
         ON CONFLICT (booking_id) DO UPDATE SET
           status = 'FAILED',
           provider_ref = COALESCE(EXCLUDED.provider_ref, payments.provider_ref),
           attempts = GREATEST(payments.attempts, EXCLUDED.attempts)`,
        [bookingId, errorCode, attempts]
      );

      return this.#mapBooking(updated[0]);
    });
  }

  /**
   * Atomically cancels a CONFIRMED booking:
   * - Locks booking row FOR UPDATE
   * - Deletes booking_seats so seats immediately become available again
   * - Updates booking status to CANCELLED
   * - Records an audit_log entry in the same transaction
   */
  async cancelBookingTransaction({ bookingId, actorId, showId }) {
    return withTransaction(async (client) => {
      const { rows: locked } = await client.query(
        `SELECT id, status FROM bookings WHERE id = $1 FOR UPDATE`,
        [bookingId]
      );
      if (!locked[0]) {
        return { applied: false, reason: 'NOT_FOUND' };
      }
      if (locked[0].status !== BOOKING_STATUS.CONFIRMED) {
        return { applied: false, reason: 'INVALID_STATUS', status: locked[0].status };
      }

      const { rows: deletedSeats } = await client.query(
        `DELETE FROM booking_seats
         WHERE booking_id = $1
         RETURNING seat_id`,
        [bookingId]
      );
      const releasedSeatIds = deletedSeats.map((r) => r.seat_id);

      const { rows: updatedRows } = await client.query(
        `UPDATE bookings
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING id, user_id, show_id, status, total_amount, idempotency_key, created_at, updated_at`,
        [bookingId, BOOKING_STATUS.CANCELLED]
      );

      await client.query(
        `INSERT INTO audit_log (actor_id, action, entity, entity_id, meta)
         VALUES ($1, 'BOOKING_CANCELLED', 'booking', $2, $3::jsonb)`,
        [actorId, bookingId, JSON.stringify({ showId, releasedSeatIds })]
      );

      return {
        applied: true,
        booking: this.#mapBooking(updatedRows[0]),
        releasedSeatIds,
      };
    });
  }

  /**
   * Returns all permanently booked seat IDs for a given show.
   * Backed by booking_seats(show_id, seat_id) with UNIQUE(show_id, seat_id).
   */
  async findBookedSeatIdsByShowId(showId) {
    const { rows } = await this.db.query(
      `SELECT seat_id
       FROM booking_seats
       WHERE show_id = $1`,
      [showId]
    );
    return rows.map((row) => row.seat_id);
  }

  /**
   * Checks whether any of the requested seatIds are already permanently booked for a show.
   */
  async findConflictingBookedSeats(showId, seatIds) {
    if (seatIds.length === 0) return [];
    const { rows } = await this.db.query(
      `SELECT seat_id
       FROM booking_seats
       WHERE show_id = $1 AND seat_id = ANY($2::uuid[])`,
      [showId, seatIds]
    );
    return rows.map((row) => row.seat_id);
  }

  #mapBooking(row) {
    return {
      id: row.id,
      userId: row.user_id,
      showId: row.show_id,
      status: row.status,
      totalAmount: row.total_amount,
      idempotencyKey: row.idempotency_key,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}


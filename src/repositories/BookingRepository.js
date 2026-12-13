import { pool } from '../lib/db.js';

export class BookingRepository {
  constructor(db = pool) {
    this.db = db;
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
}


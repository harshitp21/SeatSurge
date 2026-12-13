import { pool } from '../lib/db.js';

export class PaymentRepository {
  constructor(db = pool) {
    this.db = db;
  }

  async findByBookingId(bookingId) {
    const { rows } = await this.db.query(
      `SELECT id, booking_id, status, provider_ref, attempts, created_at
       FROM payments
       WHERE booking_id = $1`,
      [bookingId]
    );
    return rows[0] ? this.#mapPayment(rows[0]) : null;
  }

  async upsertAttempt({ bookingId, status, providerRef = null, attempts = 1 }, client = this.db) {
    const { rows } = await client.query(
      `INSERT INTO payments (booking_id, status, provider_ref, attempts)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (booking_id) DO UPDATE SET
         status = EXCLUDED.status,
         provider_ref = COALESCE(EXCLUDED.provider_ref, payments.provider_ref),
         attempts = GREATEST(payments.attempts, EXCLUDED.attempts)
       RETURNING id, booking_id, status, provider_ref, attempts, created_at`,
      [bookingId, status, providerRef, attempts]
    );
    return this.#mapPayment(rows[0]);
  }

  #mapPayment(row) {
    return {
      id: row.id,
      bookingId: row.booking_id,
      status: row.status,
      providerRef: row.provider_ref,
      attempts: row.attempts,
      createdAt: row.created_at,
    };
  }
}

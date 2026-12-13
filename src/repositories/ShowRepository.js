import { pool } from '../lib/db.js';

export class ShowRepository {
  constructor(db = pool) {
    this.db = db;
  }

  async create({ eventId, venueId, startsAt, saleStartsAt, status = 'SCHEDULED' }) {
    const { rows } = await this.db.query(
      `INSERT INTO shows (event_id, venue_id, starts_at, sale_starts_at, status)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, event_id, venue_id, starts_at, sale_starts_at, status, created_at`,
      [eventId, venueId, startsAt, saleStartsAt, status]
    );
    return this.#mapShow(rows[0]);
  }

  async findById(id) {
    const { rows } = await this.db.query(
      `SELECT id, event_id, venue_id, starts_at, sale_starts_at, status, created_at
       FROM shows
       WHERE id = $1`,
      [id]
    );
    return rows[0] ? this.#mapShow(rows[0]) : null;
  }

  async listByEventId(eventId) {
    const { rows } = await this.db.query(
      `SELECT id, event_id, venue_id, starts_at, sale_starts_at, status, created_at
       FROM shows
       WHERE event_id = $1
       ORDER BY starts_at ASC`,
      [eventId]
    );
    return rows.map((row) => this.#mapShow(row));
  }

  #mapShow(row) {
    return {
      id: row.id,
      eventId: row.event_id,
      venueId: row.venue_id,
      startsAt: row.starts_at,
      saleStartsAt: row.sale_starts_at,
      status: row.status,
      createdAt: row.created_at,
    };
  }
}


import { pool, withTransaction } from '../lib/db.js';

export class VenueRepository {
  constructor(db = pool) {
    this.db = db;
  }

  /**
   * Inserts a venue and its entire seat grid atomically in a single transaction.
   */
  async createWithSeats({ name, city }, seats) {
    return withTransaction(async (client) => {
      const { rows: venueRows } = await client.query(
        `INSERT INTO venues (name, city)
         VALUES ($1, $2)
         RETURNING id, name, city, created_at`,
        [name, city]
      );
      const venue = this.#mapVenue(venueRows[0]);

      if (seats.length > 0) {
        const values = [];
        const placeholders = seats.map((seat, idx) => {
          const offset = idx * 5;
          values.push(venue.id, seat.rowLabel, seat.seatNumber, seat.category, seat.basePrice);
          return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5})`;
        });

        await client.query(
          `INSERT INTO seats (venue_id, row_label, seat_number, category, base_price)
           VALUES ${placeholders.join(', ')}`,
          values
        );
      }

      return { ...venue, seatCount: seats.length };
    });
  }

  async findById(id) {
    const { rows } = await this.db.query(
      `SELECT id, name, city, created_at
       FROM venues
       WHERE id = $1`,
      [id]
    );
    return rows[0] ? this.#mapVenue(rows[0]) : null;
  }

  async list() {
    const { rows } = await this.db.query(
      `SELECT v.id, v.name, v.city, v.created_at, COUNT(s.id)::int AS seat_count
       FROM venues v
       LEFT JOIN seats s ON s.venue_id = v.id
       GROUP BY v.id
       ORDER BY v.created_at DESC`
    );
    return rows.map((row) => ({
      ...this.#mapVenue(row),
      seatCount: row.seat_count,
    }));
  }

  async findSeatsByVenueId(venueId) {
    const { rows } = await this.db.query(
      `SELECT id, venue_id, row_label, seat_number, category, base_price
       FROM seats
       WHERE venue_id = $1
       ORDER BY row_label ASC, seat_number ASC`,
      [venueId]
    );
    return rows.map((row) => ({
      id: row.id,
      venueId: row.venue_id,
      rowLabel: row.row_label,
      seatNumber: row.seat_number,
      category: row.category,
      basePrice: row.base_price,
    }));
  }

  #mapVenue(row) {
    return {
      id: row.id,
      name: row.name,
      city: row.city,
      createdAt: row.created_at,
    };
  }
}


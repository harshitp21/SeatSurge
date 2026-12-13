import { pool } from '../lib/db.js';

export class EventRepository {
  constructor(db = pool) {
    this.db = db;
  }

  async create({ title, description = '' }) {
    const { rows } = await this.db.query(
      `INSERT INTO events (title, description)
       VALUES ($1, $2)
       RETURNING id, title, description, created_at`,
      [title, description]
    );
    return this.#mapEvent(rows[0]);
  }

  async findById(id) {
    const { rows } = await this.db.query(
      `SELECT id, title, description, created_at
       FROM events
       WHERE id = $1`,
      [id]
    );
    return rows[0] ? this.#mapEvent(rows[0]) : null;
  }

  async list() {
    const { rows } = await this.db.query(
      `SELECT id, title, description, created_at
       FROM events
       ORDER BY created_at DESC`
    );
    return rows.map((row) => this.#mapEvent(row));
  }

  #mapEvent(row) {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      createdAt: row.created_at,
    };
  }
}


import { pool } from '../lib/db.js';

export class UserRepository {
  constructor(db = pool) {
    this.db = db;
  }

  async create({ name, email, passwordHash, role = 'USER' }) {
    const { rows } = await this.db.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, role, created_at`,
      [name, email, passwordHash, role]
    );
    return this.#mapPublicUser(rows[0]);
  }

  async findByEmail(email) {
    const { rows } = await this.db.query(
      `SELECT id, name, email, password_hash, role, created_at
       FROM users
       WHERE email = $1`,
      [email]
    );
    if (!rows[0]) return null;
    return {
      id: rows[0].id,
      name: rows[0].name,
      email: rows[0].email,
      passwordHash: rows[0].password_hash,
      role: rows[0].role,
      createdAt: rows[0].created_at,
    };
  }

  async findById(id) {
    const { rows } = await this.db.query(
      `SELECT id, name, email, role, created_at
       FROM users
       WHERE id = $1`,
      [id]
    );
    return rows[0] ? this.#mapPublicUser(rows[0]) : null;
  }

  /**
   * Batch inserts users with ON CONFLICT DO NOTHING so seeding can safely re-run.
   */
  async bulkCreateIgnoreConflicts(users) {
    if (users.length === 0) return 0;

    const values = [];
    const placeholders = users.map((user, idx) => {
      const offset = idx * 4;
      values.push(user.name, user.email, user.passwordHash, user.role || 'USER');
      return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4})`;
    });

    const result = await this.db.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ${placeholders.join(', ')}
       ON CONFLICT (email) DO NOTHING`,
      values
    );

    return result.rowCount;
  }

  #mapPublicUser(row) {
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      createdAt: row.created_at,
    };
  }
}


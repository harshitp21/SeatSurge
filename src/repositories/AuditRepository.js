import { pool } from '../lib/db.js';

export class AuditRepository {
  constructor(db = pool) {
    this.db = db;
  }

  async create({ actorId = null, action, entity, entityId = null, meta = {} }, client = this.db) {
    const { rows } = await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, meta)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING id, actor_id, action, entity, entity_id, meta, created_at`,
      [actorId, action, entity, entityId, JSON.stringify(meta)]
    );
    const row = rows[0];
    return {
      id: row.id,
      actorId: row.actor_id,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      meta: row.meta,
      createdAt: row.created_at,
    };
  }

  async listByEntity(entity, entityId) {
    const { rows } = await this.db.query(
      `SELECT id, actor_id, action, entity, entity_id, meta, created_at
       FROM audit_log
       WHERE entity = $1 AND entity_id = $2
       ORDER BY created_at DESC`,
      [entity, entityId]
    );
    return rows.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      meta: row.meta,
      createdAt: row.created_at,
    }));
  }
}

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, closePool } from '../lib/db.js';
import { logger } from '../lib/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');

/**
 * Applies pending .sql migration files in lexical order.
 * Tracks applied filenames in schema_migrations so reruns are idempotent.
 */
export async function runMigrations(dbPool = pool) {
  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const files = (await fs.readdir(MIGRATIONS_DIR))
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const { rows: appliedRows } = await dbPool.query('SELECT filename FROM schema_migrations');
  const appliedSet = new Set(appliedRows.map((row) => row.filename));

  const newlyApplied = [];

  for (const file of files) {
    if (appliedSet.has(file)) {
      continue;
    }

    const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
      newlyApplied.push(file);
      logger.info({ migration: file }, 'Applied SQL migration');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  return newlyApplied;
}

// Run directly via `npm run migrate`
const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runMigrations()
    .then((applied) => {
      logger.info({ applied }, 'Migrations complete');
      return closePool();
    })
    .catch(async (err) => {
      logger.error({ err }, 'Migration failed');
      await closePool();
      process.exit(1);
    });
}


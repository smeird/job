import fs from 'node:fs';
import path from 'node:path';
import { createDatabasePool, usesPostgres, type RowDataPacket } from './db';
import { createPostgresPool } from './postgres';

/** Read only versioned SQL files in release order. */
function migrations(directory: string) {
  return fs
    .readdirSync(directory)
    .filter((file) => file.endsWith('.sql'))
    .sort();
}

/** Apply MySQL statements one at a time without enabling multi-statement queries in the driver. */
async function migrateMysql(): Promise<void> {
  const pool = createDatabasePool();
  const directory = path.join(process.cwd(), 'database', 'migrations');
  try {
    await pool.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (filename VARCHAR(255) NOT NULL PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
    );
    for (const file of migrations(directory)) {
      const [applied] = await pool.query<RowDataPacket[]>(
        'SELECT filename FROM schema_migrations WHERE filename=?',
        [file],
      );
      if (applied.length) {
        console.log(`Skipped ${file} (already applied)`);
        continue;
      }
      const source = fs.readFileSync(path.join(directory, file), 'utf8');
      const statements = source
        .split(/;\s*(?:\r?\n|$)/)
        .map((statement) => statement.replace(/^--.*$/gm, '').trim())
        .filter(Boolean);
      for (const statement of statements) await pool.query(statement);
      await pool.query('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
      console.log(`Applied ${file}`);
    }
  } finally {
    await pool.end();
  }
}

/** Apply native PostgreSQL scripts, preserving the migration history from the original cloud import. */
async function migratePostgres(): Promise<void> {
  const pool = createPostgresPool();
  const directory = path.join(process.cwd(), 'database', 'postgresql');
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('job_tune_migrations'))");
      await client.query(
        'CREATE TABLE IF NOT EXISTS public.schema_migrations (filename varchar(255) PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)',
      );
      const result = await client.query('SELECT filename FROM public.schema_migrations');
      const applied = new Set(result.rows.map((row) => row.filename));
      for (const file of migrations(directory)) {
        if (applied.has(file)) continue;
        // The existing cloud database already has the schema represented by the initial dump.
        if (file === '0001_live_schema.sql' && applied.has('0011_cv_frameworks.sql')) {
          console.log('Using the imported PostgreSQL schema.');
          continue;
        }
        await client.query(fs.readFileSync(path.join(directory, file), 'utf8'));
        await client.query('INSERT INTO public.schema_migrations (filename,applied_at) VALUES ($1,NOW())', [file]);
        console.log(`Prepared ${file}`);
      }
      await client.query('COMMIT');
      console.log('PostgreSQL schema is up to date.');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

/** Surface a non-zero status to the release script on any migration failure. */
(usesPostgres() ? migratePostgres() : migrateMysql()).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});

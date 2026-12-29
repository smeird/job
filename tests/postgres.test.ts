import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool as PgPool } from 'pg';
import { usesPostgres, type ResultSetHeader } from '../src/db';
import { postgresAdapter, postgresSql, safeInteger } from '../src/postgres';

/** Keep the cloud service and local MySQL preview on their respective drivers. */
test('selects an explicit database engine or the existing installation port', () => {
  assert.equal(usesPostgres({}), false);
  assert.equal(usesPostgres({ DB_PORT: '3306' }), false);
  assert.equal(usesPostgres({ DB_PORT: '5432' }), true);
  assert.equal(usesPostgres({ DB_ENGINE: 'postgresql', DB_PORT: '53487' }), true);
  assert.equal(usesPostgres({ DB_ENGINE: 'mysql', DB_PORT: '5432' }), false);
  assert.throws(() => usesPostgres({ DB_ENGINE: 'unrecognised' }));
});

/** Preserve inserts, bind order, timeouts and null-safe application comparisons. */
test('translates fixed workspace queries without putting user data into SQL', () => {
  assert.equal(
    postgresSql('INSERT INTO sessions (id,user_id,expires_at) VALUES (?,?,DATE_ADD(NOW(), INTERVAL 14 DAY))'),
    "INSERT INTO sessions (id,user_id,expires_at) VALUES ($1,$2,NOW() + INTERVAL '14 DAY')",
  );
  assert.equal(
    postgresSql('UPDATE job_applications SET tailored_cv_id=? WHERE user_id=? AND job_description <=> ?'),
    'UPDATE job_applications SET tailored_cv_id=$1 WHERE user_id=$2 AND job_description IS NOT DISTINCT FROM $3',
  );
  assert.equal(
    postgresSql('  INSERT IGNORE INTO career_questions (user_id,role_id) VALUES (?,?)'),
    'INSERT INTO career_questions (user_id,role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id',
  );
  assert.match(
    postgresSql(
      'INSERT INTO career_facts (user_id,role_id,category) VALUES (?,?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id),category=VALUES(category)',
    ),
    /ON CONFLICT \(user_id, role_id, fact_hash\) DO UPDATE SET id=career_facts.id,category=EXCLUDED.category RETURNING id$/,
  );
  assert.throws(() =>
    postgresSql('INSERT INTO unsupported (id) VALUES (?) ON DUPLICATE KEY UPDATE id=VALUES(id)'),
  );
});

/** Identifiers must round-trip exactly through URLs, map keys and ownership comparisons. */
test('fails closed on out-of-range numeric IDs', () => {
  assert.equal(safeInteger('42'), 42);
  assert.throws(() => safeInteger('9007199254740993'), RangeError);
});

/** Verify the shape shared by the two drivers when a read or insert returns no records. */
test('returns rows for empty reads and write metadata for returning inserts', async () => {
  const results = [
    { command: 'SELECT', rows: [], rowCount: 0 },
    { command: 'INSERT', rows: [{ id: 23 }], rowCount: 1 },
    { command: 'INSERT', rows: [], rowCount: 0 },
  ];
  const pool = postgresAdapter({ query: async () => results.shift() } as unknown as PgPool);
  assert.deepEqual((await pool.query('SELECT id FROM users WHERE id=?', [5]))[0], []);
  assert.deepEqual(
    (await pool.query<ResultSetHeader>('INSERT INTO users (email) VALUES (?)', ['test@example.test']))[0],
    { affectedRows: 1, insertId: 23 },
  );
  assert.deepEqual(
    (await pool.query<ResultSetHeader>('INSERT IGNORE INTO career_questions (user_id) VALUES (?)', [5]))[0],
    { affectedRows: 0, insertId: 0 },
  );
});

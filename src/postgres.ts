import { Pool as PgPool, PoolClient, types } from 'pg';
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from './db';

/** Keys used by the app's fixed upsert statements on each supported table. */
const conflicts: Record<string, string> = {
  site_settings: 'setting_key',
  document_metadata: 'user_id, document_type, document_id',
  user_profiles: 'user_id',
  user_preferences: 'user_id',
  career_facts: 'user_id, role_id, fact_hash',
  career_questions: 'user_id, role_id, question_hash',
  career_role_sources: 'user_id, role_id, source_cv_id',
  career_fact_sources: 'user_id, fact_id, source_cv_id',
};
const identities = new Set([
  'users',
  'cv_documents',
  'tailored_cvs',
  'career_roles',
  'career_facts',
  'career_questions',
  'career_imports',
  'webauthn_challenges',
  'job_applications',
  'sent_document_emails',
]);

/** Adapt Job Tune's fixed parameterised queries. Values always go to the driver separately. */
export function postgresSql(sql: string): string {
  let parameter = 0;
  let converted = sql
    .trim()
    .replace(/\?/g, () => '$' + ++parameter)
    .replace(/<=>/g, 'IS NOT DISTINCT FROM')
    .replace(/DATE_SUB\(NOW\(\), INTERVAL (\d+) (DAY|MINUTE)\)/g, "NOW() - INTERVAL '$1 $2'")
    .replace(/DATE_ADD\(NOW\(\), INTERVAL (\d+) (DAY|MINUTE)\)/g, "NOW() + INTERVAL '$1 $2'")
    .replace(/CURDATE\(\)/g, 'CURRENT_DATE');
  const table = converted.match(/^INSERT(?: IGNORE)? INTO\s+([a-z_]+)\b/i)?.[1];
  if (!table) return converted;
  if (/^INSERT IGNORE/i.test(converted)) {
    converted = converted.replace(/^INSERT IGNORE/i, 'INSERT') + ' ON CONFLICT DO NOTHING';
  }
  if (/ON DUPLICATE KEY UPDATE/i.test(converted)) {
    const target = conflicts[table];
    if (!target) throw new Error('Missing PostgreSQL conflict target for ' + table);
    const [insert, assignments] = converted.split(/ON DUPLICATE KEY UPDATE/i);
    converted =
      insert +
      'ON CONFLICT (' +
      target +
      ') DO UPDATE SET' +
      assignments
        .replace(/VALUES\(([a-z_][a-z_0-9]*)\)/gi, 'EXCLUDED.$1')
        .replace(/id=LAST_INSERT_ID\(id\)/g, 'id=' + table + '.id');
  }
  return identities.has(table) ? converted + ' RETURNING id' : converted;
}

/** Reject identifiers outside the application's exact integer range. */
export function safeInteger(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new RangeError('Database integer is outside the supported range.');
  return id;
}

/** Keep bigint IDs numeric and calendar dates independent of the local timezone. */
export function createPostgresPool(): PgPool {
  return new PgPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    max: 10,
    types: {
      getTypeParser(oid, format) {
        if (format !== 'binary') {
          if (oid === types.builtins.INT8) return safeInteger;
          if (oid === types.builtins.DATE) return (day: string) => day;
        }
        return types.getTypeParser(oid, format);
      },
    },
  });
}

/** Return empty row sets for reads and a write header even when an INSERT returns an id. */
async function query<T extends RowDataPacket[] | ResultSetHeader>(
  client: PgPool | PoolClient,
  sql: string,
  values: unknown[] = [],
): Promise<[T, []]> {
  const result = await client.query(postgresSql(sql), values);
  const data =
    result.command === 'SELECT'
      ? result.rows
      : { affectedRows: result.rowCount ?? 0, insertId: result.rows[0]?.id ?? 0 };
  return [data as T, []];
}

/** Pin every query within a transaction to one checked-out PostgreSQL connection. */
export function postgresAdapter(pool: PgPool): Pool {
  return {
    query: (sql, values) => query(pool, sql, values),
    /** Open a connection until the caller explicitly releases it. */
    async getConnection(): Promise<PoolConnection> {
      const client = await pool.connect();
      return {
        query: (sql, values) => query(client, sql, values),
        /** Start atomic writes. */
        async beginTransaction() {
          await client.query('BEGIN');
        },
        /** Make all changes visible together. */
        async commit() {
          await client.query('COMMIT');
        },
        /** Discard all changes made by this transaction. */
        async rollback() {
          await client.query('ROLLBACK');
        },
        /** Return the client to its pool. */
        release() {
          client.release();
        },
      };
    },
    /** Close all idle connections after a command finishes. */
    end: () => pool.end(),
  };
}

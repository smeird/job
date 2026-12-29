import dotenv from 'dotenv';
import mysql, { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { createPostgresPool, postgresAdapter } from './postgres';
export type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';

interface Queryable {
  /** Return rows or write metadata from a statement and its separately bound parameters. */
  query<T extends RowDataPacket[] | ResultSetHeader>(sql: string, values?: unknown[]): Promise<[T, unknown]>;
}

export interface PoolConnection extends Queryable {
  /** Begin a unit of work on this connection. */
  beginTransaction(): Promise<void>;
  /** Persist the changes together. */
  commit(): Promise<void>;
  /** Undo the uncommitted changes. */
  rollback(): Promise<void>;
  /** Return the connection to its pool. */
  release(): void;
}

export interface Pool extends Queryable {
  /** Check out a single connection for a transaction. */
  getConnection(): Promise<PoolConnection>;
  /** Drain the pool when the command exits. */
  end(): Promise<void>;
}

dotenv.config();

/** Keep existing MySQL configurations and the cloud host's standard PostgreSQL port working. */
export function usesPostgres(env = process.env): boolean {
  const engine = env.DB_ENGINE || (env.DB_PORT === '5432' ? 'postgresql' : 'mysql');
  if (!['mysql', 'postgresql'].includes(engine)) throw new Error('DB_ENGINE must be mysql or postgresql.');
  return engine === 'postgresql';
}

/** Create the configured database pool for the web application. */
export function createDatabasePool(): Pool {
  if (usesPostgres()) return postgresAdapter(createPostgresPool());
  return mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    charset: 'utf8mb4',
    dateStrings: ['DATE'],
  });
}

/** Commits a related set of updates together and releases the connection on all paths. */
export async function inTransaction<T>(
  pool: Pool,
  change: (connection: PoolConnection) => Promise<T>,
): Promise<T> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await change(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

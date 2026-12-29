import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { careerFactCategory, careerTextHash, type CareerFactCategory } from './career';
import type { Cv } from './types';
import { cvName } from './view';

export const MAX_CV_SELECTION = 50;

type RoleFields = {
  employer: string;
  title: string;
  location: string | null;
  start: string | null;
  end: string | null;
  current: boolean;
  summary: string | null;
};

/** Trims an individual form field to its storage limit, rejecting repeated form keys. */
function field(input: unknown, limit: number): string {
  return typeof input === 'string' ? input.trim().slice(0, limit) : '';
}

/** Uses the same role fields for manual entry, editing and assigning selected CV lines. */
export function roleFields(body: Record<string, unknown>): RoleFields | null {
  const employer = field(body.employerName, 255);
  const title = field(body.jobTitle, 255);
  if (!employer || !title) return null;
  const current = body.isCurrent === '1';
  return {
    employer,
    title,
    current,
    location: field(body.location, 255) || null,
    start: field(body.startDateText, 80) || null,
    end: current ? null : field(body.endDateText, 80) || null,
    summary: field(body.summary, 5000) || null,
  };
}

/** Appends a new role to the current user's CV order inside the caller's transaction. */
export async function createCareerRole(
  connection: PoolConnection,
  userId: number,
  role: RoleFields,
): Promise<number> {
  const [created] = await connection.query<ResultSetHeader>(
    `INSERT INTO career_roles (user_id,employer_name,job_title,location,start_date_text,end_date_text,is_current,summary,display_order)
     SELECT ?,?,?,?,?,?,?,?,COALESCE(MAX(display_order),0)+1 FROM career_roles WHERE user_id=?`,
    [userId, role.employer, role.title, role.location, role.start, role.end, role.current, role.summary, userId],
  );
  return created.insertId;
}

/** Saves a typed fact or answer once, retaining source records on exact duplicate imports. */
export async function saveConfirmedFact(
  connection: PoolConnection,
  userId: number,
  roleId: number,
  category: unknown,
  text: string,
): Promise<number> {
  const [fact] = await connection.query<ResultSetHeader>(
    `INSERT INTO career_facts (user_id,role_id,category,fact_text,fact_hash,source_type,user_confirmed)
     VALUES (?,?,?,?,?,'user',1)
     ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id),category=VALUES(category),user_confirmed=1,archived_at=NULL`,
    [userId, roleId, careerFactCategory(category), text, careerTextHash(text)],
  );
  return fact.insertId;
}

/** Keeps contiguous excerpts, excluding bullet markers that would be added again on export. */
export function cvExcerpts(source: string): string[] {
  const excerpts: string[] = [];
  for (const line of source.split(/\r\n?|\n/)) {
    const text = line.trim().replace(/^(?:[•◦▪]\s*|[-*]\s+(?=\p{L}))/u, '');
    if (text.length >= 3 && text.length <= 5000) excerpts.push(text);
  }
  return excerpts;
}

/** Resolves only indices into the stored CV. The browser never supplies imported text. */
export function selectedExcerpts(source: string, input: unknown): string[] {
  const indices: unknown[] = Array.isArray(input) ? input : [input];
  if (!indices.length || indices.length > MAX_CV_SELECTION) return [];
  const available = cvExcerpts(source);
  const unique = new Map<string, string>();
  for (const index of indices) {
    if (typeof index !== 'string' || !/^(0|[1-9]\d*)$/.test(index)) return [];
    const text = available[Number(index)];
    if (!text) return [];
    const hash = careerTextHash(text);
    if (!unique.has(hash)) unique.set(hash, text);
  }
  return [...unique.values()];
}

/** Links the selected quotes to the user-assigned role, preserving all supporting CVs. */
export async function saveSelectedExcerpts(
  connection: PoolConnection,
  userId: number,
  roleId: number,
  cv: Cv,
  category: CareerFactCategory,
  excerpts: string[],
): Promise<void> {
  const name = cvName(cv);
  for (const text of excerpts) {
    const [fact] = await connection.query<ResultSetHeader>(
      `INSERT INTO career_facts (user_id,role_id,category,fact_text,fact_hash,source_type,source_cv_id,source_document_name,source_excerpt,user_confirmed)
       VALUES (?,?,?,?,?,'cv',?,?,?,0) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id),archived_at=NULL`,
      [userId, roleId, category, text, careerTextHash(text), cv.id, name, text],
    );
    await connection.query(
      `INSERT INTO career_fact_sources (user_id,fact_id,source_cv_id,source_document_name,source_excerpt)
       VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE source_document_name=VALUES(source_document_name),source_excerpt=VALUES(source_excerpt)`,
      [userId, fact.insertId, cv.id, name, text],
    );
  }
}

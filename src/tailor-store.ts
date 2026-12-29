import { randomUUID } from 'node:crypto';
import type { Pool, ResultSetHeader, RowDataPacket } from './db';
import { revisionGroupKey } from './tailoring';
import type { TailorInput, TailorOptions } from './tailor-form';
import type { Draft } from './tailor-draft';
import type { JobApplication, Tailored } from './types';

/** Resolves a tracked job only for its owner, without requiring the rest of the application list. */
export async function jobForTailoring(
  pool: Pool,
  userId: number,
  applicationId: number,
): Promise<JobApplication | undefined> {
  if (!Number.isSafeInteger(applicationId) || applicationId < 1) return undefined;
  const [rows] = await pool.query<JobApplication[]>(
    'SELECT id,company_name,job_title,job_description,cv_document_id,tailored_cv_id FROM job_applications WHERE user_id=? AND id=?',
    [userId, applicationId],
  );
  return rows[0];
}

/** Recovers an unversioned root when comparing or creating revisions of a legacy pack. */
export function legacyRevisionRootId(groupKey: string): number {
  const id = groupKey.startsWith('legacy-') ? Number(groupKey.slice(7)) : -1;
  return Number.isSafeInteger(id) && id > 0 ? id : -1;
}

/** Returns only the owner’s source text, including archived sources solely for a retained revision. */
export async function sourceCvText(
  pool: Pool,
  userId: number,
  cvId: number,
  retained = false,
): Promise<string | undefined> {
  if (!Number.isSafeInteger(cvId) || cvId <= 0) return undefined;
  const [cvs] = await pool.query<RowDataPacket[]>(
    `SELECT c.extracted_text FROM cv_documents c
    LEFT JOIN document_metadata dm ON dm.user_id=c.user_id AND dm.document_type='master_cv' AND dm.document_id=c.id
    WHERE c.user_id=? AND c.id=? ${retained ? '' : 'AND dm.archived_at IS NULL'}`,
    [userId, cvId],
  );
  return cvs[0]?.extracted_text;
}

/** Commits the finished draft only while its source is valid, without holding locks during the provider call. */
export async function saveDraft(
  pool: Pool,
  userId: number,
  input: TailorInput,
  options: TailorOptions,
  draft: Draft,
  source: string,
  parent?: Tailored,
): Promise<string> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const group = parent ? revisionGroupKey(parent.id, parent.revision_group_key) : randomUUID();
    // Serialise revisions started from different parents before locking individual versions.
    if (parent) await connection.query('SELECT id FROM users WHERE id=? FOR UPDATE', [userId]);
    // Only lock a stored document. An absent metadata row means it has never been archived.
    const table = parent ? 'tailored_cvs' : 'cv_documents';
    const [active] = await connection.query<RowDataPacket[]>(
      `SELECT d.id FROM ${table} d WHERE d.id=? AND d.user_id=?
       AND NOT EXISTS (
         SELECT 1 FROM document_metadata dm
         WHERE dm.user_id=d.user_id AND dm.document_type=? AND dm.document_id=d.id AND dm.archived_at IS NOT NULL
       ) FOR UPDATE`,
      [parent?.id ?? input.cvId, userId, parent ? 'tailored_cv' : 'master_cv'],
    );
    if (!active.length) throw new Error('The source document is unavailable.');
    let version = 1;
    if (parent) {
      const [versions] = await connection.query<RowDataPacket[]>(
        `SELECT revision_number FROM tailored_cvs
        WHERE user_id=? AND (revision_group_key=? OR id=?) FOR UPDATE`,
        [userId, group, legacyRevisionRootId(group)],
      );
      version = Math.max(...versions.map((row) => row.revision_number), 1) + 1;
    }
    const { controls, application } = options;
    const [saved] = await connection.query<ResultSetHeader>(
      `INSERT INTO tailored_cvs (
      user_id,source_cv_id,source_mode,career_snapshot,job_description,tailored_text,change_summary,generation_mode,
      company_name,job_title,model_name,cover_letter_text,parent_tailored_cv_id,revision_group_key,revision_number,
      tailoring_focus,tailoring_tone,cv_framework,tailoring_notes,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())`,
      [
        userId,
        input.cvId,
        input.career ? 'career' : 'cv',
        input.career ? source : null,
        input.description,
        draft.tailoredText,
        draft.summary,
        draft.mode,
        input.company || null,
        input.title || null,
        draft.model,
        draft.coverLetter,
        parent?.id || null,
        group,
        version,
        controls.focus,
        controls.tone,
        options.framework,
        controls.notes || null,
      ],
    );
    let status = '';
    if (application && options.link) {
      // A concurrent tracker edit must never be replaced by a slower generation request.
      const [linked] = await connection.query<ResultSetHeader>(
        `UPDATE job_applications
        SET tailored_cv_id=?, cv_document_id=?, job_description=COALESCE(job_description,?), updated_at=NOW()
        WHERE user_id=? AND id=? AND tailored_cv_id <=> ? AND cv_document_id <=> ?
        AND company_name=? AND job_title=? AND job_description <=> ?`,
        [
          saved.insertId,
          input.cvId,
          input.description,
          userId,
          application.id,
          parent?.id || null,
          application.cv_document_id,
          application.company_name,
          application.job_title,
          application.job_description ?? null,
        ],
      );
      status = linked.affectedRows === 1 ? '?applicationUpdated=1' : '?applicationUpdated=conflict';
    }
    await connection.commit();
    return `/tailored/${saved.insertId}${status}`;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

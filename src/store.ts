import { RowDataPacket } from 'mysql2/promise';
import { buildCareerKnowledgeText, type CareerKnowledgeRole } from './career';
import { createDatabasePool } from './db';
import { type ProfessionalDocumentContext, type ProfessionalDocumentProfile } from './documents';
import type { User, Cv, Tailored, UserProfile, DocumentType, CareerRole, CareerFact } from './types';

export const pool = createDatabasePool();

/** Retrieves optional contact details for cover-letter generation and profile editing. */
export async function profileForUser(userId: number): Promise<UserProfile | null> {
  const [rows] = await pool.query<UserProfile[]>('SELECT * FROM user_profiles WHERE user_id=?', [userId]);
  return rows[0] || null;
}

/** Maps stored user identity and profile fields into the document renderer's factual contact model. */
export function professionalDocumentProfile(user: User, profile: UserProfile | null): ProfessionalDocumentProfile {
  return {
    fullName: profile?.full_name,
    email: user.email,
    phone: profile?.phone,
    addressLine1: profile?.address_line_1,
    addressLine2: profile?.address_line_2,
    city: profile?.city,
    region: profile?.region,
    postalCode: profile?.postal_code,
    country: profile?.country,
    linkedinUrl: profile?.linkedin_url,
    portfolioUrl: profile?.portfolio_url,
  };
}

/** Reads a generated document's immutable contact snapshot and rejects malformed legacy values. */
export function storedDocumentProfile(value: string | null | undefined): ProfessionalDocumentProfile | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? (parsed as ProfessionalDocumentProfile) : null;
  } catch {
    return null;
  }
}

/** Builds the complete render context shared by CV and cover-letter downloads and email attachments. */
export function professionalDocumentContext(
  kind: 'cv' | 'cover_letter',
  user: User,
  profile: UserProfile | null,
  output: Tailored,
): ProfessionalDocumentContext {
  return {
    kind,
    profile: professionalDocumentProfile(user, profile),
    companyName: output.company_name,
    jobTitle: output.job_title,
    createdAt: output.created_at,
  };
}

/** Returns active master CV summaries with their optional user-defined names. */
export async function activeCvsForUser(userId: number): Promise<Cv[]> {
  const [rows] = await pool.query<Cv[]>(
    "SELECT c.id,c.original_filename,c.version_number,c.source_mode,c.generation_focus,c.generation_summary,c.created_at,dm.display_name AS document_name FROM cv_documents c LEFT JOIN document_metadata dm ON dm.user_id=c.user_id AND dm.document_type='master_cv' AND dm.document_id=c.id WHERE c.user_id=? AND dm.archived_at IS NULL ORDER BY c.created_at DESC,c.id DESC",
    [userId],
  );
  return rows;
}

/** Returns active tailored application-pack summaries with their optional user-defined names. */
export async function activeTailoredForUser(userId: number): Promise<Tailored[]> {
  const [rows] = await pool.query<Tailored[]>(
    "SELECT t.id,t.source_cv_id,(LENGTH(t.cover_letter_text)>0) AS has_cover_letter,t.company_name,t.job_title,t.revision_group_key,t.revision_number,t.created_at,c.original_filename,dm.display_name AS document_name FROM tailored_cvs t JOIN cv_documents c ON c.id=t.source_cv_id AND c.user_id=t.user_id LEFT JOIN document_metadata dm ON dm.user_id=t.user_id AND dm.document_type='tailored_cv' AND dm.document_id=t.id WHERE t.user_id=? AND dm.archived_at IS NULL ORDER BY t.created_at DESC,t.id DESC",
    [userId],
  );
  return rows;
}

/** Builds the complete active career evidence snapshot for one user. */
export async function careerKnowledgeForUser(
  userId: number,
): Promise<{ text: string; factCount: number; roleCount: number; roles: CareerKnowledgeRole[] }> {
  const [[roles], [facts]] = await Promise.all([
    pool.query<CareerRole[]>(
      'SELECT id,employer_name,job_title,location,start_date_text,end_date_text,is_current FROM career_roles WHERE user_id=? ORDER BY display_order,id',
      [userId],
    ),
    pool.query<CareerFact[]>(
      'SELECT role_id,category,fact_text,source_document_name,user_confirmed FROM career_facts WHERE user_id=? AND archived_at IS NULL ORDER BY role_id,created_at,id',
      [userId],
    ),
  ]);
  const factMap = new Map<number, CareerFact[]>();
  for (const fact of facts) factMap.set(fact.role_id, [...(factMap.get(fact.role_id) || []), fact]);
  const knowledgeRoles: CareerKnowledgeRole[] = roles.map((role) => ({
    employerName: role.employer_name,
    jobTitle: role.job_title,
    location: role.location,
    startDateText: role.start_date_text,
    endDateText: role.end_date_text,
    isCurrent: Boolean(role.is_current),
    facts: (factMap.get(role.id) || []).map((fact) => ({
      category: fact.category,
      factText: fact.fact_text,
      sourceLabel: fact.source_document_name || 'Imported CV',
      userConfirmed: Boolean(fact.user_confirmed),
    })),
  }));
  return {
    text: buildCareerKnowledgeText(knowledgeRoles),
    factCount: facts.length,
    roleCount: knowledgeRoles.filter((role) => role.facts.length).length,
    roles: knowledgeRoles,
  };
}

/** Converts a user-facing name into a safe, compact download filename stem. */
export function downloadBaseName(value: string, fallback: string): string {
  const cleaned = value
    .replace(/\.(docx|pdf)$/i, '')
    .replace(/[\u0000-\u001f/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

/** Resolves the physical table behind a validated document type. */
export function documentTable(documentType: DocumentType): 'cv_documents' | 'tailored_cvs' {
  return documentType === 'master_cv' ? 'cv_documents' : 'tailored_cvs';
}

/** Converts a public route segment into a closed document-type value. */
export function routeDocumentType(value: string): DocumentType | null {
  if (value === 'master') return 'master_cv';
  if (value === 'tailored') return 'tailored_cv';
  return null;
}

/** Confirms a document exists and belongs to the current user before metadata changes. */
export async function documentBelongsToUser(
  documentType: DocumentType,
  documentId: number,
  userId: number,
): Promise<boolean> {
  if (!Number.isInteger(documentId) || documentId <= 0) return false;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM ${documentTable(documentType)} WHERE id=? AND user_id=?`,
    [documentId, userId],
  );
  return rows.length > 0;
}

/** Reports whether an owned document is currently in recoverable trash. */
export async function documentIsArchived(
  documentType: DocumentType,
  documentId: number,
  userId: number,
): Promise<boolean> {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT document_id FROM document_metadata WHERE user_id=? AND document_type=? AND document_id=? AND archived_at IS NOT NULL',
    [userId, documentType, documentId],
  );
  return rows.length > 0;
}

/** Creates or updates one user-scoped document's recoverable archive state. */
export async function setDocumentArchived(
  documentType: DocumentType,
  documentId: number,
  userId: number,
  archived: boolean,
): Promise<boolean> {
  if (!(await documentBelongsToUser(documentType, documentId, userId))) return false;
  await pool.query(
    'INSERT INTO document_metadata (user_id,document_type,document_id,archived_at) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE archived_at=VALUES(archived_at)',
    [userId, documentType, documentId, archived ? new Date() : null],
  );
  return true;
}

/** Saves a custom document name without altering the original uploaded file. */
export async function renameDocument(
  documentType: DocumentType,
  documentId: number,
  userId: number,
  displayName: string,
): Promise<boolean> {
  if (!(await documentBelongsToUser(documentType, documentId, userId))) return false;
  await pool.query(
    'INSERT INTO document_metadata (user_id,document_type,document_id,display_name) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE display_name=VALUES(display_name)',
    [userId, documentType, documentId, displayName],
  );
  return true;
}

/** Ensures a selected source document belongs to the current user before linking it. */
export async function ownedCvId(id: number, userId: number): Promise<number | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT c.id FROM cv_documents c LEFT JOIN document_metadata dm ON dm.user_id=c.user_id AND dm.document_type='master_cv' AND dm.document_id=c.id WHERE c.id=? AND c.user_id=? AND dm.archived_at IS NULL",
    [id, userId],
  );
  return rows.length ? id : null;
}

/** Ensures a selected tailored document belongs to the current user before linking it. */
export async function ownedTailoredId(id: number, userId: number): Promise<number | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT t.id FROM tailored_cvs t LEFT JOIN document_metadata dm ON dm.user_id=t.user_id AND dm.document_type='tailored_cv' AND dm.document_id=t.id WHERE t.id=? AND t.user_id=? AND dm.archived_at IS NULL",
    [id, userId],
  );
  return rows.length ? id : null;
}

/** Reports whether direct document email delivery is configured. */
export function emailDeliveryConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
}

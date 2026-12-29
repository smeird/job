import { Router, Response } from 'express';
import mammoth from 'mammoth';
import multer from 'multer';
import { requireCsrf } from './auth';
import { masterBuilder } from './career-views';
import { inTransaction, type PoolConnection, type ResultSetHeader, type RowDataPacket } from './db';
import { professionalDocxBuffer, professionalPdfBuffer } from './documents';
import { library, masterPreview, trash } from './library';
import { buildMasterCvText, masterCvGenerationSummary } from './master-cv';
import { page, problem } from './shell';
import {
  pool,
  profileForUser,
  professionalDocumentProfile,
  storedDocumentProfile,
  activeCvsForUser,
  activeTailoredForUser,
  careerKnowledgeForUser,
  downloadBaseName,
  documentTable,
  routeDocumentType,
  documentBelongsToUser,
  documentIsArchived,
  setDocumentArchived,
  renameDocument,
} from './store';
import { tailoringControlsFromInput } from './tailoring';
import type { User, Cv, Tailored } from './types';
import { escapeHtml, cvName, uploadForm } from './view';

export const libraryRoutes = Router();

/** Accept a single Word file and limit the upload before attempting document extraction. */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => callback(null, file.originalname.toLowerCase().endsWith('.docx')),
});

/** Lists master CVs, tailored CVs, and cover letters as a reusable document library. */
libraryRoutes.get('/documents', async (request, response) => {
  const user = response.locals.user as User;
  const [cvs, packs, [counts]] = await Promise.all([
    activeCvsForUser(user.id),
    activeTailoredForUser(user.id),
    pool.query<RowDataPacket[]>(
      'SELECT COUNT(*) AS total FROM document_metadata WHERE user_id=? AND archived_at IS NOT NULL',
      [user.id],
    ),
  ]);
  response.send(page('Documents', library(cvs, packs, Number(counts[0].total), request.query), user));
});

/** Read only trashed file metadata, ordered by removal time in the combined list. */
libraryRoutes.get('/documents/trash', async (request, response) => {
  const user = response.locals.user as User;
  const [[cvs], [packs]] = await Promise.all([
    pool.query<Cv[]>(
      `SELECT c.id,c.original_filename,c.source_mode,c.version_number,c.created_at,
      dm.display_name AS document_name,dm.archived_at FROM document_metadata dm
      JOIN cv_documents c ON c.id=dm.document_id AND c.user_id=dm.user_id
      WHERE dm.user_id=? AND dm.document_type='master_cv' AND dm.archived_at IS NOT NULL`,
      [user.id],
    ),
    pool.query<Tailored[]>(
      `SELECT t.id,t.company_name,t.job_title,t.revision_number,t.created_at,
      c.original_filename,dm.display_name AS document_name,dm.archived_at FROM document_metadata dm
      JOIN tailored_cvs t ON t.id=dm.document_id AND t.user_id=dm.user_id
      JOIN cv_documents c ON c.id=t.source_cv_id AND c.user_id=t.user_id
      WHERE dm.user_id=? AND dm.document_type='tailored_cv' AND dm.archived_at IS NOT NULL`,
      [user.id],
    ),
  ]);
  response.send(page('Document trash', trash(cvs, packs, request.query.saved), user));
});

/** Updates a user-defined name for either kind of owned document. */
libraryRoutes.post('/documents/:type/:id/rename', async (request, response) => {
  const user = response.locals.user as User;
  const documentType = routeDocumentType(String(request.params.type));
  const displayName = String(request.body.displayName || '')
    .trim()
    .slice(0, 255);
  if (!documentType || !displayName) return problem(response, 400, 'Enter a document name.');
  if (!(await renameDocument(documentType, Number(request.params.id), user.id, displayName)))
    return problem(response, 404);
  response.redirect(303, '/documents?saved=name');
});

/** Moves an owned document into recoverable trash without breaking application links. */
libraryRoutes.post('/documents/:type/:id/archive', async (request, response) => {
  const user = response.locals.user as User;
  const documentType = routeDocumentType(String(request.params.type));
  if (!documentType || !(await setDocumentArchived(documentType, Number(request.params.id), user.id, true)))
    return problem(response, 404);
  response.redirect(303, '/documents?saved=archive');
});

/** Restores an owned document from trash to the active library. */
libraryRoutes.post('/documents/:type/:id/restore', async (request, response) => {
  const user = response.locals.user as User;
  const documentType = routeDocumentType(String(request.params.type));
  const documentId = Number(request.params.id);
  if (
    !documentType ||
    !(await documentIsArchived(documentType, documentId, user.id)) ||
    !(await setDocumentArchived(documentType, documentId, user.id, false))
  )
    return problem(response, 404);
  response.redirect(303, '/documents/trash?saved=restore');
});

/** Permanently removes an explicitly confirmed trashed document with dependency safeguards. */
libraryRoutes.post('/documents/:type/:id/delete', async (request, response) => {
  const user = response.locals.user as User;
  const documentType = routeDocumentType(String(request.params.type));
  const documentId = Number(request.params.id);
  if (!documentType || String(request.body.confirmation || '') !== 'DELETE')
    return problem(response, 400, 'Type DELETE to confirm permanent deletion.');
  if (
    !(await documentIsArchived(documentType, documentId, user.id)) ||
    !(await documentBelongsToUser(documentType, documentId, user.id))
  )
    return problem(response, 404);
  if (documentType === 'master_cv') {
    const [dependencies] = await pool.query<RowDataPacket[]>(
      'SELECT COUNT(*) AS total FROM tailored_cvs WHERE source_cv_id=? AND user_id=?',
      [documentId, user.id],
    );
    if (Number(dependencies[0].total) > 0) {
      response.status(409).send(
        page(
          'Document still in use',
          `<section class="empty-state max-w-xl mx-auto mt-10">
    <h1>This CV is still in use</h1>
    <p role="alert">At least one application pack uses this CV. You can restore the CV or leave it in Trash. To delete it permanently, delete the linked packs first.</p>
    <div class="actions"><a class="button-primary" href="/documents/trash">Return to Trash</a><a class="button-secondary" href="/documents">View documents</a></div>
  </section>`,
          user,
        ),
      );
      return;
    }
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [deleted] = await connection.query<ResultSetHeader>(
      `DELETE FROM ${documentTable(documentType)} WHERE id=? AND user_id=? AND EXISTS (SELECT document_id FROM document_metadata dm WHERE dm.user_id=? AND dm.document_type=? AND dm.document_id=? AND dm.archived_at IS NOT NULL)`,
      [documentId, user.id, user.id, documentType, documentId],
    );
    if (deleted.affectedRows !== 1) throw new Error('Document archive state changed before deletion.');
    await connection.query('DELETE FROM document_metadata WHERE user_id=? AND document_type=? AND document_id=?', [
      user.id,
      documentType,
      documentId,
    ]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  response.redirect(303, '/documents/trash?saved=delete');
});

/** Keep the selected job and destination intact when retrying an unreadable Word file. */
function uploadRetry(response: Response, next: 'tailor' | 'documents', applicationId: number, error: string) {
  return response.status(400).send(
    page(
      'Upload CV',
      `<div class="max-w-xl mx-auto">
    <div class="page-heading"><div><h1>Choose another CV</h1><p role="alert">${escapeHtml(error)}</p></div></div>
    <section class="panel p-6">${uploadForm(next, applicationId)}</section></div>`,
      response.locals.user,
    ),
  );
}

/** Lock the owner while assigning the next version shared by uploads and generated CVs. */
async function nextCvVersion(connection: PoolConnection, userId: number): Promise<number> {
  await connection.query('SELECT id FROM users WHERE id=? FOR UPDATE', [userId]);
  const [versions] = await connection.query<RowDataPacket[]>(
    'SELECT COALESCE(MAX(version_number),0)+1 AS next_version FROM cv_documents WHERE user_id=?',
    [userId],
  );
  return Number(versions[0].next_version);
}

/** Store the exact original and readable source in a locked version, then resume the user's task. */
libraryRoutes.post('/cvs', upload.single('cv'), requireCsrf, async (request, response) => {
  const user = response.locals.user as User;
  const applicationId = Number(request.body.applicationId);
  const next = request.body.next === 'tailor' ? 'tailor' : 'documents';
  if (!request.file) return uploadRetry(response, next, applicationId, 'Select a Word file ending in .docx.');
  let text: string;
  try {
    text = (await mammoth.extractRawText({ buffer: request.file.buffer })).value.trim();
  } catch {
    return uploadRetry(
      response,
      next,
      applicationId,
      'We could not read this file. Save it as an unprotected Word document and try again.',
    );
  }
  if (!text)
    return uploadRetry(
      response,
      next,
      applicationId,
      'This file has no readable text. Use a CV with selectable text.',
    );
  const file = request.file;
  const id = await inTransaction(pool, async (connection) => {
    const version = await nextCvVersion(connection, user.id);
    const [created] = await connection.query<ResultSetHeader>(
      `INSERT INTO cv_documents
      (user_id,original_filename,mime_type,original_docx,extracted_text,version_number,source_mode,created_at)
      VALUES (?,?,?,?,?,?,'upload',NOW())`,
      [
        user.id,
        file.originalname.slice(0, 255),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        file.buffer,
        text,
        version,
      ],
    );
    return created.insertId;
  });
  if (next === 'tailor') {
    const job = Number.isSafeInteger(applicationId) && applicationId > 0 ? `&applicationId=${applicationId}` : '';
    return response.redirect(303, `/tailor?cvId=${id}${job}`);
  }
  response.redirect(303, `/documents?master=uploaded&cvId=${id}`);
});

/** Lists the included facts and contact identity before creating an immutable CV. */
libraryRoutes.get('/cvs/generate', async (_request, response) => {
  const user = response.locals.user as User;
  const [knowledge, profile] = await Promise.all([careerKnowledgeForUser(user.id), profileForUser(user.id)]);
  response.send(page('Create master CV', masterBuilder(knowledge, profile?.full_name || null, user.email), user));
});

/** Creates an immutable, user-owned master CV from the complete active career-evidence snapshot. */
libraryRoutes.post('/cvs/generate', async (request, response) => {
  const user = response.locals.user as User;
  const knowledge = await careerKnowledgeForUser(user.id);
  if (!knowledge.factCount)
    return problem(response, 400, 'Add or import active career facts before creating a master CV.');
  const documentName = String(request.body.documentName || '')
    .trim()
    .slice(0, 255);
  if (!documentName) return problem(response, 400, 'Enter a document name.');
  const focus = tailoringControlsFromInput(request.body.focus, 'professional', '').focus;
  const text = buildMasterCvText(knowledge.roles, focus);
  const profile = professionalDocumentProfile(user, await profileForUser(user.id));
  const docx = await professionalDocxBuffer(text, { kind: 'cv', profile, createdAt: new Date() });
  const summary = masterCvGenerationSummary(knowledge.roles, focus);
  // Allocate the next version and its display name in a single locked transaction.
  const id = await inTransaction(pool, async (connection) => {
    const version = await nextCvVersion(connection, user.id);
    const [created] = await connection.query<ResultSetHeader>(
      "INSERT INTO cv_documents (user_id,original_filename,mime_type,original_docx,extracted_text,version_number,source_mode,career_snapshot,generation_focus,generation_summary,profile_snapshot,created_at) VALUES (?,?,?,?,?,?,'career',?,?,?,?,NOW())",
      [
        user.id,
        `job-tune-master-cv-v${version}.docx`,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        docx,
        text,
        version,
        knowledge.text,
        focus,
        summary,
        JSON.stringify(profile),
      ],
    );
    await connection.query(
      "INSERT INTO document_metadata (user_id,document_type,document_id,display_name,created_at,updated_at) VALUES (?,'master_cv',?,?,NOW(),NOW())",
      [user.id, created.insertId, documentName],
    );
    return created.insertId;
  });
  response.redirect(`/documents?master=created&cvId=${id}`);
});

/** Show the source without reading the original binary or exposing another account’s files. */
libraryRoutes.get('/cvs/:id', async (request, response) => {
  const user = response.locals.user as User;
  const [rows] = await pool.query<Cv[]>(
    `SELECT c.id, c.original_filename, c.created_at, c.version_number, c.generation_summary,
    c.extracted_text, dm.display_name AS document_name FROM cv_documents c
    LEFT JOIN document_metadata dm ON dm.user_id=c.user_id AND dm.document_type='master_cv' AND dm.document_id=c.id
    WHERE c.user_id=? AND c.id=? AND dm.archived_at IS NULL`,
    [user.id, Number(request.params.id)],
  );
  if (!rows.length) return problem(response, 404);
  response.send(page('Master CV', masterPreview(rows[0]), user));
});

/** Downloads the exact original DOCX only for its owning user. */
libraryRoutes.get('/cvs/:id/download', async (request, response) => {
  const user = response.locals.user as User;
  const [rows] = await pool.query<
    (RowDataPacket & {
      original_filename: string;
      mime_type: string;
      original_docx: Buffer;
      document_name: string | null;
    })[]
  >(
    "SELECT c.original_filename,c.mime_type,c.original_docx,dm.display_name AS document_name FROM cv_documents c LEFT JOIN document_metadata dm ON dm.user_id=c.user_id AND dm.document_type='master_cv' AND dm.document_id=c.id WHERE c.id=? AND c.user_id=?",
    [Number(request.params.id), user.id],
  );
  if (!rows.length) return problem(response, 404);
  const filename = rows[0].document_name
    ? `${downloadBaseName(rows[0].document_name, 'master-cv')}.docx`
    : rows[0].original_filename;
  response.type(rows[0].mime_type).attachment(filename).send(rows[0].original_docx);
});

/** Renders a user-owned master CV as PDF using its saved contact snapshot when available. */
libraryRoutes.get('/cvs/:id/download.pdf', async (request, response) => {
  const user = response.locals.user as User;
  const [rows] = await pool.query<Cv[]>(
    "SELECT c.id,c.original_filename,c.extracted_text,c.profile_snapshot,c.created_at,dm.display_name AS document_name FROM cv_documents c LEFT JOIN document_metadata dm ON dm.user_id=c.user_id AND dm.document_type='master_cv' AND dm.document_id=c.id WHERE c.id=? AND c.user_id=?",
    [Number(request.params.id), user.id],
  );
  if (!rows.length) return problem(response, 404);
  const cv = rows[0];
  const profile =
    storedDocumentProfile(cv.profile_snapshot) || professionalDocumentProfile(user, await profileForUser(user.id));
  const filename = `${downloadBaseName(cvName(cv), 'master-cv')}.pdf`;
  response
    .type('application/pdf')
    .attachment(filename)
    .send(await professionalPdfBuffer(cv.extracted_text, { kind: 'cv', profile, createdAt: cv.created_at }));
});

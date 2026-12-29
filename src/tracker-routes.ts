import { Router } from 'express';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { page, problem } from './shell';
import {
  pool,
  activeCvsForUser,
  activeTailoredForUser,
  documentBelongsToUser,
  ownedCvId,
  ownedTailoredId,
} from './store';
import {
  applicationDetails,
  applicationForm,
  applicationProgress,
  trackerQuery,
  trackerScreen,
  type TrackedApplication,
} from './tracker';
import type { User, JobApplication, ApplicationFormData } from './types';
import { formatDate } from './view';

export const trackerRoutes = Router();

/** Accepts only absolute HTTP(S) URLs for saved external links. */
function safeUrl(value: string): string | null {
  if (!value.trim()) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Shares the searchable tracker query across list and timeline views, without loading private notes or adverts. */
trackerRoutes.get(['/applications', '/applications/timeline'], async (request, response) => {
  const user = response.locals.user as User;
  const query = trackerQuery(request.query, request.path.replace(/\/$/, '') === '/applications/timeline');
  const order = query.timeline ? 'application_date DESC, created_at DESC' : 'updated_at DESC';
  const [rows] = await pool.query<JobApplication[]>(
    `SELECT id, company_name, job_title, location, status, application_date, follow_up_date, cv_document_id, tailored_cv_id
     FROM job_applications WHERE user_id=? ORDER BY ${order}, id DESC`,
    [user.id],
  );
  response.send(page(query.timeline ? 'Application timeline' : 'Applications', trackerScreen(rows, query), user));
});

/** Provides an empty form, or pre-fills it from one active pack owned by this user. */
trackerRoutes.get(['/applications/new', '/applications/from/:tailoredId'], async (request, response) => {
  const user = response.locals.user as User;
  const [cvs, outputs] = await Promise.all([activeCvsForUser(user.id), activeTailoredForUser(user.id)]);
  const initial: ApplicationFormData = {};
  if (request.params.tailoredId) {
    const output = outputs.find((item) => item.id === Number(request.params.tailoredId));
    if (!output) return problem(response, 404);
    const [descriptions] = await pool.query<RowDataPacket[]>(
      'SELECT job_description FROM tailored_cvs WHERE id=? AND user_id=?',
      [output.id, user.id],
    );
    if (!descriptions.length) return problem(response, 404);
    initial.company_name = output.company_name;
    initial.job_title = output.job_title;
    initial.job_description = descriptions[0].job_description;
    initial.status = 'preparing';
    initial.cv_document_id = cvs.find((item) => item.id === output.source_cv_id)?.id;
    initial.tailored_cv_id = output.id;
  }
  response.send(page('Add application', applicationForm(initial, cvs, outputs), user));
});

/** Finds a single application without leaking another account's saved files or display names. */
trackerRoutes.get('/applications/:id', async (request, response) => {
  const user = response.locals.user as User;
  const [rows] = await pool.query<TrackedApplication[]>(
    `SELECT a.*, COALESCE(m.display_name,c.original_filename) AS original_filename,
       COALESCE(p.display_name,t.job_title) AS tailored_job_title, t.revision_number,
       m.archived_at AS master_archived, p.archived_at AS pack_archived
     FROM job_applications a
     LEFT JOIN cv_documents c ON c.id=a.cv_document_id AND c.user_id=a.user_id
     LEFT JOIN tailored_cvs t ON t.id=a.tailored_cv_id AND t.user_id=a.user_id
     LEFT JOIN document_metadata m ON m.user_id=a.user_id AND m.document_id=c.id AND m.document_type='master_cv'
     LEFT JOIN document_metadata p ON p.user_id=a.user_id AND p.document_id=t.id AND p.document_type='tailored_cv'
     WHERE a.id=? AND a.user_id=?`,
    [Number(request.params.id), user.id],
  );
  if (!rows.length) return problem(response, 404);
  const application = rows[0];
  application.source_url = safeUrl(application.source_url || '');
  const message =
    request.query.saved === 'progress'
      ? 'Progress updated.'
      : request.query.saved === '1'
        ? 'Application saved.'
        : '';
  response.send(page('Application details', applicationDetails(application, message), user));
});

/** Shows only the owner's application and document choices for editing. */
trackerRoutes.get('/applications/:id/edit', async (request, response) => {
  const user = response.locals.user as User;
  const [[rows], cvs, outputs] = await Promise.all([
    pool.query<JobApplication[]>('SELECT * FROM job_applications WHERE id=? AND user_id=?', [
      Number(request.params.id),
      user.id,
    ]),
    activeCvsForUser(user.id),
    activeTailoredForUser(user.id),
  ]);
  if (!rows.length) return problem(response, 404);
  response.send(page('Edit application', applicationForm(rows[0], cvs, outputs), user));
});

/** Records an explicit submission today without changing existing reminders or overwriting a later stage. */
trackerRoutes.post('/applications/:id/applied', async (request, response) => {
  const user = response.locals.user as User;
  const id = Number(request.params.id);
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE job_applications SET status='applied', application_date=?
     WHERE id=? AND user_id=? AND application_date IS NULL AND status IN ('interested','preparing')`,
    [formatDate(new Date(), true), id, user.id],
  );
  if (!result.affectedRows) return problem(response, 404);
  response.redirect(303, `/applications/${id}?saved=progress`);
});

/** Updates dates and stage separately so an open tab cannot overwrite new notes or a linked pack. */
trackerRoutes.post('/applications/:id/progress', async (request, response) => {
  const user = response.locals.user as User;
  const id = Number(request.params.id);
  const { status, submitted, followUp, error } = applicationProgress(request.body);
  if (error) return problem(response, 400, error);
  const [result] = await pool.query<ResultSetHeader>(
    'UPDATE job_applications SET status=?,application_date=?,follow_up_date=? WHERE id=? AND user_id=?',
    [status, submitted, followUp, id, user.id],
  );
  if (!result.affectedRows) return problem(response, 404);
  response.redirect(303, `/applications/${id}?saved=progress`);
});

/** Creates or edits a role, validating the user and preserving archived links already on that role. */
trackerRoutes.post(['/applications', '/applications/:id'], async (request, response) => {
  const user = response.locals.user as User;
  const body = request.body;
  let previous: JobApplication | undefined;
  if (request.params.id) {
    const [rows] = await pool.query<JobApplication[]>('SELECT * FROM job_applications WHERE id=? AND user_id=?', [
      Number(request.params.id),
      user.id,
    ]);
    if (!rows.length) return problem(response, 404);
    previous = rows[0];
  }
  const requestedCv = Number(body.cvDocumentId);
  const requestedPack = Number(body.tailoredCvId);
  const [cvId, packId] = await Promise.all([
    requestedCv === previous?.cv_document_id && (await documentBelongsToUser('master_cv', requestedCv, user.id))
      ? requestedCv
      : ownedCvId(requestedCv, user.id),
    requestedPack === previous?.tailored_cv_id &&
    (await documentBelongsToUser('tailored_cv', requestedPack, user.id))
      ? requestedPack
      : ownedTailoredId(requestedPack, user.id),
  ]);
  const company = String(body.companyName || '')
    .trim()
    .slice(0, 255);
  const role = String(body.jobTitle || '')
    .trim()
    .slice(0, 255);
  const location =
    String(body.location || '')
      .trim()
      .slice(0, 255) || null;
  const notes =
    String(body.notes || '')
      .trim()
      .slice(0, 10000) || null;
  const description = String(body.jobDescription ?? previous?.job_description ?? '').trim() || null;
  const link = String(body.sourceUrl || '').trim();
  const url = safeUrl(link);
  const { status, submitted, followUp, error } = applicationProgress({
    ...body,
    status: body.status ?? previous?.status ?? 'interested',
  });
  let warning = error;
  if (!company || !role) warning = 'Enter both a company and a role title.';
  else if (link && (!url || url.length > 1000))
    warning = 'Use an http or https job advert link up to 1,000 characters long.';
  else if ((body.cvDocumentId && !cvId) || (body.tailoredCvId && !packId))
    warning = 'A document is unavailable. Check the linked documents before saving.';
  if (warning) {
    const [cvs, outputs] = await Promise.all([activeCvsForUser(user.id), activeTailoredForUser(user.id)]);
    const draft: ApplicationFormData = {
      id: previous?.id,
      company_name: company,
      job_title: role,
      location,
      source_url: link,
      notes,
      job_description: description,
      status: status ?? previous?.status,
      application_date: submitted,
      follow_up_date: followUp,
      cv_document_id: cvId,
      tailored_cv_id: packId,
    };
    return response
      .status(400)
      .send(
        page(
          previous ? 'Edit application' : 'Add application',
          applicationForm(draft, cvs, outputs, warning),
          user,
        ),
      );
  }
  const values = [company, role, location, url, description, status, submitted, followUp, cvId, packId, notes];
  if (previous) {
    await pool.query(
      `UPDATE job_applications SET company_name=?,job_title=?,location=?,source_url=?,job_description=?,status=?,
       application_date=?,follow_up_date=?,cv_document_id=?,tailored_cv_id=?,notes=? WHERE id=? AND user_id=?`,
      [...values, previous.id, user.id],
    );
    return response.redirect(303, `/applications/${previous.id}?saved=1`);
  }
  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO job_applications (user_id,company_name,job_title,location,source_url,job_description,status,
     application_date,follow_up_date,cv_document_id,tailored_cv_id,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [user.id, ...values],
  );
  if (body.next === 'tailor' && !packId)
    return response.redirect(303, `/tailor?applicationId=${result.insertId}${cvId ? `&cvId=${cvId}` : ''}`);
  response.redirect(303, `/applications/${result.insertId}?saved=1`);
});

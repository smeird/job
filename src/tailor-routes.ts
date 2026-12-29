import { Router, Request, Response } from 'express';
import { RowDataPacket } from './db';
import nodemailer from 'nodemailer';
import { cvFrameworkFromInput } from './cv-frameworks';
import { professionalDocxBuffer, professionalPdfBuffer } from './documents';
import {
  cachedModelCatalogue,
  availableModels,
  markModelUnavailable,
  modelDiscoveryEnabled,
  preferredModel,
} from './models';
import { ModelUnavailableError } from './structured-output';
import { page, problem } from './shell';
import {
  pool,
  profileForUser,
  professionalDocumentProfile,
  professionalDocumentContext,
  activeCvsForUser,
  careerKnowledgeForUser,
  downloadBaseName,
  emailDeliveryConfigured,
} from './store';
import { createDraft } from './tailor-draft';
import {
  firstCv,
  revisionForm,
  storedPresentation,
  tailorForm,
  type TailorInput,
  type TailorOptions,
} from './tailor-form';
import { comparePacks, packReview } from './tailor-pack';
import { jobForTailoring, legacyRevisionRootId, saveDraft, sourceCvText } from './tailor-store';
import { revisionGroupKey, tailoringControlsFromInput } from './tailoring';
import type { User, Tailored, JobApplication, UserProfile } from './types';
import { tailoredName } from './view';

export const tailorRoutes = Router();

/** Sends a tailored application pack through the configured SMTP relay. */
async function sendApplicationPack(
  recipient: string,
  subject: string,
  message: string,
  user: User,
  profile: UserProfile | null,
  output: Tailored,
  includeCv: boolean,
  includeCoverLetter: boolean,
): Promise<void> {
  if (!emailDeliveryConfigured()) throw new Error('SMTP delivery is not configured.');
  // Support both the original cloud relay's STARTTLS configuration and implicit TLS.
  const username = process.env.SMTP_USER || process.env.SMTP_USERNAME;
  const secure = process.env.SMTP_SECURE === 'true';
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure,
    requireTLS: !secure && process.env.SMTP_TLS === 'true',
    auth: username ? { user: username, pass: process.env.SMTP_PASSWORD } : undefined,
  });
  const attachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
  const baseName = downloadBaseName(tailoredName(output), 'job-tune');
  if (includeCv)
    attachments.push({
      filename: `${baseName}-cv.docx`,
      content: await professionalDocxBuffer(
        output.tailored_text,
        professionalDocumentContext('cv', user, profile, output),
      ),
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  if (includeCoverLetter && output.cover_letter_text)
    attachments.push({
      filename: `${baseName}-cover-letter.docx`,
      content: await professionalDocxBuffer(
        output.cover_letter_text,
        professionalDocumentContext('cover_letter', user, profile, output),
      ),
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  await transport.sendMail({ from: process.env.SMTP_FROM, to: recipient, subject, text: message, attachments });
}

/** Loads presentation defaults on first visit and preserves submitted settings when retrying. */
async function tailoringOptions(
  userId: number,
  request: Request,
  application?: JobApplication,
  parent?: Tailored,
): Promise<TailorOptions> {
  const catalogue = await cachedModelCatalogue();
  const models = await availableModels(catalogue);
  const stored = parent ? storedPresentation(parent) : null;
  const post = request.method === 'POST';
  const model = post ? String(request.body.model || '') : stored?.model;
  return {
    application,
    letter: post ? String(request.body.localLetter || '').trim() : parent?.cover_letter_text || '',
    link: Boolean(application && (!post || request.body.replaceApplication === '1')),
    ai: Boolean(process.env.OPENAI_API_KEY),
    discovery: modelDiscoveryEnabled(),
    models,
    newModels: catalogue?.newModelIds,
    model: model && models.includes(model) ? model : await preferredModel(userId, models),
    framework: post ? cvFrameworkFromInput(request.body.cvFramework) : stored?.framework || 'experience_led',
    controls:
      !post && stored
        ? stored.controls
        : tailoringControlsFromInput(request.body?.focus, request.body?.tone, request.body?.tailoringNotes),
  };
}

/** Presents the same builder for all sources and keeps a saved role or selected CV in context. */
async function showTailorForm(request: Request, response: Response, error?: string, status = 200): Promise<void> {
  const user = response.locals.user as User;
  const post = request.method === 'POST';
  const fields = post ? request.body : request.query;
  const [cvs, application, [counts]] = await Promise.all([
    activeCvsForUser(user.id),
    jobForTailoring(pool, user.id, Number(fields.applicationId)),
    pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) facts, COUNT(DISTINCT f.role_id) roles FROM career_facts f
      JOIN career_roles r ON r.id=f.role_id AND r.user_id=f.user_id WHERE f.user_id=? AND f.archived_at IS NULL`,
      [user.id],
    ),
  ]);
  if (fields.applicationId && !application) {
    problem(response, 404);
    return;
  }
  // PostgreSQL can return aggregate counts as strings, including the truthy string "0".
  const facts = Number(counts[0].facts);
  const roles = Number(counts[0].roles);
  if (!cvs.length) {
    response.status(status).send(page('Tailor your CV', firstCv(application, Boolean(facts)), user));
    return;
  }
  const options = await tailoringOptions(user.id, request, application);
  options.error = error;
  if (application?.tailored_cv_id) {
    options.application = undefined;
    options.error ||= 'This application already has a pack. You can still create separate documents here.';
  }
  const input: TailorInput = {
    career: request.path === '/tailor/knowledge' || fields.sourceMode === 'career',
    cvId: Number(fields.cvId || fields.cv || application?.cv_document_id || cvs[0].id),
    company: post ? String(fields.companyName || '') : application?.company_name || '',
    title: post ? String(fields.jobTitle || '') : application?.job_title || '',
    description: post ? String(fields.jobDescription || '') : application?.job_description || '',
  };
  response.status(status).send(page('Tailor your CV', tailorForm(input, options, cvs, facts, roles), user));
}

/** Supports both existing entry points while sharing controls, validation and rendering. */
tailorRoutes.get(['/tailor', '/tailor/knowledge'], async (request, response) => {
  await showTailorForm(request, response);
});

/** Uses only the selected owner’s CV or exact career snapshot, then optionally links the saved result. */
tailorRoutes.post(['/tailor', '/tailor/knowledge'], async (request, response) => {
  const user = response.locals.user as User;
  const input: TailorInput = {
    career: request.path === '/tailor/knowledge' || request.body.sourceMode === 'career',
    cvId: Number(request.body.cvId),
    description: String(request.body.jobDescription || '').trim(),
    company: String(request.body.companyName || '')
      .trim()
      .slice(0, 255),
    title: String(request.body.jobTitle || '')
      .trim()
      .slice(0, 255),
  };
  if (!input.company || !input.title || input.description.length < 30) {
    return showTailorForm(
      request,
      response,
      'Enter a company, job title and at least 30 characters of the job description.',
      400,
    );
  }
  const application = await jobForTailoring(pool, user.id, Number(request.body.applicationId));
  if (request.body.applicationId && !application) return problem(response, 404);
  if (application?.tailored_cv_id && request.body.replaceApplication === '1') {
    return showTailorForm(request, response, 'The linked documents have changed.', 409);
  }
  const options = await tailoringOptions(user.id, request, application);
  if (options.ai && (!options.model || options.model !== request.body.model))
    return showTailorForm(request, response, 'That model is no longer available. Choose another model.', 400);
  const text = await sourceCvText(pool, user.id, input.cvId);
  if (!text) return showTailorForm(request, response, 'Choose an active CV with readable text.', 400);
  if (input.career && !options.ai)
    return showTailorForm(request, response, 'AI drafting is unavailable. Choose one CV for a local check.', 503);
  const knowledge = input.career ? await careerKnowledgeForUser(user.id) : null;
  if (knowledge && !knowledge.factCount)
    return showTailorForm(request, response, 'Add facts to your career history or choose one CV.', 400);
  const source = knowledge?.text || text;
  try {
    const draft = await createDraft(
      source,
      input,
      options,
      await profileForUser(user.id),
      process.env.OPENAI_API_KEY,
    );
    response.redirect(await saveDraft(pool, user.id, input, options, draft, source));
  } catch (error) {
    if (error instanceof ModelUnavailableError) {
      markModelUnavailable(options.model);
      return showTailorForm(
        request,
        response,
        'OpenAI rejected that model. Choose another model and try again.',
        502,
      );
    }
    await showTailorForm(
      request,
      response,
      'We couldn’t create your documents. Your entries are still here. Check the source or try again later.',
      502,
    );
  }
});

/** Reads a tailored CV only when its owner is the signed-in user. */
async function outputForUser(id: number, userId: number): Promise<Tailored | null> {
  const [rows] = await pool.query<Tailored[]>(
    "SELECT t.*,c.original_filename,dm.display_name AS document_name,dm.archived_at FROM tailored_cvs t JOIN cv_documents c ON c.id=t.source_cv_id AND t.user_id=c.user_id LEFT JOIN document_metadata dm ON dm.user_id=t.user_id AND dm.document_type='tailored_cv' AND dm.document_id=t.id WHERE t.id=? AND t.user_id=?",
    [id, userId],
  );
  const output = rows[0];
  if (!output) return null;
  // Older imported packs may predate revision numbers and the source discriminator.
  output.revision_number ??= 1;
  output.source_mode ??= 'cv';
  output.job_description ??= '';
  return output;
}

/** Returns every retained revision in the same user-owned comparison group. */
async function revisionHistoryForOutput(output: Tailored, userId: number): Promise<Tailored[]> {
  const groupKey = revisionGroupKey(output.id, output.revision_group_key);
  const legacyRootId = legacyRevisionRootId(groupKey);
  const [rows] = await pool.query<Tailored[]>(
    `SELECT t.id,COALESCE(t.revision_number,1) AS revision_number,t.generation_mode,t.model_name,
      t.tailoring_focus,t.tailoring_tone,t.cv_framework,t.created_at,dm.archived_at
     FROM tailored_cvs t
     LEFT JOIN document_metadata dm ON dm.user_id=t.user_id AND dm.document_type='tailored_cv' AND dm.document_id=t.id
     WHERE t.user_id=? AND (t.revision_group_key=? OR t.id=?)
     ORDER BY COALESCE(t.revision_number,1) DESC,(t.created_at IS NULL),t.created_at DESC,t.id DESC`,
    [userId, groupKey, legacyRootId],
  );
  return rows;
}

/** Returns whether two owned outputs belong to the same re-tailoring comparison group. */
function outputsShareRevisionGroup(left: Tailored, right: Tailored): boolean {
  return (
    revisionGroupKey(left.id, left.revision_group_key) === revisionGroupKey(right.id, right.revision_group_key)
  );
}

/** Displays previews, source comparisons and tracker links exclusively for the owner of this version. */
tailorRoutes.get('/tailored/:id', async (request, response) => {
  const user = response.locals.user as User;
  const output = await outputForUser(Number(request.params.id), user.id);
  if (!output) return problem(response, 404);
  const [history, [applications], profile] = await Promise.all([
    revisionHistoryForOutput(output, user.id),
    pool.query<JobApplication[]>(
      'SELECT id,job_title FROM job_applications WHERE user_id=? AND tailored_cv_id=? ORDER BY (updated_at IS NULL),updated_at DESC,id DESC',
      [user.id, output.id],
    ),
    profileForUser(user.id),
  ]);
  const section = request.query.view;
  const source =
    section !== 'source'
      ? undefined
      : output.source_mode === 'career'
        ? output.career_snapshot || undefined
        : await sourceCvText(pool, user.id, output.source_cv_id, true);
  response.send(
    page(
      'Review application pack',
      packReview(output, {
        history,
        applications,
        profile: professionalDocumentProfile(user, profile),
        email: emailDeliveryConfigured(),
        section,
        source,
        updated: request.query.applicationUpdated,
        sent: request.query.email === 'sent',
      }),
      user,
    ),
  );
});

/** Validates the parent and linked application before either showing or submitting a revision. */
async function revisePack(request: Request, response: Response) {
  const user = response.locals.user as User;
  const output = await outputForUser(Number(request.params.id), user.id);
  if (!output) return problem(response, 404);
  if (output.archived_at)
    return response
      .status(409)
      .send(
        page(
          'Restore application pack',
          '<div class="panel empty-state"><h1>Restore this pack to create another version</h1><a class="button-secondary" href="/documents/trash">Open trash</a></div>',
          user,
        ),
      );
  const post = request.method === 'POST';
  const applicationId = post ? request.body.applicationId : request.query.application;
  const application = await jobForTailoring(pool, user.id, Number(applicationId));
  if (applicationId && application?.tailored_cv_id !== output.id) return problem(response, 404);
  const options = await tailoringOptions(user.id, request, application, output);
  if (output.source_mode === 'career' && (!output.career_snapshot || !options.ai)) {
    return response
      .status(409)
      .send(
        page(
          'Re-tailor application pack',
          `<div class="panel empty-state"><h1>Career drafting is unavailable</h1><p>This version needs its saved career facts and AI drafting.</p><a class="button-secondary" href="/tailored/${output.id}">Back to documents</a></div>`,
          user,
        ),
      );
  }
  const history = await revisionHistoryForOutput(output, user.id);
  const nextVersion = Math.max(...history.map((version) => version.revision_number), 1) + 1;
  if (post && (!options.model || options.model !== request.body.model)) {
    options.error = 'That model is no longer available. Choose another model.';
    response.status(400);
  } else if (post) {
    const input: TailorInput = {
      career: output.source_mode === 'career',
      cvId: output.source_cv_id,
      description: output.job_description,
      company: output.company_name || '',
      title: output.job_title || '',
    };
    const source = input.career ? output.career_snapshot : await sourceCvText(pool, user.id, input.cvId, true);
    if (!source) return problem(response, 409, 'The source is unavailable.');
    try {
      const draft = await createDraft(
        source,
        input,
        options,
        await profileForUser(user.id),
        process.env.OPENAI_API_KEY,
      );
      return response.redirect(await saveDraft(pool, user.id, input, options, draft, source, output));
    } catch (error) {
      if (error instanceof ModelUnavailableError) {
        markModelUnavailable(options.model);
        options.models = await availableModels();
        options.model = await preferredModel(user.id, options.models);
        options.error = 'OpenAI rejected that model. Choose another model and try again.';
      } else {
        options.error = 'We couldn’t create a new version. Your earlier versions are safe. Try again later.';
      }
      response.status(502);
    }
  }
  response.send(page('Re-tailor application pack', revisionForm(output, nextVersion, options), user));
}

tailorRoutes.get('/tailored/:id/retailor', revisePack);
tailorRoutes.post('/tailored/:id/retailor', revisePack);

/** Limits side-by-side differences to two distinct revisions from the same owned pack. */
tailorRoutes.get('/tailored/:id/compare/:otherId', async (request, response) => {
  const user = response.locals.user as User;
  const [left, right] = await Promise.all([
    outputForUser(Number(request.params.id), user.id),
    outputForUser(Number(request.params.otherId), user.id),
  ]);
  if (!left || !right || !outputsShareRevisionGroup(left, right) || left.id === right.id)
    return problem(response, 404);
  response.send(page('Compare versions', comparePacks(left, right, request.query.view), user));
});

/** Generates a requested DOCX or PDF only for the output's owning user. */
tailorRoutes.get('/tailored/:id/download.:format', async (request, response) => {
  const format = String(request.params.format);
  const user = response.locals.user as User;
  const [output, profile] = await Promise.all([
    outputForUser(Number(request.params.id), user.id),
    profileForUser(user.id),
  ]);
  if (!output || !['docx', 'pdf'].includes(format)) return problem(response, 404);
  const safeName = `${downloadBaseName(tailoredName(output), 'job-tune')}-cv`;
  const context = professionalDocumentContext('cv', user, profile, output);
  if (format === 'docx') {
    response
      .type('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      .attachment(`${safeName}.docx`)
      .send(await professionalDocxBuffer(output.tailored_text, context));
    return;
  }
  response
    .type('application/pdf')
    .attachment(`${safeName}.pdf`)
    .send(await professionalPdfBuffer(output.tailored_text, context));
});

/** Generates a cover letter as editable Word or submission-ready PDF. */
tailorRoutes.get('/tailored/:id/cover-letter.:format', async (request, response) => {
  const format = String(request.params.format);
  const user = response.locals.user as User;
  const [output, profile] = await Promise.all([
    outputForUser(Number(request.params.id), user.id),
    profileForUser(user.id),
  ]);
  if (!output?.cover_letter_text || !['docx', 'pdf'].includes(format)) return problem(response, 404);
  const safeName = `${downloadBaseName(tailoredName(output), 'job-tune')}-cover-letter`;
  const context = professionalDocumentContext('cover_letter', user, profile, output);
  if (format === 'docx') {
    response
      .type('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      .attachment(`${safeName}.docx`)
      .send(await professionalDocxBuffer(output.cover_letter_text, context));
    return;
  }
  response
    .type('application/pdf')
    .attachment(`${safeName}.pdf`)
    .send(await professionalPdfBuffer(output.cover_letter_text, context));
});

/** Emails selected Word documents with rate limiting and a minimal delivery audit record. */
tailorRoutes.post('/tailored/:id/email', async (request, response) => {
  const user = response.locals.user as User;
  const output = await outputForUser(Number(request.params.id), user.id);
  if (!emailDeliveryConfigured())
    return problem(
      response,
      503,
      'Email delivery is disabled. You can download your documents to send them yourself.',
    );
  const recipient = String(request.body.recipient || '')
    .trim()
    .toLowerCase();
  const includeCv = request.body.includeCv === '1';
  const includeCoverLetter = request.body.includeCoverLetter === '1';
  if (
    !output ||
    output.archived_at ||
    recipient.length > 255 ||
    !/^[^\s,@;]+@[^\s,@;]+\.[^\s,@;]+$/.test(recipient) ||
    (!includeCv && !includeCoverLetter) ||
    (includeCoverLetter && !output.cover_letter_text)
  )
    return problem(response, 400, 'Choose an active, available document and enter a valid recipient.');
  const [usage] = await pool.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS total FROM sent_document_emails WHERE user_id=? AND created_at>DATE_SUB(NOW(), INTERVAL 1 DAY)',
    [user.id],
  );
  if (Number(usage[0].total) >= 20) return problem(response, 429, 'Daily document email limit reached.');
  const profile = await profileForUser(user.id);
  try {
    await sendApplicationPack(
      recipient,
      String(request.body.subject || '')
        .trim()
        .slice(0, 255) || `Application for ${output.job_title || 'the role'}`,
      String(request.body.message || '')
        .trim()
        .slice(0, 5000),
      user,
      profile,
      output,
      includeCv,
      includeCoverLetter,
    );
  } catch {
    return problem(
      response,
      502,
      'We could not confirm delivery. Check the recipient and your mail service before trying again.',
    );
  }
  await pool.query(
    'INSERT INTO sent_document_emails (user_id,tailored_cv_id,recipient_email,included_cv,included_cover_letter,created_at) VALUES (?,?,?,?,?,NOW())',
    [user.id, output.id, recipient, includeCv ? 1 : 0, includeCoverLetter ? 1 : 0],
  );
  response.redirect(303, `/tailored/${output.id}?email=sent`);
});

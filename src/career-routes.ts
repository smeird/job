import { Router } from 'express';
import { ResultSetHeader, RowDataPacket } from './db';
import {
  careerFactCategory,
  careerTextHash,
  extractCareerProfileWithOpenAi,
  type ExtractedCareerRole,
} from './career';
import { CareerRoleAdminError, mergeCareerRoles, moveCareerRole } from './career-admin';
import {
  careerAdmin,
  careerDetail,
  careerImport,
  careerLibrary,
  careerQuestions,
  newCareerRole,
} from './career-views';
import {
  createCareerRole,
  MAX_CV_SELECTION,
  roleFields,
  saveConfirmedFact,
  saveSelectedExcerpts,
  selectedExcerpts,
} from './career-workspace';
import { inTransaction } from './db';
import {
  cachedModelCatalogue,
  availableModels,
  markModelUnavailable,
  modelDiscoveryEnabled,
  preferredModel,
} from './models';
import { ModelUnavailableError } from './structured-output';
import { page, problem } from './shell';
import { pool, activeCvsForUser } from './store';
import type {
  User,
  Cv,
  CareerRole,
  CareerFact,
  CareerQuestion,
  CareerRoleSource,
  CareerFactSource,
} from './types';
import { cvName, modelOptions } from './view';

export const careerRoutes = Router();

/** Reads one career role only when it belongs to the active user. */
async function careerRoleForUser(roleId: number, userId: number): Promise<CareerRole | null> {
  const [roles] = await pool.query<CareerRole[]>('SELECT * FROM career_roles WHERE id=? AND user_id=?', [
    roleId,
    userId,
  ]);
  return roles[0] || null;
}

/** Persists only server-validated CV excerpts, merging duplicate roles, facts, and questions. */
async function storeExtractedCareerProfile(
  user: User,
  cv: Cv,
  model: string,
  extractedRoles: ExtractedCareerRole[],
): Promise<{ roles: number; facts: number; questions: number }> {
  const connection = await pool.getConnection();
  let roleCount = 0;
  let factCount = 0;
  let questionCount = 0;
  try {
    await connection.beginTransaction();
    for (const [index, extracted] of extractedRoles.entries()) {
      roleCount += 1;
      // Prefer exact dates before undated roles regardless of the database's default NULL sort order.
      const [existing] = await connection.query<RowDataPacket[]>(
        `SELECT id FROM career_roles
         WHERE user_id=? AND LOWER(employer_name)=LOWER(?) AND LOWER(job_title)=LOWER(?)
           AND (start_date_text=? OR start_date_text IS NULL OR ?=1)
         ORDER BY CASE WHEN start_date_text=? THEN 0 WHEN start_date_text IS NULL THEN 1 ELSE 2 END,id
         LIMIT 1`,
        [
          user.id,
          extracted.employerName,
          extracted.jobTitle,
          extracted.startDateText,
          extracted.startDateText === null ? 1 : 0,
          extracted.startDateText,
        ],
      );
      let roleId = Number(existing[0]?.id || 0);
      if (!roleId) {
        const [created] = await connection.query<ResultSetHeader>(
          'INSERT INTO career_roles (user_id,employer_name,job_title,location,start_date_text,end_date_text,is_current,display_order) VALUES (?,?,?,?,?,?,?,?)',
          [
            user.id,
            extracted.employerName,
            extracted.jobTitle,
            extracted.location,
            extracted.startDateText,
            extracted.endDateText,
            extracted.isCurrent ? 1 : 0,
            index,
          ],
        );
        roleId = created.insertId;
      } else {
        await connection.query(
          'UPDATE career_roles SET location=COALESCE(location,?),start_date_text=COALESCE(start_date_text,?),end_date_text=COALESCE(end_date_text,?),is_current=GREATEST(is_current,?) WHERE id=? AND user_id=?',
          [
            extracted.location,
            extracted.startDateText,
            extracted.endDateText,
            extracted.isCurrent ? 1 : 0,
            roleId,
            user.id,
          ],
        );
      }
      await connection.query(
        'INSERT INTO career_role_sources (user_id,role_id,source_cv_id,source_document_name,source_excerpt) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE source_document_name=VALUES(source_document_name),source_excerpt=VALUES(source_excerpt)',
        [user.id, roleId, cv.id, cvName(cv), extracted.roleEvidenceQuote],
      );
      for (const fact of extracted.facts) {
        // A no-op upsert reports different row counts across drivers. Count only new inserts.
        const hash = careerTextHash(fact.evidenceQuote);
        const [created] = await connection.query<ResultSetHeader>(
          'INSERT IGNORE INTO career_facts (user_id,role_id,category,fact_text,fact_hash,source_type,source_cv_id,source_document_name,source_excerpt,user_confirmed) VALUES (?,?,?,?,?,?,?,?,?,0)',
          [
            user.id,
            roleId,
            fact.category,
            fact.evidenceQuote,
            hash,
            'cv',
            cv.id,
            cvName(cv),
            fact.evidenceQuote,
          ],
        );
        let factId = created.insertId;
        if (!created.affectedRows) {
          const [duplicates] = await connection.query<RowDataPacket[]>(
            'SELECT id FROM career_facts WHERE user_id=? AND role_id=? AND fact_hash=? FOR UPDATE',
            [user.id, roleId, hash],
          );
          if (!duplicates.length) throw new Error('Could not save the imported career fact.');
          factId = Number(duplicates[0].id);
        }
        await connection.query(
          'INSERT INTO career_fact_sources (user_id,fact_id,source_cv_id,source_document_name,source_excerpt) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE source_document_name=VALUES(source_document_name),source_excerpt=VALUES(source_excerpt)',
          [user.id, factId, cv.id, cvName(cv), fact.evidenceQuote],
        );
        factCount += created.affectedRows === 1 ? 1 : 0;
      }
      for (const question of extracted.questions) {
        const [created] = await connection.query<ResultSetHeader>(
          "INSERT IGNORE INTO career_questions (user_id,role_id,question_text,rationale,question_hash,status) VALUES (?,?,?,?,?,'open')",
          [user.id, roleId, question.question, question.rationale || null, careerTextHash(question.question)],
        );
        questionCount += created.affectedRows;
      }
    }
    await connection.query(
      'INSERT INTO career_imports (user_id,source_cv_id,model_name,role_count,fact_count,question_count) VALUES (?,?,?,?,?,?)',
      [user.id, cv.id, model, roleCount, factCount, questionCount],
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return { roles: roleCount, facts: factCount, questions: questionCount };
}

/** Loads one user's ordered roles with just the counts shown in the library. */
async function careerRoles(userId: number): Promise<CareerRole[]> {
  const [roles] = await pool.query<CareerRole[]>(
    `
    SELECT r.*,
      (SELECT COUNT(*) FROM career_facts f WHERE f.role_id=r.id AND f.user_id=r.user_id AND f.archived_at IS NULL) AS fact_count,
      (SELECT COUNT(*) FROM career_questions q WHERE q.role_id=r.id AND q.user_id=r.user_id AND q.status='open') AS open_question_count
    FROM career_roles r WHERE r.user_id=? ORDER BY r.display_order,r.id`,
    [userId],
  );
  return roles;
}

/** Shows the most relevant next step for an empty or populated career history. */
careerRoutes.get('/career', async (request, response) => {
  const user = response.locals.user as User;
  const [roles, cvs] = await Promise.all([careerRoles(user.id), activeCvsForUser(user.id)]);
  const message =
    request.query.import === 'empty'
      ? 'No roles could be verified. Select lines from the CV yourself or add a role.'
      : request.query.import === 'complete'
        ? 'Import complete. Review your facts and answer any relevant questions.'
        : request.query.admin === 'deleted'
          ? 'Role deleted. Existing CVs are unchanged.'
          : '';
  response.send(page('Career', careerLibrary(roles, cvs.length > 0, message), user));
});

/** Retrieves just the text of an active user-owned CV for selection or provider extraction. */
async function importSource(userId: number, cvId: number): Promise<Cv | undefined> {
  if (!Number.isSafeInteger(cvId) || cvId <= 0) return;
  const [rows] = await pool.query<Cv[]>(
    `
    SELECT c.id,c.original_filename,c.extracted_text,dm.display_name AS document_name
    FROM cv_documents c LEFT JOIN document_metadata dm
      ON dm.user_id=c.user_id AND dm.document_type='master_cv' AND dm.document_id=c.id
    WHERE c.id=? AND c.user_id=? AND dm.archived_at IS NULL`,
    [cvId, userId],
  );
  return rows[0];
}

/** Makes CV excerpts available even when automated extraction is disabled. */
careerRoutes.get('/career/import', async (request, response) => {
  const user = response.locals.user as User;
  const [cvs, roles] = await Promise.all([activeCvsForUser(user.id), careerRoles(user.id)]);
  const source = await importSource(user.id, Number(request.query.cvId || cvs[0]?.id));
  if (request.query.cvId && !source) return problem(response, 404);
  let options = '';
  if (source && process.env.OPENAI_API_KEY) {
    const catalogue = await cachedModelCatalogue();
    const models = await availableModels(catalogue);
    options = modelOptions(models, await preferredModel(user.id, models), catalogue?.newModelIds);
  }
  const message =
    request.query.issue === 'model'
      ? 'OpenAI rejected that model. Choose another model or select lines below.'
      : request.query.issue === 'provider'
        ? 'AI extraction failed. Try again or choose lines below.'
        : '';
  response.send(
    page(
      'Import career facts',
      careerImport(
        cvs,
        source,
        roles,
        Number(request.query.roleId),
        options,
        message,
        modelDiscoveryEnabled(),
      ),
      user,
    ),
  );
});

/** Adds selected source lines to a new or existing owned role without sending data to a provider. */
careerRoutes.post('/career/import/selected', async (request, response) => {
  const user = response.locals.user as User;
  const source = await importSource(user.id, Number(request.body.cvId));
  if (!source) return problem(response, 404);
  const excerpts = selectedExcerpts(source.extracted_text, request.body.line);
  if (!excerpts.length)
    return problem(response, 400, `Choose 1 to ${MAX_CV_SELECTION} lines from the selected CV.`);
  const role = roleFields(request.body);
  if (!request.body.roleId && !role)
    return problem(response, 400, 'Choose a role or enter a job title and employer.');
  // Lock the selected destination before changing its facts, or create the new role in this transaction.
  const id = await inTransaction(pool, async (connection) => {
    let roleId = Number(request.body.roleId);
    if (request.body.roleId) {
      if (!Number.isSafeInteger(roleId) || roleId < 1) return;
      const [owned] = await connection.query<RowDataPacket[]>(
        'SELECT id FROM career_roles WHERE id=? AND user_id=? FOR UPDATE',
        [roleId, user.id],
      );
      if (!owned.length) return;
    } else if (role) roleId = await createCareerRole(connection, user.id, role);
    await saveSelectedExcerpts(
      connection,
      user.id,
      roleId,
      source,
      careerFactCategory(request.body.category),
      excerpts,
    );
    return roleId;
  });
  if (!id) return problem(response, 404);
  response.redirect(`/career/${id}?saved=import`);
});

/** Extracts and merges only directly grounded career excerpts from an owned active CV. */
careerRoutes.post('/career/import', async (request, response) => {
  const user = response.locals.user as User;
  if (!process.env.OPENAI_API_KEY)
    return problem(response, 503, 'Automatic extraction is unavailable. Choose CV lines manually.');
  const models = await availableModels();
  const model = request.body.model;
  if (typeof model !== 'string' || !models.includes(model))
    return problem(response, 400, 'Choose an available AI model.');
  const source = await importSource(user.id, Number(request.body.cvId));
  if (!source) return problem(response, 404);
  let roles: ExtractedCareerRole[];
  try {
    roles = await extractCareerProfileWithOpenAi(process.env.OPENAI_API_KEY, model, source.extracted_text);
  } catch (error) {
    if (error instanceof ModelUnavailableError) {
      markModelUnavailable(model);
      return response.redirect(`/career/import?cvId=${source.id}&issue=model`);
    }
    return response.redirect(`/career/import?cvId=${source.id}&issue=provider`);
  }
  const counts = await storeExtractedCareerProfile(user, source, model, roles);
  response.redirect(`/career?import=${counts.roles ? 'complete' : 'empty'}`);
});

/** Shows the manual form with an optional first fact. */
careerRoutes.get('/career/new', (_request, response) => {
  response.send(page('Add career role', newCareerRole(), response.locals.user));
});

/** Creates the role and optional first fact together so it is immediately usable on a CV. */
careerRoutes.post('/career', async (request, response) => {
  const user = response.locals.user as User;
  const role = roleFields(request.body);
  if (!role) return problem(response, 400, 'Employer and job title are required.');
  const text = String(request.body.factText || '').trim();
  if (text && (text.length < 3 || text.length > 5000))
    return problem(response, 400, 'Enter a fact between 3 and 5,000 characters.');
  // Save the first fact only against the role created in this transaction.
  const id = await inTransaction(pool, async (connection) => {
    const roleId = await createCareerRole(connection, user.id, role);
    if (text) await saveConfirmedFact(connection, user.id, roleId, request.body.category, text);
    return roleId;
  });
  response.redirect(`/career/${id}?saved=role`);
});

/** Shows ordering and duplicate management for the current user's work history. */
careerRoutes.get('/career/manage', async (_request, response) => {
  const user = response.locals.user as User;
  const roles = await careerRoles(user.id);
  if (!roles.length) return response.redirect('/career');
  response.send(page('Manage career roles', careerLibrary(roles, false, '', true), user));
});

/** Moves one owned role and takes the user back to its new list position. */
careerRoutes.post('/career/:id/move', async (request, response) => {
  const user = response.locals.user as User;
  const direction = request.body.direction;
  const id = Number(request.params.id);
  if (direction !== 'up' && direction !== 'down') return problem(response, 400, 'Choose a valid move direction.');
  try {
    await moveCareerRole(pool, user.id, id, direction);
    response.redirect(`/career/manage#role-${id}`);
  } catch (error) {
    if (error instanceof CareerRoleAdminError && error.code === 'not_found') return problem(response, 404);
    throw error;
  }
});

/** Requires an explicit choice of destination, including employer and dates for similar titles. */
careerRoutes.get('/career/:id/merge', async (request, response) => {
  const user = response.locals.user as User;
  const source = await careerRoleForUser(Number(request.params.id), user.id);
  if (!source) return problem(response, 404);
  const roles = await careerRoles(user.id);
  const targets = roles.filter((role) => role.id !== source.id);
  if (!targets.length) return response.redirect('/career/manage');
  response.send(page('Merge career roles', careerAdmin(source, { targets }), user));
});

/** Atomically combines two distinct roles owned by this account. */
careerRoutes.post('/career/:id/merge', async (request, response) => {
  const user = response.locals.user as User;
  const target = Number(request.body.targetRoleId);
  if (request.body.confirmation !== 'MERGE' || !Number.isSafeInteger(target) || target < 1) {
    return problem(response, 400, 'Choose a destination and type MERGE to confirm.');
  }
  try {
    await mergeCareerRoles(pool, user.id, Number(request.params.id), target);
    response.redirect(`/career/${target}?saved=merged`);
  } catch (error) {
    if (error instanceof CareerRoleAdminError && error.code === 'not_found') return problem(response, 404);
    if (error instanceof CareerRoleAdminError && error.code === 'same_role')
      return problem(response, 400, 'Choose two different roles.');
    throw error;
  }
});

/** Shows the full deletion impact including archived facts and all associated source links. */
careerRoutes.get('/career/:id/delete', async (request, response) => {
  const user = response.locals.user as User;
  const role = await careerRoleForUser(Number(request.params.id), user.id);
  if (!role) return problem(response, 404);
  const [counts] = await pool.query<RowDataPacket[]>(
    `SELECT
    (SELECT COUNT(*) FROM career_facts WHERE user_id=? AND role_id=?) AS facts,
    (SELECT COUNT(*) FROM career_questions WHERE user_id=? AND role_id=?) AS questions,
    (SELECT COUNT(*) FROM career_role_sources WHERE user_id=? AND role_id=?) +
    (SELECT COUNT(*) FROM career_fact_sources fs JOIN career_facts f ON f.user_id=fs.user_id AND f.id=fs.fact_id
       WHERE fs.user_id=? AND f.role_id=?) AS sources`,
    [user.id, role.id, user.id, role.id, user.id, role.id, user.id, role.id],
  );
  const { facts, questions, sources } = counts[0];
  response.send(
    page(
      'Delete career role',
      careerAdmin(role, { facts: Number(facts), questions: Number(questions), sources: Number(sources) }),
      user,
    ),
  );
});

/** Permanently removes one explicitly confirmed owned role and its cascading library data. */
careerRoutes.post('/career/:id/delete', async (request, response) => {
  const user = response.locals.user as User;
  if (request.body.confirmation !== 'DELETE')
    return problem(response, 400, 'Type DELETE to confirm permanent deletion.');
  const [deleted] = await pool.query<ResultSetHeader>('DELETE FROM career_roles WHERE id=? AND user_id=?', [
    Number(request.params.id),
    user.id,
  ]);
  if (deleted.affectedRows !== 1) return problem(response, 404);
  response.redirect('/career?admin=deleted');
});

/** Returns a fixed safe message after changes to a role or question. */
function careerFeedback(saved: unknown): string {
  switch (saved) {
    case 'role':
      return 'Role saved.';
    case 'fact':
      return 'Fact saved.';
    case 'archived':
      return 'Fact archived. You can restore it under Archived facts.';
    case 'restored':
      return 'Fact restored.';
    case 'merged':
      return 'Roles merged. Duplicate facts appear once.';
    case 'answered':
      return 'Answer saved as a fact.';
    case 'dismissed':
      return 'Question dismissed.';
    case 'import':
      return 'Selected facts saved. Duplicate lines appear once.';
    case 'duplicate':
      return 'This fact already exists for this role. Check active and archived facts.';
    default:
      return '';
  }
}

/** Shows and resolves prompts without leaving the user's question list. */
careerRoutes.get('/career/questions', async (request, response) => {
  const user = response.locals.user as User;
  const [questions] = await pool.query<(CareerQuestion & { employer_name: string; job_title: string })[]>(
    `
    SELECT q.*,r.employer_name,r.job_title FROM career_questions q
    JOIN career_roles r ON r.id=q.role_id AND r.user_id=q.user_id
    WHERE q.user_id=? AND q.status='open' ORDER BY r.display_order,q.created_at,q.id`,
    [user.id],
  );
  response.send(page('Career questions', careerQuestions(questions, careerFeedback(request.query.saved)), user));
});

/** Shows the role, live and archived facts, supporting CVs and open questions for its owner. */
careerRoutes.get('/career/:id', async (request, response) => {
  const user = response.locals.user as User;
  const role = await careerRoleForUser(Number(request.params.id), user.id);
  if (!role) return problem(response, 404);
  const [[facts], [questions], [sources], [factSources], cvs] = await Promise.all([
    pool.query<CareerFact[]>(
      'SELECT * FROM career_facts WHERE role_id=? AND user_id=? ORDER BY created_at DESC,id DESC',
      [role.id, user.id],
    ),
    pool.query<CareerQuestion[]>(
      "SELECT * FROM career_questions WHERE role_id=? AND user_id=? AND status='open' ORDER BY created_at,id",
      [role.id, user.id],
    ),
    pool.query<CareerRoleSource[]>(
      'SELECT * FROM career_role_sources WHERE role_id=? AND user_id=? ORDER BY created_at',
      [role.id, user.id],
    ),
    pool.query<CareerFactSource[]>(
      `SELECT fs.* FROM career_fact_sources fs JOIN career_facts f ON f.id=fs.fact_id AND f.user_id=fs.user_id
      WHERE fs.user_id=? AND f.role_id=? ORDER BY fs.created_at,fs.source_cv_id`,
      [user.id, role.id],
    ),
    activeCvsForUser(user.id),
  ]);
  const body = careerDetail(
    role,
    facts,
    questions,
    sources,
    factSources,
    cvs.length > 0,
    careerFeedback(request.query.saved),
  );
  response.send(page('Career role', body, user));
});

/** Updates one owned role while preserving its facts and evidence. */
careerRoutes.post('/career/:id', async (request, response) => {
  const user = response.locals.user as User;
  const role = roleFields(request.body);
  if (!role) return problem(response, 400, 'Employer and job title are required.');
  const id = Number(request.params.id);
  const [result] = await pool.query<ResultSetHeader>(
    'UPDATE career_roles SET employer_name=?,job_title=?,location=?,start_date_text=?,end_date_text=?,is_current=?,summary=? WHERE id=? AND user_id=?',
    [role.employer, role.title, role.location, role.start, role.end, role.current ? 1 : 0, role.summary, id, user.id],
  );
  if (!result.affectedRows) return problem(response, 404);
  response.redirect(`/career/${id}?saved=role`);
});

/** Adds a confirmed fact to an owned role, reviving matching archived facts. */
careerRoutes.post('/career/:id/facts', async (request, response) => {
  const user = response.locals.user as User;
  const role = await careerRoleForUser(Number(request.params.id), user.id);
  if (!role) return problem(response, 404);
  const text = String(request.body.factText || '').trim();
  if (text.length < 3 || text.length > 5000)
    return problem(response, 400, 'Enter a fact between 3 and 5,000 characters.');
  await inTransaction(pool, (connection) =>
    saveConfirmedFact(connection, user.id, role.id, request.body.category, text),
  );
  response.redirect(`/career/${role.id}?saved=fact`);
});

/** Replaces an owned fact with explicit user confirmation and retires the old CV evidence. */
careerRoutes.post('/career/facts/:factId', async (request, response) => {
  const user = response.locals.user as User;
  const [facts] = await pool.query<CareerFact[]>(
    'SELECT id,role_id FROM career_facts WHERE id=? AND user_id=? AND archived_at IS NULL',
    [Number(request.params.factId), user.id],
  );
  if (!facts.length) return problem(response, 404);
  const text = String(request.body.factText || '').trim();
  if (text.length < 3 || text.length > 5000)
    return problem(response, 400, 'Enter a fact between 3 and 5,000 characters.');
  const fact = facts[0];
  try {
    // The edited wording and source changes must always be committed together.
    await inTransaction(pool, async (connection) => {
      await connection.query(
        `UPDATE career_facts SET category=?,fact_text=?,fact_hash=?,source_type='user',source_cv_id=NULL,
        source_document_name=NULL,source_excerpt=NULL,user_confirmed=1 WHERE id=? AND user_id=?`,
        [careerFactCategory(request.body.category), text, careerTextHash(text), fact.id, user.id],
      );
      await connection.query('DELETE FROM career_fact_sources WHERE fact_id=? AND user_id=?', [fact.id, user.id]);
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'ER_DUP_ENTRY' || code === '23505')
      return response.redirect(`/career/${fact.role_id}?saved=duplicate`);
    throw error;
  }
  response.redirect(`/career/${fact.role_id}?saved=fact#fact-${fact.id}`);
});

/** Archives or restores facts without losing their original provenance. */
careerRoutes.post(
  ['/career/facts/:factId/archive', '/career/facts/:factId/restore'],
  async (request, response) => {
    const user = response.locals.user as User;
    const [facts] = await pool.query<CareerFact[]>(
      'SELECT id,role_id FROM career_facts WHERE id=? AND user_id=?',
      [Number(request.params.factId), user.id],
    );
    if (!facts.length) return problem(response, 404);
    const restore = /\/restore\/?$/i.test(request.path);
    await pool.query('UPDATE career_facts SET archived_at=? WHERE id=? AND user_id=?', [
      restore ? null : new Date(),
      facts[0].id,
      user.id,
    ]);
    response.redirect(`/career/${facts[0].role_id}?saved=${restore ? 'restored' : 'archived'}`);
  },
);

/** Resolves one open prompt atomically, creating a fact only for an explicit answer. */
careerRoutes.post(
  ['/career/questions/:questionId/answer', '/career/questions/:questionId/dismiss'],
  async (request, response) => {
    const user = response.locals.user as User;
    const answering = /\/answer\/?$/i.test(request.path);
    const answer = String(request.body.answer || '').trim();
    if (answering && (answer.length < 3 || answer.length > 5000))
      return problem(response, 400, 'Enter a fact between 3 and 5,000 characters.');
    const status = answering ? 'answered' : 'dismissed';
    // Lock the question so a second submission cannot create another answer.
    const roleId = await inTransaction(pool, async (connection) => {
      const [questions] = await connection.query<CareerQuestion[]>(
        "SELECT id,role_id FROM career_questions WHERE id=? AND user_id=? AND status='open' FOR UPDATE",
        [Number(request.params.questionId), user.id],
      );
      if (!questions.length) return;
      const question = questions[0];
      const factId = answering
        ? await saveConfirmedFact(connection, user.id, question.role_id, request.body.category, answer)
        : null;
      await connection.query('UPDATE career_questions SET status=?,answered_fact_id=? WHERE id=? AND user_id=?', [
        status,
        factId,
        question.id,
        user.id,
      ]);
      return question.role_id;
    });
    if (!roleId) return problem(response, 404);
    const returnPath = request.body.from === 'questions' ? '/career/questions' : `/career/${roleId}`;
    response.redirect(`${returnPath}?saved=${status}`);
  },
);

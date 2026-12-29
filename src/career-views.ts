import { CAREER_FACT_LABELS, type CareerFactCategory, type CareerKnowledgeRole } from './career';
import { cvExcerpts, MAX_CV_SELECTION } from './career-workspace';
import { icon } from './icons';
import { countLabel, cvName, escapeHtml as html, focusOptions, modelTools } from './view';
import type { CareerRole, CareerFact, CareerFactSource, CareerRoleSource, CareerQuestion, Cv } from './types';

const careerScript = '<script defer src="/assets/career.js"></script>';
const back = '<a class="inline-action career-back" href="/career">← Career</a>';

/** Displays the validated categories in the same order for every evidence form. */
function categoryField(selected: CareerFactCategory = 'achievement'): string {
  let options = '';
  for (const [key, label] of Object.entries(CAREER_FACT_LABELS)) {
    options += `<option value="${key}"${key === selected ? ' selected' : ''}>${html(label)}</option>`;
  }
  return `<label>Category<select name="category" class="field">${options}</select></label>`;
}

/** Describes known employment dates without presenting a single end date as a start. */
function rolePeriod(role: CareerRole): string {
  const end = role.is_current ? 'Present' : role.end_date_text;
  if (role.start_date_text && end) return `${role.start_date_text} – ${end}`;
  if (role.start_date_text) return `From ${role.start_date_text}`;
  return role.is_current ? 'Current role' : end ? `Until ${end}` : '';
}

/** Builds a concise employer and date line for each role in the library. */
function roleSubtitle(role: CareerRole): string {
  return html([role.employer_name, role.location, rolePeriod(role)].filter(Boolean).join(' · '));
}

/** Presents role identity and its place in the user's work history. */
function roleLabel(role: CareerRole): string {
  return `<span class="career-identity"><strong>${html(role.job_title)}</strong><span>${roleSubtitle(role)}</span></span>`;
}

/** Renders a fixed, preselected status message after a successful or rejected action. */
function notice(message: string): string {
  return message ? `<p class="notice mb-5" role="status">${html(message)}</p>` : '';
}

/** Shows one role row with a contextual next action or its ordering and maintenance controls. */
function roleRow(role: CareerRole, position: number, total: number, manage: boolean): string {
  const href = `/career/${role.id}`;
  let controls = '';
  if (manage) {
    for (const direction of ['up', 'down'] as const) {
      const limit = direction === 'up' ? 0 : total - 1;
      controls += `<form method="post" action="${href}/move">
        <input type="hidden" name="direction" value="${direction}">
        <button class="button-secondary" aria-label="Move ${html(role.job_title)} at ${html(role.employer_name)} ${direction}"${position === limit ? ' disabled' : ''}>${icon(`arrow-${direction}`)}</button>
      </form>`;
    }
    return `<li class="career-row" id="role-${role.id}">
      <span class="career-number">${position + 1}</span>
      <a href="${href}">${roleLabel(role)}</a>
      <div class="actions"><a class="inline-action" href="${href}#edit">Edit</a>
        ${total > 1 ? `<a class="inline-action" href="${href}/merge">Merge</a>` : ''}
        <a class="career-remove" href="${href}/delete">Delete</a>${controls}
      </div>
    </li>`;
  }
  const facts = Number(role.fact_count || 0);
  const questions = Number(role.open_question_count || 0);
  return `<li><a class="career-row" href="${href}">
    <span class="career-emblem" aria-hidden="true">${html(Array.from(role.employer_name)[0]?.toUpperCase() || '')}</span>
    ${roleLabel(role)}
    <span class="career-meta">${questions ? `<span class="career-tag">${countLabel(questions, 'question')}</span>` : ''}
      ${facts ? countLabel(facts, 'fact') : '<strong>Add a fact</strong>'}
    </span>
    ${icon('chevron-right')}
  </a></li>`;
}

/** Presents the same user-ordered list in browsing and management views. */
export function careerLibrary(roles: CareerRole[], hasCv: boolean, message: string, manage = false): string {
  let facts = 0;
  let questions = 0;
  let rows = '';
  for (const [index, role] of roles.entries()) {
    facts += Number(role.fact_count || 0);
    questions += Number(role.open_question_count || 0);
    rows += roleRow(role, index, roles.length, manage);
  }
  const add = `<a class="button-primary" href="/career/new">${icon('plus')}Add role</a>`;
  const importCv = `<a class="button-secondary" href="${hasCv ? '/career/import' : '/documents#upload'}">${icon('upload')}${hasCv ? 'Import from CV' : 'Upload a CV'}</a>`;
  const list = `<section class="panel">
    <div class="career-panel-head"><h2>Work history <span>${roles.length}</span></h2>
      ${manage ? '<a class="inline-action" href="/career">Done</a>' : `<a class="inline-action" href="/career/manage">${icon('settings')}Manage roles</a>`}
    </div>
    <ol>${rows}</ol>
  </section>`;
  if (manage && roles.length)
    return `<div class="career-view">${back}
    <div class="page-heading"><div><h1>Manage roles</h1><p>Use the arrows to set the order on your master CV. Merge duplicate entries to combine their facts.</p></div></div>
    ${list}</div>`;
  const entry = `<section class="panel career-start">
    <span class="career-emblem">${icon('applications')}</span>
    <h2>Add your first role</h2>
    <p>${hasCv ? 'Choose the lines you want to reuse from a saved CV, or enter the role and an achievement yourself.' : 'Start with a job title, an employer and something you achieved. You can also upload a Word CV and choose which lines to keep.'}</p>
    <div class="actions">${add}${importCv}</div>
  </section>`;
  const prompts = questions
    ? `<a class="panel career-prompt" href="/career/questions">
    <strong>${countLabel(questions, 'open question')}</strong> ${icon('arrow-right')}
    <span>Fill in missing details or dismiss suggestions.</span>
  </a>`
    : '';
  const build = `<section class="panel career-box">
    <h2>Use your experience</h2>
    ${
      facts
        ? `<p>Include all ${countLabel(facts, 'fact')} in a reusable Word and PDF CV. No job advert needed.</p>
      <a class="button-primary" href="/cvs/generate">${icon('documents')}Create master CV</a>
      ${hasCv && process.env.OPENAI_API_KEY ? `<a href="/tailor/knowledge" class="inline-action">Tailor for a job ${icon('arrow-right')}</a>` : ''}`
        : '<p>Open a role and add a fact to include it in your master CV. Try a specific project, result or responsibility.</p>'
    }
  </section>`;
  return `<div class="career-view">
    <div class="page-heading"><div><h1>Career</h1><p>Keep the experience you want to reuse across applications.</p></div>
      ${roles.length ? `<div class="actions">${importCv}${add}</div>` : ''}
    </div>
    ${notice(message)}
    ${roles.length ? `<div class="career-columns">${list}<aside class="career-stack">${prompts}${build}</aside></div>` : entry}
  </div>`;
}

/** Collects the job identity shared by the role editor and manual excerpt assignment. */
function roleIdentity(role?: CareerRole): string {
  return `<label>Job title<input class="field" name="jobTitle" maxlength="255" required pattern=".*\\S.*" value="${html(role?.job_title || '')}"></label>
    <label>Employer<input class="field" name="employerName" maxlength="255" required pattern=".*\\S.*" value="${html(role?.employer_name || '')}"></label>`;
}

/** Keeps private role notes separate from the factual statements used on CVs. */
function roleEditor(role?: CareerRole): string {
  return `<form method="post" class="career-form" action="/career${role ? '/' + role.id : ''}" data-career-role>
    <div class="career-field-grid">${roleIdentity(role)}
      <label>Start date <small>Optional</small><input class="field" name="startDateText" maxlength="80" placeholder="e.g. March 2022" value="${html(role?.start_date_text || '')}"></label>
      <label>End date <small>Optional</small><input class="field" name="endDateText" maxlength="80" placeholder="e.g. July 2025" value="${html(role?.end_date_text || '')}"></label>
      <label>Location <small>Optional</small><input class="field" name="location" maxlength="255" value="${html(role?.location || '')}"></label>
      <label class="career-current"><input type="checkbox" name="isCurrent" value="1"${role?.is_current ? ' checked' : ''}> I currently work here</label>
    </div>
    ${
      role
        ? ''
        : `<div class="career-divider">
      <label>First fact <small>Optional</small><textarea class="field" name="factText" rows="3" minlength="3" maxlength="5000" placeholder="What did you do and what changed as a result?"></textarea></label>
      <p>This appears on your master CV exactly as written. You can add more facts later.</p>
      ${categoryField()}
    </div>`
    }
    <details ${role?.summary ? 'open' : ''}>
      <summary>Private notes</summary>
      <label>Role summary <small>Excluded from CVs</small><textarea class="field" name="summary" rows="3" maxlength="5000">${html(role?.summary || '')}</textarea></label>
    </details>
    <div class="actions">${role ? `<a href="/career/${role.id}/delete" class="career-remove mr-auto">Delete role</a>` : '<a href="/career" class="button-secondary">Cancel</a>'}
      <button class="button-primary">${role ? 'Save changes' : 'Save role'}</button>
    </div>
  </form>`;
}

/** Allows a complete first role and fact to be saved in a single step. */
export function newCareerRole(): string {
  return `<div class="career-view career-narrow">${back}
    <div class="page-heading"><div><h1>Add a role</h1><p>Use the dates you know. A year on its own is fine.</p></div></div>
    <section class="panel career-box">${roleEditor()}</section>
  </div>${careerScript}`;
}

/** Offers manual selection from stored Word text on every installation, plus optional AI extraction. */
export function careerImport(
  cvs: Cv[],
  current: Cv | undefined,
  roles: CareerRole[],
  roleId: number,
  models: string,
  message: string,
  discovery = false,
): string {
  const heading = `${back}<div class="page-heading"><div><h1>Import from a CV</h1>
    <p>Choose the experience to keep. You can reuse the same CV for several roles.</p>
  </div></div>${notice(message)}`;
  if (!current)
    return `<div class="career-view">${heading}
    <section class="panel career-start"><span class="career-emblem">${icon('upload')}</span><h2>Upload a Word CV first</h2>
      <p>You can also build your work history from scratch.</p><div class="actions">
      <a class="button-primary" href="/documents#upload">Upload CV</a><a class="button-secondary" href="/career/new">Add role</a></div>
    </section></div>`;
  let options = '';
  for (const cv of cvs) {
    options += `<option value="${cv.id}"${cv.id === current.id ? ' selected' : ''}>${html(cvName(cv))} · v${cv.version_number}</option>`;
  }
  let roleOptions = '<option value="">New role</option>';
  for (const role of roles) {
    roleOptions += `<option value="${role.id}"${role.id === roleId ? ' selected' : ''}>${html(role.job_title)} · ${roleSubtitle(role)}</option>`;
  }
  let lines = '';
  for (const [index, line] of cvExcerpts(current.extracted_text).entries()) {
    lines += `<label><input type="checkbox" name="line" value="${index}"><span>${html(line)}</span></label>`;
  }
  const identity = `<input type="hidden" name="cvId" value="${current.id}">`;
  const automatic = models
    ? `<details class="panel career-box"${message ? ' open' : ''}>
    <summary>Import all roles with AI</summary>
    <form method="post" action="/career/import" class="career-form mt-4">${identity}
      <p>Send the selected CV to OpenAI to find roles, supporting quotes and questions. Job Tune checks each fact against the CV and combines duplicates.</p>
      <label>Extraction model<select class="field" name="model" required>${models}</select></label>
      ${discovery ? modelTools() : ''}
      <button class="button-secondary">Extract all roles</button>
    </form></details>`
    : '';
  const selection = `<form class="career-columns" method="post" action="/career/import/selected" data-max-selection="${MAX_CV_SELECTION}">${identity}
    <section class="panel">
      <div class="career-panel-head"><h2>Choose lines for one role</h2><output aria-live="polite">0 selected</output></div>
      <fieldset class="career-excerpts"><legend class="sr-only">CV lines</legend>${lines}</fieldset>
    </section>
    <section class="panel career-box career-form">
      <h2>Save to work history</h2>
      <p>Each line becomes a separate fact, with a link to the original CV.</p>
      ${roles.length ? `<label>Role<select name="roleId" class="field">${roleOptions}</select></label>` : ''}
      <fieldset data-new-role>${roleIdentity()}</fieldset>
      ${categoryField('other')}
      <button class="button-primary">Save selected facts</button>
    </section>
  </form>`;
  return `<div class="career-view">${heading}
    <div class="career-stack">
      <form method="get" action="/career/import" class="career-switch">
        <label>Source CV<select name="cvId" class="field">${options}</select></label>
        ${roleId ? `<input type="hidden" name="roleId" value="${roleId}">` : ''}
        ${cvs.length > 1 ? '<button class="button-secondary">Load CV</button>' : ''}
        <a class="inline-action" href="/documents#upload">${icon('upload')}Upload another</a>
      </form>
      ${automatic}
      ${lines ? selection : '<p class="notice">There are no individual lines between 3 and 5,000 characters. <a class="inline-action" href="/career/new">Add a role manually</a></p>'}
    </div></div>${careerScript}`;
}

/** Renders the same question in the inbox and on its role page, preserving the return path. */
function questionCard(question: CareerQuestion, heading = ''): string {
  const base = `/career/questions/${question.id}`;
  const inbox = heading ? '<input type="hidden" name="from" value="questions">' : '';
  return `<article class="career-entry">
    ${heading ? `<a class="inline-action" href="/career/${question.role_id}">${html(heading)}</a>` : ''}
    <h3>${html(question.question_text)}</h3>
    ${question.rationale ? `<p class="career-muted">${html(question.rationale)}</p>` : ''}
    <details><summary>Answer</summary>
      <form action="${base}/answer" class="career-form mt-4" method="post">${inbox}
        <label>Fact to include in your CV<textarea class="field" name="answer" rows="3" minlength="3" maxlength="5000" required></textarea></label>
        ${categoryField('other')}<button class="button-primary">Save answer as fact</button>
      </form>
    </details>
    <form action="${base}/dismiss" method="post">${inbox}<button class="career-muted">Dismiss</button></form>
  </article>`;
}

/** Lets the user resolve prompts directly, without repeatedly reopening different roles. */
export function careerQuestions(
  questions: Array<CareerQuestion & { employer_name: string; job_title: string }>,
  message: string,
): string {
  let rows = '';
  for (const question of questions)
    rows += questionCard(question, `${question.job_title} · ${question.employer_name}`);
  return `<div class="career-view career-narrow">${back}
    <div class="page-heading"><div><h1>Open questions</h1><p>Write each answer as a fact for your CV. Dismiss anything that doesn’t apply.</p></div></div>
    ${notice(message)}
    <section class="panel">${rows || '<div class="career-start"><h2>No open questions</h2><a class="inline-action" href="/career">Return to work history</a></div>'}</section>
  </div>`;
}

/** Shows saved wording and every contributing source, with unobtrusive edit and archive controls. */
function factCard(fact: CareerFact, sources: CareerFactSource[]): string {
  let provenance = fact.user_confirmed ? 'Confirmed by you' : '';
  for (const source of sources) {
    provenance += `${provenance ? ' · ' : ''}<a href="/cvs/${source.source_cv_id}/download">${html(source.source_document_name)}</a>`;
  }
  const base = `/career/facts/${fact.id}`;
  const copy = `<span class="career-category">${html(CAREER_FACT_LABELS[fact.category])}</span>
    <p class="whitespace-pre-wrap">${html(fact.fact_text)}</p>
    <p class="career-muted">${provenance || html(fact.source_document_name || 'Imported CV')}</p>`;
  if (fact.archived_at)
    return `<article class="career-entry">${copy}
    <form action="${base}/restore" method="post"><button class="inline-action">Restore fact</button></form>
  </article>`;
  return `<article class="career-entry" id="fact-${fact.id}">${copy}
    <details><summary>${fact.user_confirmed ? 'Edit' : 'Edit and confirm'}</summary>
      <form method="post" action="${base}" class="career-form mt-4">
        ${categoryField(fact.category)}
        <label>Fact<textarea class="field" name="factText" rows="3" minlength="3" maxlength="5000" required>${html(fact.fact_text)}</textarea></label>
        ${sources.length || !fact.user_confirmed ? '<p>Saving replaces the original source links with your confirmation.</p>' : ''}
        <button class="button-secondary">Save confirmed fact</button>
      </form>
    </details>
    <form method="post" action="${base}/archive"><button class="career-muted">Archive</button></form>
  </article>`;
}

/** Keeps adding evidence, reviewing individual facts and resolving questions near the role. */
export function careerDetail(
  role: CareerRole,
  facts: CareerFact[],
  questions: CareerQuestion[],
  sources: CareerRoleSource[],
  factSources: CareerFactSource[],
  hasCv: boolean,
  message: string,
): string {
  const byId = new Map<number, CareerFactSource[]>();
  for (const source of factSources) byId.set(source.fact_id, [...(byId.get(source.fact_id) || []), source]);
  let live = '';
  let archived = '';
  let active = 0;
  for (const fact of facts) {
    const entry = factCard(fact, byId.get(fact.id) || []);
    if (fact.archived_at) archived += entry;
    else {
      live += entry;
      active++;
    }
  }
  let provenance = '';
  for (const source of sources) {
    provenance += `<a class="inline-action" href="/cvs/${source.source_cv_id}/download">${icon('download')}${html(source.source_document_name)}</a>`;
  }
  let prompts = '';
  for (const question of questions) prompts += questionCard(question);
  return `<div class="career-view">${back}
    <div class="page-heading">
      <div><h1>${html(role.job_title)}</h1><p>${roleSubtitle(role)}</p></div>
      <div class="actions">
        <a href="/career/new" class="button-secondary career-next-role">${icon('plus')}Add role</a>
        <a href="#add-fact" class="button-secondary career-jump">${icon('plus')}Add fact</a>
        ${active ? `<a href="/cvs/generate" class="button-primary">${icon('documents')}Create master CV</a>` : ''}
      </div>
    </div>
    ${notice(message)}
    <div class="career-columns">
      <div class="career-stack">
        <details class="panel career-box" id="edit"><summary>${icon('edit')}Edit role details</summary>
          <div class="mt-5">${roleEditor(role)}</div>
        </details>
        <section class="panel">
          <div class="career-panel-head"><h2>Facts <span>${active}</span></h2>
            ${hasCv ? `<a href="/career/import?roleId=${role.id}" class="inline-action">${icon('upload')}Import from CV</a>` : ''}
          </div>
          ${live || '<p class="career-muted p-5">Add a fact to include this role on your master CV.</p>'}
        </section>
        ${archived ? `<details class="panel"><summary class="p-5">Archived facts (${facts.length - active})</summary>${archived}</details>` : ''}
        ${provenance ? `<div class="actions">Role sources ${provenance}</div>` : ''}
        <a href="/career/manage" class="inline-action">Manage roles ${icon('arrow-right')}</a>
      </div>
      <aside class="career-stack">
        <form id="add-fact" method="post" action="/career/${role.id}/facts" class="panel career-box career-form">
          <h2>Add a fact</h2>
          <label>What did you do?<textarea class="field" name="factText" rows="4" minlength="3" maxlength="5000" required placeholder="Describe one achievement, project or responsibility."></textarea></label>
          ${categoryField()}
          <button class="button-primary">${icon('plus')}Add fact</button>
        </form>
        ${prompts ? `<section class="panel"><div class="career-panel-head"><h2>Open questions <span>${questions.length}</span></h2></div>${prompts}</section>` : ''}
      </aside>
    </div>
  </div>${careerScript}`;
}

/** Explains the impact of a merge or deletion and requires deliberate confirmation. */
export function careerAdmin(
  role: CareerRole,
  options: { targets: CareerRole[] } | { facts: number; questions: number; sources: number },
): string {
  const merge = 'targets' in options;
  const action = merge ? 'merge' : 'delete';
  const token = action.toUpperCase();
  let controls = '';
  if ('targets' in options) {
    let choices = '<option value="">Choose the role to keep</option>';
    for (const target of options.targets)
      choices += `<option value="${target.id}">${html(target.job_title)} · ${roleSubtitle(target)} · ${countLabel(Number(target.fact_count), 'fact')}</option>`;
    controls = `<label>Move into<select name="targetRoleId" class="field" required>${choices}</select></label>
      <p>The role you keep gains any missing details, facts, sources and questions. Duplicate entries are combined.</p>`;
  } else {
    controls = `<p>This permanently removes ${countLabel(options.facts, 'fact')}, ${countLabel(options.questions, 'question')} and ${countLabel(options.sources, 'source link')} with this role.</p>`;
  }
  return `<div class="career-view career-narrow">${back}
    <div class="page-heading"><div><h1>${merge ? 'Merge duplicate role' : 'Delete this role?'}</h1></div></div>
    <form class="panel career-box career-form" action="/career/${role.id}/${action}" method="post">
      ${roleLabel(role)}${controls}
      <p class="notice">You can’t undo this. Your saved CVs will stay the same.</p>
      <label>Type ${token} to confirm<input class="field" name="confirmation" autocomplete="off" required pattern="${token}"></label>
      <div class="actions"><a class="button-secondary" href="/career/manage">Cancel</a>
        <button class="${merge ? 'button-primary' : 'button-danger'}">${merge ? 'Merge roles' : 'Delete permanently'}</button>
      </div>
    </form></div>`;
}

/** Lets users inspect all included statements before committing a new master CV. */
export function masterBuilder(
  knowledge: { factCount: number; roleCount: number; roles: CareerKnowledgeRole[] },
  name: string | null,
  email: string,
): string {
  let sections = '';
  for (const role of knowledge.roles) {
    if (!role.facts.length) continue;
    let items = '';
    for (const fact of role.facts) items += `<li>${html(fact.factText)}</li>`;
    sections += `<details class="career-entry">
      <summary>${html(role.jobTitle)} · ${html(role.employerName)} <span class="career-muted">(${role.facts.length})</span></summary>
      <ul class="list-disc pl-5 mt-3 space-y-2">${items}</ul>
    </details>`;
  }
  const skipped = knowledge.roles.length - knowledge.roleCount;
  return `<div class="career-view">${back}
    <div class="page-heading"><div><h1>Create master CV</h1><p>Save a new Word and PDF version using your own words. No AI or job advert needed.</p></div></div>
    ${
      sections
        ? `<div class="career-columns">
      <section class="panel">
        <div class="career-panel-head"><h2>Included in your CV</h2><a class="inline-action" href="/career/manage">Reorder roles</a></div>
        <div class="career-entry"><strong>${html(name || email)}</strong>
          ${name ? `<p class="career-muted">${html(email)}</p>` : ''}
          <div><a class="inline-action" href="/profile">${name ? 'Edit contact details' : 'Add your name'}</a></div>
        </div>
        ${sections}
        ${skipped ? `<p class="career-muted p-5">Skipped ${countLabel(skipped, 'role')} without active facts. <a class="inline-action" href="/career">Review roles</a></p>` : ''}
      </section>
      <form method="post" action="/cvs/generate" class="panel career-box career-form" data-progress-title="Creating your master CV" data-progress-message="Preparing your Word and PDF downloads.">
        <h2>Save to documents</h2>
        <p>${countLabel(knowledge.factCount, 'fact')} across ${countLabel(knowledge.roleCount, 'role')}</p>
        <label>Document name<input class="field" name="documentName" maxlength="255" value="Career master CV" required pattern=".*\\S.*"></label>
        <label>Emphasis<select class="field" name="focus">${focusOptions('balanced')}</select></label>
        <p>Emphasis changes the order of facts within each role. All the wording stays the same.</p>
        <button class="button-primary">${icon('documents')}Create master CV</button>
      </form>
    </div>`
        : `<section class="panel career-start">
      <h2>Add a fact to get started</h2>
      <p>Include an achievement or responsibility under a role, or choose a line from a saved CV.</p>
      <div class="actions"><a class="button-primary" href="${knowledge.roles.length ? '/career' : '/career/new'}">${knowledge.roles.length ? 'Choose a role' : 'Add role'}</a>
        <a class="button-secondary" href="/career/import">Import from CV</a></div>
    </section>`
    }
  </div>`;
}

import {
  applicationNeedsAttention,
  daysSinceSubmitted,
  followUpLabel,
  responseGuidance,
  type ApplicationStatus,
  type ApplicationTiming,
} from './applications';
import { icon } from './icons';
import type { ApplicationFormData, Cv, JobApplication, Tailored } from './types';
import { cvName, escapeHtml, formatDate, tailoredName } from './view';

const stages: Record<ApplicationStatus, string> = {
  interested: 'Interested',
  preparing: 'Preparing',
  applied: 'Applied',
  interview: 'Interview',
  offer: 'Offer',
  accepted: 'Accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};
const groups = { all: 'All', submitted: 'Submitted', attention: 'Follow up', quiet: 'Waiting 30+ days' };
type Filter = ApplicationStatus | keyof typeof groups;
type TrackerQuery = { filter: Filter; search: string; timeline: boolean };
type Row = ApplicationTiming &
  Pick<JobApplication, 'id' | 'company_name' | 'job_title' | 'location' | 'cv_document_id' | 'tailored_cv_id'>;
export type TrackedApplication = JobApplication & {
  master_archived: Date | null;
  pack_archived: Date | null;
  revision_number: number | null;
};

/** Rejects malformed status changes instead of silently moving the application to Interested. */
export function isApplicationStatus(value: unknown): value is ApplicationStatus {
  return typeof value === 'string' && Object.hasOwn(stages, value);
}

/** Uses the same stage name on the dashboard, tracker and edit forms. */
export function statusLabel(status: ApplicationStatus): string {
  return stages[status];
}

/** Keeps stage colours consistent between the dashboard and both tracker views. */
export function statusBadgeClass(status: ApplicationStatus): string {
  return `status-badge tracker-${status}`;
}

/** Renders a readable stage label in addition to the coloured marker. */
function statusBadge(status: ApplicationStatus): string {
  return `<span class="${statusBadgeClass(status)}">${statusLabel(status)}</span>`;
}

/** Accepts a single bounded text query and a known filter for either tracker view. */
export function trackerQuery(query: { filter?: unknown; q?: unknown }, timeline: boolean): TrackerQuery {
  const filter =
    typeof query.filter === 'string' && (Object.hasOwn(groups, query.filter) || isApplicationStatus(query.filter))
      ? (query.filter as Filter)
      : 'all';
  return { filter, search: typeof query.q === 'string' ? query.q.trim().slice(0, 120) : '', timeline };
}

/** Keeps the current search and filter when switching between the list and timeline. */
function trackerHref({ filter, search, timeline }: TrackerQuery): string {
  const parameters = new URLSearchParams();
  if (filter !== 'all') parameters.set('filter', filter);
  if (search) parameters.set('q', search);
  return `/applications${timeline ? '/timeline' : ''}${parameters.size ? `?${escapeHtml(parameters.toString())}` : ''}`;
}

/** Matches summary counters and stage filters using the dashboard's follow-up rules. */
function inGroup(row: ApplicationTiming, filter: Filter, now: Date): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'submitted':
      return Boolean(row.application_date);
    case 'attention':
      return applicationNeedsAttention(row, now);
    case 'quiet':
      return row.status === 'applied' && (daysSinceSubmitted(row.application_date, now) ?? 0) >= 30;
    default:
      return row.status === filter;
  }
}

/** Searches the user's role, company and location, then applies the selected stage or group. */
export function filterApplications(rows: Row[], query: TrackerQuery, now = new Date()) {
  const terms = query.search.toLowerCase().split(/\s+/);
  const matching = rows.filter((row) => {
    const text = `${row.company_name} ${row.job_title} ${row.location || ''}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const counts = Object.entries(groups).map(([key, label]) => ({
    key: key as keyof typeof groups,
    label,
    count: matching.filter((row) => inGroup(row, key as Filter, now)).length,
  }));
  return { counts, visible: matching.filter((row) => inGroup(row, query.filter, now)) };
}

/** Renders native options for editable stages or the complete search filter menu. */
function options(labels: Record<string, string>, selected: string): string {
  return Object.entries(labels)
    .map(([key, label]) => `<option value="${key}"${key === selected ? ' selected' : ''}>${label}</option>`)
    .join('');
}

/** Distinguishes missing submission dates from known elapsed time. */
function ageLabel(row: ApplicationTiming, now: Date): string {
  const age = daysSinceSubmitted(row.application_date, now);
  if (age === null) return 'No date';
  if (age === 0) return 'Today';
  if (age === 1) return 'Yesterday';
  return `${age} days ago`;
}

/** Avoids displaying old reminders for closed roles and offers a concrete next step on open ones. */
export function nextAction(row: ApplicationTiming, now = new Date()): string {
  if (['accepted', 'rejected', 'withdrawn'].includes(row.status)) return 'Closed';
  if (row.follow_up_date) return followUpLabel(row.follow_up_date, now) || '';
  if (applicationNeedsAttention(row, now)) return 'Consider following up';
  if (row.status === 'applied') return row.application_date ? 'Awaiting response' : 'Add submission date';
  if (row.status === 'interested') return 'Review the role';
  if (row.status === 'preparing') return 'Prepare to apply';
  return row.status === 'interview' ? 'Prepare for interview' : 'Review offer';
}

/** Displays one clickable role with the next relevant action and visible status on every screen. */
function trackerRow(row: Row, timeline: boolean, now: Date): string {
  const initial = Array.from(row.company_name.trim())[0]?.toUpperCase() || '•';
  const document = row.tailored_cv_id ? 'Tailored pack linked' : row.cv_document_id ? 'Master CV linked' : '';
  const date = row.application_date
    ? `<time datetime="${formatDate(row.application_date, true)}">${formatDate(row.application_date)}</time>`
    : 'No date';
  return `<li class="tracker-${row.status}">
    <a class="tracker-row" href="/applications/${row.id}">
      ${timeline ? `<span class="tracker-when">${date}</span>` : ''}
      <span class="tracker-role">
        ${timeline ? '' : `<span aria-hidden="true" class="tracker-initial">${escapeHtml(initial)}</span>`}
        <span class="min-w-0">
          <strong>${escapeHtml(row.job_title)}</strong>
          <span class="tracker-subtitle">${escapeHtml(row.company_name)}${row.location ? ` · ${escapeHtml(row.location)}` : ''}
            ${document ? `<span title="${document}">${icon('documents')}<span class="sr-only">${document}</span></span>` : ''}
          </span>
        </span>
      </span>
      ${statusBadge(row.status)}
      ${timeline ? '' : `<span class="tracker-date"><span class="sr-only">Submitted </span>${date}</span>`}
      <span class="tracker-next${applicationNeedsAttention(row, now) ? ' tracker-due' : ''}">
        ${applicationNeedsAttention(row, now) ? icon('clock') : ''}${nextAction(row, now)}
      </span>
      ${icon('chevron-right', 'tracker-chevron')}
    </a>
  </li>`;
}

/** Separates undated roles from submissions so an unknown date never implies a particular event. */
function trackerResults(rows: Row[], timeline: boolean, now: Date): string {
  if (!timeline)
    return `<div class="panel tracker-results">
    <div class="tracker-headers" aria-hidden="true"><span>Role &amp; company</span><span>Status</span><span>Submitted</span><span>Next step</span></div>
    <ul>${rows.map((row) => trackerRow(row, false, now)).join('')}</ul>
  </div>`;
  const dated = rows.filter((row) => row.application_date);
  const undated = rows.filter((row) => !row.application_date);
  return `<div class="tracker-timeline">
    ${dated.length ? `<h2>By submission date</h2><ol>${dated.map((row) => trackerRow(row, true, now)).join('')}</ol>` : ''}
    ${
      undated.length
        ? `<h2>No submission date</h2><p>Add a submission date to place these roles on your timeline.</p>
      <ul>${undated.map((row) => trackerRow(row, true, now)).join('')}</ul>`
        : ''
    }
  </div>`;
}

/** Builds the shared tracker with useful first-use and no-results states and bookmarkable controls. */
export function trackerScreen(rows: Row[], query: TrackerQuery, now = new Date()): string {
  const { timeline, filter, search } = query;
  const path = timeline ? '/applications/timeline' : '/applications';
  const { counts, visible } = filterApplications(rows, query, now);
  const heading = `<div class="page-heading">
    <div><h1>Applications</h1><p>${timeline ? 'See when you applied and which roles still need a date.' : 'Keep track of each role, from the first advert to a decision.'}</p></div>
    <div class="actions">
      ${rows.length ? `<a class="button-secondary" href="${trackerHref({ ...query, timeline: !timeline })}">${timeline ? icon('applications') + ' List' : icon('timeline') + ' Timeline'}</a>` : ''}
      <a class="button-primary" href="/applications/new">${icon('plus')} Add application</a>
    </div>
  </div>`;
  if (!rows.length)
    return `${heading}<section class="panel empty-state tracker-empty">
    ${icon('applications')}<h2>Save a job you like</h2>
    <p>Start with the company and role. You can tailor your CV, add notes and set a reminder when you’re ready.</p>
    <a class="inline-action" href="/applications/new">Save your first role ${icon('arrow-right')}</a>
  </section>`;
  const links = counts
    .map(
      ({ key, label, count }) => `
    <a href="${trackerHref({ ...query, filter: key })}"${filter === key ? ' aria-current="page"' : ''}>
      ${label} <span>${count}</span>
    </a>`,
    )
    .join('');
  return `${heading}<div class="tracker">
    <nav aria-label="Application groups" class="tracker-groups">${links}</nav>
    <form method="get" class="tracker-search" action="${path}" role="search">
      <label>${icon('search')}<span class="sr-only">Search roles, companies and locations</span>
        <input type="search" name="q" class="field" placeholder="Search applications" value="${escapeHtml(search)}" maxlength="120">
      </label>
      <select class="field" name="filter" aria-label="Filter applications">
        ${options({ ...groups, all: 'All applications' }, filter)}
        <optgroup label="Status">${options(stages, filter)}</optgroup>
      </select>
      <button class="button-secondary">Filter</button>
      ${(filter !== 'all' || search) && visible.length ? `<a class="inline-action" href="${path}">Clear</a>` : ''}
    </form>
    ${
      visible.length
        ? trackerResults(visible, timeline, now)
        : `<div class="panel empty-state tracker-empty">
      <h2>${filter === 'attention' && !search ? 'You’re up to date' : 'No matching applications'}</h2>
      <p>${filter === 'attention' && !search ? 'Follow-ups appear here when due, or after 14 days in Applied without a reminder.' : 'Try another status or broaden your search.'}</p>
      <a class="inline-action" href="${path}">Show all applications ${icon('arrow-right')}</a>
    </div>`
    }
  </div>`;
}

/** Shares progress fields and explains the reminder rules without inventing submission dates. */
function progressFields(application: ApplicationFormData): string {
  return `<div class="tracker-progress">
    <label>Status<select class="field" name="status">${options(stages, application.status || 'interested')}</select></label>
    <label>Date submitted<input class="field" name="applicationDate" type="date" min="1000-01-01"
      max="${formatDate(new Date(), true)}" value="${formatDate(application.application_date, true)}"></label>
    <label>Next follow-up<input class="field" name="followUpDate" type="date" min="1000-01-01" max="9999-12-31"
      value="${formatDate(application.follow_up_date, true)}"></label>
  </div>
  <p class="tracker-hint">For jobs marked Applied, we’ll remind you 14 days after submission unless you set another date. Reminders stop when you close a job.</p>`;
}

/** Preserves existing links to trashed documents while only offering active files as new choices. */
function documentFields(application: ApplicationFormData, cvs: Cv[], outputs: Tailored[]): string {
  const linkedCv = application.cv_document_id;
  const linkedPack = application.tailored_cv_id;
  const archivedCv = linkedCv && !cvs.some((cv) => cv.id === linkedCv);
  const archivedPack = linkedPack && !outputs.some((output) => output.id === linkedPack);
  const cvOptions = cvs
    .map(
      (cv) => `
    <option value="${cv.id}"${linkedCv === cv.id ? ' selected' : ''}>${escapeHtml(cvName(cv))} · v${cv.version_number}</option>`,
    )
    .join('');
  const packOptions = outputs
    .map(
      (output) => `
    <option value="${output.id}"${linkedPack === output.id ? ' selected' : ''}>${escapeHtml(tailoredName(output))} · v${output.revision_number}${output.company_name ? ` · ${escapeHtml(output.company_name)}` : ''}</option>`,
    )
    .join('');
  if (!linkedCv && !linkedPack && !cvs.length && !outputs.length) return '';
  return `<details${linkedCv || linkedPack ? ' open' : ''}>
    <summary>Linked documents</summary>
    <div class="tracker-fields">
      <label>Master CV<select name="cvDocumentId" class="field">
        <option value="">None</option>
        ${archivedCv ? `<option value="${linkedCv}" selected>Linked master CV · in Trash</option>` : ''}${cvOptions}
      </select></label>
      <label>Tailored pack<select name="tailoredCvId" class="field">
        <option value="">None</option>
        ${archivedPack ? `<option value="${linkedPack}" selected>Linked pack · in Trash</option>` : ''}${packOptions}
      </select></label>
    </div>
    <p class="tracker-hint">A linked pack keeps its original job description and CV when you create a new version.</p>
  </details>`;
}

/** Keeps a new lead quick to capture and lets the same form edit all saved fields. */
export function applicationForm(
  application: ApplicationFormData,
  cvs: Cv[],
  outputs: Tailored[],
  error = '',
): string {
  const path = application.id ? `/applications/${application.id}` : '/applications';
  const fromPack = !application.id && application.tailored_cv_id;
  const heading = application.id ? 'Edit application' : fromPack ? 'Track application' : 'Add application';
  return `<div class="tracker-editor mx-auto max-w-3xl">
    <div class="page-heading">
      <div><h1>${heading}</h1><p>${fromPack ? 'Your tailored pack is linked. Check the role and set your next step.' : 'Only the role title and company are required.'}</p></div>
    </div>
    ${error ? `<p role="alert" class="notice mb-4">${escapeHtml(error)}</p>` : ''}
    <form class="panel tracker-form" method="post" action="${path}">
      <div class="tracker-fields">
        <label>Role title<input name="jobTitle" class="field" required maxlength="255" placeholder="e.g. Product designer" value="${escapeHtml(application.job_title || '')}"></label>
        <label>Company<input name="companyName" class="field" required maxlength="255" placeholder="Company name" value="${escapeHtml(application.company_name || '')}"></label>
        <label>Location<input name="location" class="field" maxlength="255" placeholder="City, hybrid or remote" value="${escapeHtml(application.location || '')}"></label>
        <label>Job advert link<input name="sourceUrl" class="field" type="url" maxlength="1000" placeholder="https://" value="${escapeHtml(application.source_url || '')}"></label>
      </div>
      <label class="mt-4 block">Job description
        <textarea name="jobDescription" class="field" rows="5" placeholder="Paste the advert to use when you tailor your CV.">${escapeHtml(application.job_description || '')}</textarea>
      </label>
      <div class="tracker-divide">
        ${progressFields(application)}
      </div>
      ${documentFields(application, cvs, outputs)}
      <details id="notes"${application.id || application.notes ? ' open' : ''}>
        <summary>Notes</summary>
        <label><span class="sr-only">Notes</span>
          <textarea name="notes" class="field" rows="4" maxlength="10000" placeholder="Add a deadline, recruiter contact or interview notes.">${escapeHtml(application.notes || '')}</textarea>
        </label>
      </details>
      <div class="actions tracker-footer">
        <a class="inline-action" href="${fromPack ? `/tailored/${application.tailored_cv_id}` : path}">Cancel</a>
        <button class="button-primary">${application.id ? 'Save changes' : 'Save application'}</button>
        ${!fromPack && !application.id ? `<button class="button-secondary" name="next" value="tailor">${icon('tailor')} Save and tailor</button>` : ''}
      </div>
    </form>
  </div>`;
}

/** Connects each tracked role to its source, current revision or a new tailoring session. */
function linkedDocuments(row: TrackedApplication): string {
  const cv = row.cv_document_id;
  const pack = row.tailored_cv_id;
  const restore = '<a class="inline-action" href="/documents/trash">Open Trash</a>';
  const master = cv
    ? `<div class="tracker-file">
    <strong>Master CV${row.master_archived ? ' · in Trash' : ''}</strong>
    <p>${escapeHtml(row.original_filename || 'Master CV')}</p>
    ${row.master_archived ? restore : `<a href="/cvs/${cv}/download" class="inline-action">${icon('download')} Download Word</a>`}
  </div>`
    : '';
  const tailored = pack
    ? `<div class="tracker-file">
    <strong>Tailored pack${row.revision_number ? ` · v${row.revision_number}` : ''}${row.pack_archived ? ' · in Trash' : ''}</strong>
    <p>${escapeHtml(row.tailored_job_title || row.job_title)}</p>
    ${
      row.pack_archived
        ? restore
        : `<div class="actions">
      <a class="button-primary" href="/tailored/${pack}">Review pack</a>
      <a class="button-secondary" href="/tailored/${pack}/retailor?application=${row.id}">Re-tailor</a>
    </div>`
    }
  </div>`
    : `<div class="tracker-file">
    <p>${row.job_description ? 'Use your saved advert to prepare a CV and cover letter for this role.' : 'Add the job description when you tailor your CV for this role.'}</p>
    <a class="button-primary" href="/tailor?applicationId=${row.id}${cv && !row.master_archived ? `&amp;cvId=${cv}` : ''}">${icon('tailor')} Tailor CV</a>
  </div>`;
  return `<section class="panel"><h2>Documents</h2>${tailored}${master}</section>`;
}

/** Makes status and reminder updates directly accessible without resubmitting other saved details. */
export function applicationDetails(row: TrackedApplication, message = '', now = new Date()): string {
  const canApply = !row.application_date && ['interested', 'preparing'].includes(row.status);
  const link = row.source_url
    ? `<a class="button-secondary" href="${escapeHtml(row.source_url)}" target="_blank" rel="noopener noreferrer">Open advert ↗</a>`
    : '';
  const guidance =
    canApply && row.tailored_cv_id && !row.follow_up_date
      ? 'Review your documents before submitting.'
      : row.status === 'applied' && !row.follow_up_date && applicationNeedsAttention(row, now)
        ? 'Consider following up or setting a date to check back.'
        : responseGuidance(row, now);
  return `<div class="tracker-detail">
    <a class="inline-action mb-4" href="/applications">${icon('arrow-right', 'rotate-180')} Applications</a>
    <div class="page-heading">
      <div><h1>${escapeHtml(row.job_title)}</h1>
      <p>${escapeHtml(row.company_name)}${row.location ? ` · ${escapeHtml(row.location)}` : ''}</p></div>
      <div class="actions">${link}<a class="button-secondary" href="/applications/${row.id}/edit">${icon('edit')} Edit application</a></div>
    </div>
    ${message ? `<p class="notice mb-4" role="status">${escapeHtml(message)}</p>` : ''}
    <div class="tracker-layout">
      <section class="panel tracker-state">
        <div class="actions justify-between"><h2>Progress</h2>${statusBadge(row.status)}</div>
        <p class="tracker-summary${applicationNeedsAttention(row, now) ? ' tracker-due' : ''}">
          ${row.application_date ? `Submitted ${ageLabel(row, now).toLowerCase()} · ` : ''}${escapeHtml(guidance)}
        </p>
        ${
          canApply
            ? `<form method="post" action="/applications/${row.id}/applied" class="mt-4">
          <button class="button-secondary">${icon('check')} Mark as applied today</button>
        </form>`
            : ''
        }
        <form method="post" action="/applications/${row.id}/progress" class="tracker-form tracker-divide">
          ${progressFields(row)}
          <div class="actions justify-between mt-4">
            <span class="tracker-updated">Updated ${formatDate(row.updated_at)}</span>
            <button class="button-primary">Save progress</button>
          </div>
        </form>
      </section>
      ${linkedDocuments(row)}
      <section class="panel tracker-context">
        <div class="actions justify-between"><h2>Notes</h2><a class="inline-action" href="/applications/${row.id}/edit#notes">${row.notes ? 'Edit notes' : 'Add notes'}</a></div>
        <p class="whitespace-pre-wrap">${escapeHtml(row.notes || 'Keep contacts, deadlines and interview details here.')}</p>
        ${row.job_description ? `<details><summary>Job description</summary><p class="whitespace-pre-wrap">${escapeHtml(row.job_description)}</p></details>` : ''}
      </section>
    </div>
  </div>`;
}

/** Accepts only real MySQL calendar dates while keeping optional inputs blank. */
function validCalendarDate(value: string): boolean {
  if (!value) return true;
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Normalises progress updates from either form, refusing invalid stage or date values. */
export function applicationProgress(body: Record<string, unknown>, now = new Date()) {
  const status = isApplicationStatus(body.status) ? body.status : null;
  const submitted = String(body.applicationDate ?? '').trim();
  const followUp = String(body.followUpDate ?? '').trim();
  let error = '';
  if (!status) error = 'Choose a valid application status.';
  else if (!validCalendarDate(submitted) || submitted > formatDate(now, true))
    error = 'Enter a valid submission date on or before today.';
  else if (!validCalendarDate(followUp)) error = 'Enter a valid follow-up date.';
  return { status, submitted: submitted || null, followUp: followUp || null, error };
}

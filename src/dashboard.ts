import type { Pool } from 'mysql2/promise';
import { nextAction, reminderQueue, reminderText, type HomeJob as Job } from './onboarding';
import { icon, type IconName } from './icons';
import type { Cv, JobApplication, Tailored } from './types';
import { countLabel, cvName, escapeHtml, formatDate, tailoredName, uploadForm } from './view';
import { statusBadgeClass, statusLabel } from './tracker';

type DashboardData = {
  jobs: Job[];
  cvs: Cv[];
  packs: Tailored[];
  name?: string | null;
  ai: boolean;
  careerFacts?: number;
};

/** Read only the fields used at home. No document contents or full job descriptions leave the database. */
export async function homeForUser(pool: Pool, userId: number, name?: string | null): Promise<string> {
  const [[jobs], [cvs], [packs], [counts]] = await Promise.all([
    pool.query<JobApplication[]>(
      `SELECT id, job_title, company_name, status, application_date, follow_up_date, tailored_cv_id
      FROM job_applications WHERE user_id=? ORDER BY updated_at DESC, id DESC`,
      [userId],
    ),
    pool.query<Cv[]>(
      `SELECT c.id, c.original_filename, c.version_number, c.created_at, d.display_name document_name
      FROM cv_documents c LEFT JOIN document_metadata d ON d.user_id=c.user_id AND d.document_type='master_cv' AND d.document_id=c.id
      WHERE c.user_id=? AND d.archived_at IS NULL ORDER BY c.created_at DESC, c.id DESC LIMIT 3`,
      [userId],
    ),
    pool.query<Tailored[]>(
      `SELECT t.id, t.job_title, t.company_name, t.revision_number, t.created_at, d.display_name document_name
      FROM tailored_cvs t LEFT JOIN document_metadata d ON d.user_id=t.user_id AND d.document_type='tailored_cv' AND d.document_id=t.id
      WHERE t.user_id=? AND d.archived_at IS NULL ORDER BY t.created_at DESC, t.id DESC LIMIT 3`,
      [userId],
    ),
    pool.query<import('mysql2/promise').RowDataPacket[]>(
      'SELECT COUNT(*) total FROM career_facts WHERE user_id=? AND archived_at IS NULL',
      [userId],
    ),
  ]);
  return dashboard({
    careerFacts: Number(counts[0].total),
    jobs,
    cvs,
    packs,
    name,
    ai: Boolean(process.env.OPENAI_API_KEY),
  });
}

/** Decide whether to start a CV or offer a concrete continuation of an existing application. */
export function dashboard(
  { jobs, cvs, packs, name, ai, careerFacts = 0 }: DashboardData,
  today = new Date(),
): string {
  const firstName = name?.trim().split(/\s+/)[0];
  const greeting = firstName
    ? `Hello, ${escapeHtml(firstName)}`
    : jobs.length || cvs.length || packs.length
      ? 'Your job search'
      : 'Welcome to Job Tune';
  const header = `<header class="page-heading">
    <div><p class="today">${new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(today)}</p>
    <h1>${greeting}</h1></div>
    <div class="actions"><a class="button-${cvs.length ? 'secondary' : 'primary'}" href="/applications/new">${icon('plus')}Add application</a>
    ${cvs.length ? `<a class="button-primary" href="/tailor">${icon('tailor')}Tailor CV</a>` : ''}</div></header>`;
  if (!jobs.length && !cvs.length && !packs.length && !careerFacts) {
    return (
      header +
      `<section class="home-start">
      <div><h2>Start with your CV</h2>
      <p>${
        ai
          ? 'Add your CV, then paste a job advert to get a tailored CV and cover letter for review.'
          : 'Add your CV, then paste a job advert to check for matching terms and create a basic cover letter.'
      }</p>
      ${uploadForm('tailor')}
      </div></section>
      <div class="home-options">
        ${shortcut('/career/new', 'career', 'Build a CV from scratch', 'Add a role and record what you did.')}
        ${shortcut('/profile', 'profile', 'Set up contact details', 'Choose what appears on your documents.')}
      </div>`
    );
  }
  const noJob = !jobs.length;
  const feature = nextAction(
    {
      jobs,
      hasCv: Boolean(cvs.length),
      careerFacts,
      latestPack: packs[0] && { id: packs[0].id, title: tailoredName(packs[0]) },
    },
    today,
  );
  const files = [
    ...cvs.map((cv) => ({
      title: cvName(cv),
      label: `Master CV · v${cv.version_number}`,
      created: cv.created_at,
      url: `/cvs/${cv.id}`,
      symbol: 'documents' as const,
    })),
    ...packs.map((pack) => ({
      title: tailoredName(pack),
      label: `${pack.company_name || 'Application pack'} · v${pack.revision_number}`,
      created: pack.created_at,
      url: `/tailored/${pack.id}`,
      symbol: 'layers' as const,
    })),
  ].sort((a, b) => b.created.getTime() - a.created.getTime());
  const stages = ['applied', 'interview', 'offer'] as const;
  return (
    header +
    `
    <section class="home-banner">
      <div><h2>${escapeHtml(feature.title)}</h2><p>${escapeHtml(feature.copy)}</p>
        <a class="inline-action" href="${feature.href}">${feature.action}${icon('arrow-right')}</a>
      </div>
    </section>
    <div class="home-columns">
      <section class="panel">
        <header><h2>Applications</h2><a class="inline-action" href="/applications">View all${icon('chevron-right')}</a></header>
        ${
          noJob
            ? shortcut(
                '/applications/new',
                'applications',
                'Save your first job',
                'Track its status and set a reminder.',
              )
            : `<div class="stages">${stages.map((stage) => `<a href="/applications?filter=${stage}"><b>${jobs.filter((j) => j.status === stage).length}</b>${statusLabel(stage)}</a>`).join('')}</div>
           ${jobs
             .slice(0, 5)
             .map(
               (job) => `<a class="job-row" href="/applications/${job.id}">
              <span><strong>${escapeHtml(job.job_title)}</strong><small>${escapeHtml(job.company_name)}</small></span>
              <span class="${statusBadgeClass(job.status)}">${statusLabel(job.status)}</span>${icon('chevron-right')}</a>`,
             )
             .join('')}`
        }
      </section>
      <div class="home-side">
        ${
          jobs.length
            ? `<section class="panel">
          <header><h2>Follow-ups</h2><a class="inline-action" href="/applications/timeline">Timeline${icon('chevron-right')}</a></header>
          ${reminders(jobs, today)}
        </section>`
            : ''
        }
        <section class="panel">
          <header><h2>Recent documents</h2><a class="inline-action" href="/documents">View all${icon('chevron-right')}</a></header>
          ${
            files.length
              ? files
                  .slice(0, 3)
                  .map((file) => shortcut(file.url, file.symbol, file.title, file.label))
                  .join('')
              : shortcut('/documents#upload', 'upload', 'Add your CV', 'Reuse it for future applications.')
          }
        </section>
      </div>
    </div>`
  );
}

/** Surface due and upcoming reminders in date order without reopening closed jobs. */
function reminders(jobs: Job[], today: Date): string {
  const upcoming = reminderQueue(jobs, today);
  return (
    upcoming
      .slice(0, 3)
      .map(({ job, days }) =>
        shortcut(
          `/applications/${job.id}`,
          days <= 0 ? 'clock' : 'timeline',
          job.company_name,
          days > 0
            ? job.follow_up_date
              ? formatDate(job.follow_up_date)
              : `Check in ${countLabel(days, 'day')}`
            : reminderText(job, today),
        ),
      )
      .join('') || '<p class="muted py-5">Set a follow-up date on an application to see it here.</p>'
  );
}

/** Render a whole-row link with a short label and useful context. */
function shortcut(href: string, symbol: IconName, title: string, detail: string): string {
  return `<a class="shortcut" href="${href}"><span class="tile tile-${symbol}">${icon(symbol)}</span>
    <span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(detail)}</small></span>${icon('chevron-right')}</a>`;
}

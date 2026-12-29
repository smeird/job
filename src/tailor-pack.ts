import { CV_FRAMEWORKS } from './cv-frameworks';
import { buildProfessionalDocumentLayout, type ProfessionalDocumentProfile } from './documents';
import { icon } from './icons';
import { storedPresentation } from './tailor-form';
import { changedLines, jobTerms } from './tailor-review';
import { TAILORING_FOCUS_LABELS, TAILORING_TONE_LABELS } from './tailoring';
import type { JobApplication, Tailored } from './types';
import { countLabel, escapeHtml, formatDate, tailoredName } from './view';

/** Describes only the presentation choices actually used to produce the file. */
export function tailoringSummary(output: Tailored): string {
  if (output.generation_mode === 'local_fallback') return 'Local check · Original CV wording';
  const { controls, framework, model } = storedPresentation(output);
  return [
    model || output.generation_mode,
    CV_FRAMEWORKS[framework].shortLabel,
    TAILORING_FOCUS_LABELS[controls.focus],
    TAILORING_TONE_LABELS[controls.tone],
  ].join(' · ');
}

/** Uses the same contact information and document structure as exported Word and PDF files. */
function preview(output: Tailored, profile: ProfessionalDocumentProfile, letter: boolean): string {
  const layout = buildProfessionalDocumentLayout(letter ? output.cover_letter_text || '' : output.tailored_text, {
    kind: letter ? 'cover_letter' : 'cv',
    profile,
    companyName: output.company_name,
    jobTitle: output.job_title,
    createdAt: output.created_at,
  });
  return `<article class="tailor-paper" aria-label="${letter ? 'Cover letter' : 'CV'} preview">
    <header><h2>${escapeHtml(layout.title)}</h2>${layout.contactLines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</header>
    ${layout.blocks.map((block) => `<p class="paper-${block.kind}">${escapeHtml(block.text)}</p>`).join('')}
  </article>`;
}

/** Links to server-rendered review sections, retaining working back, forward and direct links. */
function navigation(base: string, active: string, sections: string[][]): string {
  return `<nav class="tailor-tabs" id="preview" aria-label="Review documents">${sections
    .map(
      ([key, label]) =>
        `<a href="${base}?view=${key}#preview"${active === key ? ' aria-current="page"' : ''}>${label}</a>`,
    )
    .join('')}</nav>`;
}

/** Highlights exact unmatched lines while preserving untrusted text as text. */
function differences(text: string, opposite: string): string {
  const marked = changedLines(opposite, text).map(({ text, changed }) =>
    changed ? `<mark>${escapeHtml(text)}</mark>` : escapeHtml(text),
  );
  return `<p class="tailor-raw">${marked.join('\n')}</p>`;
}

/** Shows both versions of the raw wording so that omissions are visible alongside additions. */
function compareText(left: string, right: string, leftLabel: string, rightLabel: string): string {
  const same = left.trim() === right.trim();
  return `<p class="tailor-help mb-4">${same ? 'The wording is identical.' : 'Highlighted lines appear on only one side. Moving a line or adding spaces won’t highlight it.'}</p>
    <div class="tailor-pair">
      <article><h2 class="tailor-section">${leftLabel}</h2>${differences(left, right)}</article>
      <article><h2 class="tailor-section">${rightLabel}</h2>${differences(right, left)}</article>
    </div>`;
}

/** Presents a compact selection of literal advert terms, avoiding a misleading suitability score. */
function wordCheck(output: Tailored): string {
  const { shared, advertOnly } = jobTerms(output.tailored_text, output.job_description);
  return `<div class="tailor-word-check">
    <h3>In the CV and advert</h3>
    <p>${shared.length ? escapeHtml(shared.join(', ')) : 'No matching terms found.'}</p>
    ${advertOnly.length ? `<h3>Only in the advert</h3><p>${escapeHtml(advertOnly.join(', '))}</p>` : ''}
    <p class="tailor-help">This checks exact wording only. Include terms you can support with evidence.</p>
  </div>`;
}

/** Makes the summary and guidance available without obscuring long documents on mobile. */
function changes(output: Tailored): string {
  const local = output.generation_mode === 'local_fallback';
  return `<section class="panel tailor-pad">
    <h2 class="tailor-section">${local ? 'Local CV check' : 'What changed'}</h2>
    ${
      local
        ? '<p>AI drafting was off. The CV wording is unchanged. Check your cover letter and signature before sending.</p>'
        : `<p class="tailor-raw">${escapeHtml(output.change_summary)}</p>
     ${output.tailoring_notes ? `<p class="mt-3"><strong>Your guidance</strong><br>${escapeHtml(output.tailoring_notes)}</p>` : ''}
     <p class="tailor-help">${escapeHtml(tailoringSummary(output))}</p>`
    }
    ${local ? wordCheck(output) : `<details class="tailor-advanced"><summary>Check advert wording</summary>${wordCheck(output)}</details>`}
  </section>`;
}

/** Offers one clearly labelled format choice per available file. */
function downloadRow(output: Tailored, letter = false): string {
  const label = letter ? 'Cover letter' : 'CV';
  const base = `/tailored/${output.id}/${letter ? 'cover-letter' : 'download'}`;
  return `<div class="tailor-download"><span>${label}</span>
    <a class="button-secondary" href="${base}.pdf" aria-label="Download ${label} as PDF">PDF</a>
    <a class="button-secondary" href="${base}.docx" aria-label="Download ${label} as Word">Word</a>
  </div>`;
}

/** Keeps optional delivery out of the main review until explicitly requested. */
function emailPanel(output: Tailored): string {
  return `<details class="tailor-advanced">
    <summary>Email Word files</summary>
    <form method="post" action="/tailored/${output.id}/email">
      <label class="tailor-label">Recipient<input class="field" type="email" name="recipient" maxlength="255" required></label>
      <label class="tailor-label">Subject<input class="field" name="subject" maxlength="255" value="Application for ${escapeHtml(output.job_title || 'the role')}"></label>
      <label class="tailor-label">Message<textarea class="field" name="message" rows="4" maxlength="5000">Please find my CV${output.cover_letter_text ? ' and cover letter' : ''} attached for your consideration.</textarea></label>
      <fieldset class="grid gap-2 my-4">
        <legend class="mb-2 font-semibold">Attachments</legend>
        <label><input type="checkbox" name="includeCv" value="1" checked> CV (.docx)</label>
        ${output.cover_letter_text ? '<label><input type="checkbox" name="includeCoverLetter" value="1" checked> Cover letter (.docx)</label>' : ''}
      </fieldset>
      <button class="button-primary">Send email</button>
    </form>
  </details>`;
}

/** Provides direct comparison links for each earlier or later revision including archived copies. */
function revisionHistory(output: Tailored, history: Tailored[]): string {
  return `<details class="panel tailor-pad" id="versions"${history.length > 1 ? ' open' : ''}>
    <summary>${countLabel(history.length, 'saved version')}</summary>
    ${history
      .map(
        (version) => `<section class="tailor-version">
      <h3>Version ${version.revision_number}${version.id === output.id ? ' · Viewing' : ''}${version.archived_at ? ' · In trash' : ''}</h3>
      <p>${formatDate(version.created_at)} · ${escapeHtml(tailoringSummary(version))}</p>
      ${
        version.id === output.id
          ? ''
          : `<div class="actions">
        <a class="inline-action" href="/tailored/${output.id}/compare/${version.id}">Compare</a>
        <a class="inline-action" href="/tailored/${version.id}">Open v${version.revision_number}</a></div>`
      }
    </section>`,
      )
      .join('')}
  </details>`;
}

/** Routes back to the linked record instead of prompting for a duplicate application. */
function packActions(output: Tailored, applications: JobApplication[]): string {
  if (output.archived_at) return '<a class="button-secondary" href="/documents/trash">Open trash</a>';
  const action = applications.length === 1 ? `?application=${applications[0].id}` : '';
  const tracking = applications.length
    ? applications
        .map(
          (application) =>
            `<a class="button-primary" href="/applications/${application.id}">${icon('applications')}${applications.length === 1 ? 'View application' : escapeHtml(application.job_title)}</a>`,
        )
        .join('')
    : `<a class="button-primary" href="/applications/from/${output.id}">${icon('plus')}Track application</a>`;
  return `<a class="button-secondary" href="/tailored/${output.id}/retailor${action}">${icon('tailor')}${output.generation_mode === 'local_fallback' && !process.env.OPENAI_API_KEY ? 'Edit letter' : 'Re-tailor'}</a>${tracking}`;
}

/** Renders one chosen section at a time, with downloads, history and follow-through to the tracker. */
export function packReview(
  output: Tailored,
  options: {
    history: Tailored[];
    applications: JobApplication[];
    profile: ProfessionalDocumentProfile;
    email: boolean;
    section: unknown;
    updated: unknown;
    source?: string;
    sent?: boolean;
  },
): string {
  const { applications, profile, email, history, source } = options;
  const base = `/tailored/${output.id}`;
  const sections = [['cv', 'CV']];
  if (output.cover_letter_text) sections.push(['letter', 'Cover letter']);
  sections.push(['source', 'Compare source'], ['advert', 'Job advert']);
  const active = sections.find(([key]) => options.section === key)?.[0] || 'cv';
  const message =
    options.sent && email
      ? 'Your email was accepted for delivery.'
      : options.updated === '1' && applications.length
        ? 'These documents are now linked to your application.'
        : options.updated === 'conflict'
          ? 'Your documents are saved. The application changed during drafting, so check its links before updating it.'
          : '';
  const sourceTitle =
    output.source_mode === 'career' ? 'Saved career history' : escapeHtml(output.original_filename);
  const content =
    active === 'source'
      ? `<div class="tailor-pad">${source ? compareText(source, output.tailored_text, sourceTitle, 'CV text') : 'The original text is unavailable.'}</div>`
      : active === 'advert'
        ? `<div class="tailor-pad"><h2 class="tailor-section">Job description</h2><p class="tailor-raw">${escapeHtml(output.job_description)}</p></div>`
        : preview(output, profile, active === 'letter');
  return `<header class="page-heading"><div>
      <h1>${escapeHtml(tailoredName(output))}</h1>
      <p>${escapeHtml(output.company_name || output.original_filename)} · Version ${output.revision_number} · ${formatDate(output.created_at)}${output.archived_at ? ' · In trash' : ''}</p>
    </div><div class="actions tailor-actions">${packActions(output, applications)}</div>
      <nav aria-label="Jump to" class="tailor-shortcuts">
        <a class="inline-action" href="#preview">Preview</a>
        <a class="inline-action" href="#downloads">Downloads</a>
        ${history.length > 1 ? '<a class="inline-action" href="#versions">Versions</a>' : ''}
      </nav></header>
    ${message ? `<p role="status" class="notice mb-4">${message}</p>` : ''}
    <div class="tailor-grid tailor-review">
      <section class="panel tailor-preview">${navigation(base, active, sections)}${content}</section>
      <aside class="tailor-side">
        ${changes(output)}
        <section id="downloads" class="panel tailor-pad">
          <h2 class="tailor-section">${icon('download')} Download</h2>
          ${downloadRow(output)}${output.cover_letter_text ? downloadRow(output, true) : ''}
          ${email && !output.archived_at ? emailPanel(output) : ''}
        </section>
        ${revisionHistory(output, history)}
      </aside>
    </div>`;
}

/** Compares matching document types and controls across immutable revisions of one pack. */
export function comparePacks(left: Tailored, right: Tailored, section: unknown): string {
  const sections = [
    ['cv', 'CV'],
    ['summary', 'Change summary'],
  ];
  if (left.cover_letter_text || right.cover_letter_text) sections.push(['letter', 'Cover letter']);
  const active = sections.find(([key]) => section === key)?.[0] || 'cv';
  /** Picks the corresponding stored text without generating or editing a file. */
  function content(item: Tailored): string {
    if (active === 'summary') return item.change_summary;
    if (active === 'letter') return item.cover_letter_text || '';
    return item.tailored_text;
  }
  return `<header class="page-heading">
      <div><h1>Compare versions</h1><p>${escapeHtml(left.job_title || tailoredName(left))}</p></div>
      <a class="button-secondary" href="/tailored/${left.id}#versions">Back to versions</a>
    </header>
    <div class="panel">
      ${navigation(`/tailored/${left.id}/compare/${right.id}`, active, sections)}
      <div class="tailor-pad">
        <div class="tailor-pair mb-5">
          ${[left, right]
            .map(
              (version) => `<div>
            <a class="inline-action" href="/tailored/${version.id}">Open version ${version.revision_number} ${icon('arrow-right')}</a>
            <p class="tailor-help">${formatDate(version.created_at)} · ${escapeHtml(tailoringSummary(version))}</p>
            ${version.tailoring_notes ? `<p>${escapeHtml(version.tailoring_notes)}</p>` : ''}
          </div>`,
            )
            .join('')}
        </div>
        ${compareText(content(left), content(right), `Version ${left.revision_number}`, `Version ${right.revision_number}`)}
      </div>
    </div>`;
}

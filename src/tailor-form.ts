import { CV_FRAMEWORKS, cvFrameworkFromInput, type CvFramework } from './cv-frameworks';
import { icon } from './icons';
import { tailoringControlsFromInput, type TailoringControls } from './tailoring';
import type { Cv, JobApplication, Tailored } from './types';
import {
  countLabel,
  cvName,
  escapeHtml,
  focusOptions,
  modelOptions,
  modelTools,
  toneOptions,
  uploadForm,
} from './view';

export type Presentation = {
  controls: TailoringControls;
  framework: CvFramework;
  model: string;
};

export type TailorOptions = {
  ai: boolean;
  models: string[];
  newModels?: string[];
  discovery?: boolean;
  application?: JobApplication;
  link: boolean;
  letter?: string;
  error?: string;
} & Presentation;

export type TailorInput = {
  career: boolean;
  cvId: number;
  company: string;
  title: string;
  description: string;
};

/** Normalises presentation preferences for new drafts and previously saved versions. */
export function storedPresentation(output: Tailored): Presentation {
  return {
    controls: tailoringControlsFromInput(output.tailoring_focus, output.tailoring_tone, output.tailoring_notes),
    framework: cvFrameworkFromInput(output.cv_framework),
    model: output.model_name || '',
  };
}

/** Offers an inline upload or an evidence-based alternative before asking for the job advert. */
export function firstCv(application?: JobApplication, hasFacts = false): string {
  return `<div class="tailor-first">
    <header class="page-heading"><div><h1>Tailor your CV</h1>
      <p>Start with a Word CV. You can reuse it for every application.</p></div></header>
    <section class="panel tailor-pad">
      ${application ? `<p class="mb-4">Preparing for <strong>${escapeHtml(application.job_title)}</strong> at ${escapeHtml(application.company_name)}</p>` : ''}
      ${uploadForm('tailor', application?.id)}
      <div class="actions mt-5">${hasFacts ? '<a class="inline-action" href="/cvs/generate">Build a CV from career history</a>' : ''}
        <a class="inline-action" href="/documents/trash">Restore a CV from trash</a>
      </div>
    </section>
  </div>`;
}

/** Switches the evidence source without leaving the page or losing a pasted job advert. */
function sourceFields(input: TailorInput, cvs: Cv[], facts: number, roles: number, ai: boolean): string {
  const canUseCareer = ai && facts > 0;
  const career = input.career && canUseCareer;
  const missing = input.cvId && !cvs.some((cv) => cv.id === input.cvId);
  const options = cvs
    .map(
      (cv) =>
        `<option value="${cv.id}"${cv.id === input.cvId ? ' selected' : ''}>${escapeHtml(cvName(cv))} · v${cv.version_number}</option>`,
    )
    .join('');
  return `<fieldset class="tailor-source">
    <legend class="tailor-section">Your experience</legend>
    <a data-upload-cv class="inline-action" href="/documents#upload">${icon('upload')}Upload CV</a>
    ${
      canUseCareer
        ? `<div class="tailor-sources">
      <label><input class="sr-only" type="radio" name="sourceMode" value="cv"${career ? '' : ' checked'}>${icon('documents')}One CV</label>
      <label><input class="sr-only" type="radio" name="sourceMode" value="career"${career ? ' checked' : ''}>${icon('career')}Career history</label>
    </div>
    <p class="tailor-help tailor-career">We’ll draw from ${countLabel(facts, 'fact')} across ${countLabel(roles, 'role')}. The CV below links your documents together. Its text stays separate.</p>`
        : `<input type="hidden" name="sourceMode" value="cv">
    ${input.career ? `<p class="notice">${ai ? 'Add career facts to tailor from your history.' : 'Tailoring from career history needs AI.'} You can still use one CV here. <a class="inline-action" href="/career">Open career history</a></p>` : ''}`
    }
    <label class="tailor-label"><span class="tailor-cv">Source CV</span><span class="tailor-career">Link to master CV</span>
      <select class="field" name="cvId" required>${missing ? '<option selected value="">Choose an available CV</option>' : ''}${options}</select>
    </label>
    <p data-source-status role="status" class="tailor-help" hidden></p>
    ${missing ? '<p class="tailor-help" data-missing>The previous CV is unavailable. Choose another or restore it from trash.</p>' : ''}
    ${ai && !canUseCareer && !input.career ? '<p class="tailor-help">Want to combine roles from several CVs? <a class="inline-action" href="/career">Add career facts</a></p>' : ''}
  </fieldset>`;
}

/** Keeps everyday structure choices visible while allowing detailed control of model, tone and wording. */
function presentationFields(options: TailorOptions, revision = false): string {
  const { controls, framework, model, models, newModels } = options;
  if (!options.ai) {
    return `<h2 class="tailor-section">Local CV check</h2>
      <p>AI drafting is off. Compare wording with the advert and write your own cover letter or start with a template.</p>
      <details class="tailor-advanced"${revision || options.letter ? ' open' : ''}>
        <summary>${revision ? 'Edit cover letter' : 'Write your own letter'}</summary>
        <label class="tailor-label">Cover letter <span class="font-normal">(optional)</span>
          <textarea class="field" name="localLetter" rows="9" maxlength="12000" placeholder="Dear Hiring Team,">${escapeHtml(options.letter || '')}</textarea>
        </label>
        <p class="tailor-help">Include a greeting and signature. We add the date, company and subject. Leave blank for a basic template.</p>
      </details>
      <p class="tailor-help">Your CV wording stays the same. Downloads use the Job Tune layout and your <a href="/profile" class="inline-action" target="_blank" rel="noopener">contact details</a>.</p>
      <input name="model" type="hidden" value="${escapeHtml(model)}">
      <input name="cvFramework" type="hidden" value="${framework}">
      <input name="focus" type="hidden" value="${controls.focus}">
      <input name="tone" type="hidden" value="${controls.tone}">
      <input name="tailoringNotes" type="hidden" value="${escapeHtml(controls.notes)}">`;
  }
  const definitions = Object.entries(CV_FRAMEWORKS);
  return `<h2 class="tailor-section">CV &amp; cover letter</h2>
    <label class="tailor-label">CV structure
      <select class="field" name="cvFramework">
        ${definitions.map(([id, item]) => `<option value="${id}"${framework === id ? ' selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
      </select>
    </label>
    <div aria-live="polite" class="tailor-help">
      ${definitions.map(([id, item]) => `<span data-framework="${id}"${id === framework ? '' : ' hidden'}>${escapeHtml(item.description)}</span>`).join('')}
    </div>
    <details class="tailor-advanced"${revision || options.error || !models.length ? ' open' : ''}>
      <summary>Tone, emphasis &amp; model</summary>
      <label class="tailor-label">Tone<select class="field" name="tone">${toneOptions(controls.tone)}</select></label>
      <label class="tailor-label">Emphasis<select class="field" name="focus">${focusOptions(controls.focus)}</select></label>
      <label class="tailor-label">Writing guidance <span class="font-normal">(optional)</span>
        <textarea class="field" name="tailoringNotes" rows="3" maxlength="500" placeholder="Give mentoring more space if the source supports it.">${escapeHtml(controls.notes)}</textarea>
      </label>
      <label class="tailor-label">AI model<select class="field" name="model" required>${modelOptions(models, model, newModels)}</select></label>
      ${options.discovery ? modelTools() : ''}
    </details>
    <p class="tailor-help">OpenAI will use your source, advert and <a class="inline-action" href="/profile" target="_blank" rel="noopener">contact details</a> to draft both documents. Check every claim before sending.</p>`;
}

/** Makes links to tracked opportunities optional and specific to the selected record. */
function applicationChoice({ application, link }: TailorOptions): string {
  if (!application) return '';
  return `<input type="hidden" name="applicationId" value="${application.id}">
    <label class="tailor-link"><input type="checkbox" name="replaceApplication" value="1"${link ? ' checked' : ''}>
      <span>Link these files to <strong>${escapeHtml(application.job_title)}</strong> at ${escapeHtml(application.company_name)} in Applications</span>
    </label>`;
}

/** Renders both CV and career builds from one set of fields and preserves them on recoverable failures. */
export function tailorForm(
  input: TailorInput,
  options: TailorOptions,
  cvs: Cv[],
  facts: number,
  roles: number,
): string {
  const { ai, application } = options;
  return `<header class="page-heading"><div><h1>Tailor your CV</h1>
      <p>${ai ? 'Choose your source and paste the advert. You’ll review both documents before sending.' : 'Check your CV against a job advert and prepare a cover letter.'}</p></div>
      ${application ? `<a class="button-secondary" href="/applications/${application.id}">Back to application</a>` : ''}
    </header>
    ${options.error ? `<p role="alert" class="notice mb-4">${escapeHtml(options.error)}</p>` : ''}
    <form class="tailor-grid" action="/tailor" method="post" data-tailor
      data-progress-title="${ai ? 'Drafting your CV and letter' : 'Checking your CV'}"
      data-progress-message="${ai ? 'Using the selected experience and job advert. Your original stays safe.' : 'Comparing wording and preparing your documents.'}">
      <section class="panel tailor-pad">
        ${sourceFields(input, cvs, facts, roles, ai)}
        <fieldset class="tailor-job">
          <legend class="tailor-section">The opportunity</legend>
          <div class="grid gap-x-4 sm:grid-cols-2">
            <label class="tailor-label">Job title<input class="field" name="jobTitle" maxlength="255" value="${escapeHtml(input.title)}" placeholder="Product designer" required></label>
            <label class="tailor-label">Company<input class="field" name="companyName" maxlength="255" value="${escapeHtml(input.company)}" placeholder="Acme Studio" required></label>
          </div>
          <label class="tailor-label">Job description
            <textarea class="field" name="jobDescription" rows="8" minlength="30" required aria-describedby="advert-length" placeholder="Paste the full advert, including responsibilities and requirements…">${escapeHtml(input.description)}</textarea>
          </label>
          <p class="tailor-help" id="advert-length">At least 30 characters</p>
        </fieldset>
      </section>
      <section class="panel tailor-pad tailor-options">
        ${presentationFields(options)}
        ${applicationChoice(options)}
        <button class="button-primary">${icon(ai ? 'tailor' : 'search')}${ai ? 'Create CV &amp; letter' : 'Check CV &amp; create letter'}</button>
        <p class="tailor-caption">Saved to Documents for review</p>
      </section>
    </form>
    <dialog class="panel tailor-uploader tailor-pad" aria-labelledby="upload-cv-title">
      <div class="actions justify-between mb-4">
        <h2 id="upload-cv-title">Upload a new CV</h2>
        <button type="button" class="icon-button" aria-label="Close upload">${icon('close')}</button>
      </div>
      ${uploadForm('tailor', application?.id)}
      <p class="tailor-help" role="status"></p>
    </dialog>
    <script src="/assets/tailor.js" defer></script>`;
}

/** Keeps prior job and source details visible beside editable settings for the new immutable revision. */
export function revisionForm(output: Tailored, nextVersion: number, options: TailorOptions): string {
  const source = output.source_mode === 'career' ? 'Saved career history' : output.original_filename;
  return `<header class="page-heading"><div><h1>Create version ${nextVersion}</h1>
      <p>Start from the same source and advert. Your previous versions stay available.</p></div>
      <a class="button-secondary" href="/tailored/${output.id}">Cancel</a>
    </header>
    ${options.error ? `<p role="alert" class="notice mb-4">${escapeHtml(options.error)}</p>` : ''}
    <form class="tailor-grid" action="/tailored/${output.id}/retailor" method="post" data-tailor
      data-progress-title="Creating another version" data-progress-message="Your earlier versions will remain available for comparison.">
      <section class="panel tailor-pad">
        <h2 class="tailor-section">${escapeHtml(output.job_title || 'Saved role')}</h2>
        <p class="tailor-help">${escapeHtml(output.company_name || '')}</p>
        <p class="tailor-original">${icon('documents')}${escapeHtml(source)}</p>
        <h3 class="mt-5 mb-3 font-semibold">Job description</h3>
        <p class="tailor-raw tailor-advert">${escapeHtml(output.job_description)}</p>
      </section>
      <section class="panel tailor-pad tailor-options">
        ${presentationFields(options, true)}
        ${applicationChoice(options)}
        <button class="button-primary">${icon('plus')}Create version ${nextVersion}</button>
        ${options.ai ? '<p class="tailor-caption">Your provider may charge for this request.</p>' : ''}
      </section>
    </form><script src="/assets/tailor.js" defer></script>`;
}

import { icon } from './icons';
import {
  TAILORING_FOCUS_LABELS,
  TAILORING_TONE_LABELS,
  type TailoringFocus,
  type TailoringTone,
} from './tailoring';
import type { Cv, Tailored } from './types';

/** Escapes untrusted strings before placing them in server-rendered HTML. */
export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' })[character] || character,
  );
}

/** Converts a database date into its calendar-day key without shifting it across time zones. */
export function calendarDateKey(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Returns a safely formatted date for inputs and human-readable lists. */
export function formatDate(value: string | Date | null | undefined, input = false): string {
  const key = calendarDateKey(value);
  if (!key) return '';
  if (input) return key;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${key}T00:00:00Z`));
}

/** Returns an unambiguous UTC timestamp for site-wide operational checks. */
export function formatDateTime(value: string | Date | null): string {
  if (!value) return 'Unknown';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return `${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }).format(date)} UTC`;
}

/** Formats a count with the correct singular or plural label for compact administration summaries. */
export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Returns the best user-facing name for a master CV while retaining its original filename. */
export function cvName(cv: Cv): string {
  return cv.document_name || cv.original_filename;
}

/** Returns the best user-facing name for a tailored application pack. */
export function tailoredName(output: Tailored): string {
  return output.document_name || output.job_title || `Application pack ${output.id}`;
}

/** Renders selectable model options and marks models found by the latest refresh. */
export function modelOptions(models: string[], selected: string, newModelIds: string[] = []): string {
  if (!models.length) return '<option value="">No models available</option>';
  const newModels = new Set(newModelIds);
  return models
    .map(
      (model) =>
        `<option value="${escapeHtml(model)}"${model === selected ? ' selected' : ''}>${newModels.has(model) ? 'New · ' : ''}${escapeHtml(model)}</option>`,
    )
    .join('');
}

/** Keep discovery separate from form submission, including when the user has unsaved CV changes. */
export function modelTools(settings?: { checkedAt?: string; minutes: number }): string {
  const refresh = settings
    ? 'type="submit" formaction="/settings/models/refresh" formnovalidate'
    : 'type="button"';
  return `<div class="model-tools" data-model-tools>
    <div class="model-actions">
      <button class="inline-action" ${refresh} data-model-refresh>${icon('refresh')}Refresh models</button>
      <button class="inline-action" type="button" data-model-test aria-describedby="model-test-info">${icon('check')}Test model</button>
    </div>
    ${settings ? `<span><span data-model-checked>${settings.checkedAt ? `Last refreshed ${formatDateTime(settings.checkedAt)}.` : 'Showing configured models.'}</span> You can refresh every ${countLabel(settings.minutes, 'minute')}.</span>` : ''}
    <span id="model-test-info">Tests use sample text only. OpenAI may charge for the test.</span>
    <span role="status" aria-atomic="true" data-model-status></span>
  </div><script src="/assets/models.js" defer></script>`;
}

/** Renders the closed list of factual emphasis choices for initial and repeated tailoring. */
export function focusOptions(selected: TailoringFocus): string {
  return (Object.entries(TAILORING_FOCUS_LABELS) as Array<[TailoringFocus, string]>)
    .map(
      ([value, label]) =>
        `<option value="${value}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`,
    )
    .join('');
}

/** Renders the closed list of professional tone choices for initial and repeated tailoring. */
export function toneOptions(selected: TailoringTone): string {
  return (Object.entries(TAILORING_TONE_LABELS) as Array<[TailoringTone, string]>)
    .map(
      ([value, label]) =>
        `<option value="${value}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`,
    )
    .join('');
}

/** Keeps an upload in its originating workflow, including a saved application when present. */
export function uploadForm(next: 'tailor' | 'documents' = 'documents', applicationId?: number): string {
  return `<form class="cv-upload" method="post" action="/cvs" enctype="multipart/form-data"
      data-progress-title="Reading your CV" data-progress-message="Saving the original Word file and extracting its text.">
    <input type="hidden" name="next" value="${next}">
    ${applicationId && applicationId > 0 && Number.isSafeInteger(applicationId) ? `<input type="hidden" name="applicationId" value="${applicationId}">` : ''}
    <label class="drop-target">
      <input type="file" name="cv" class="sr-only" required accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" aria-label="Choose a Word CV">
      ${icon('upload')}
      <strong aria-live="polite">Choose a file <span>or drop it here</span></strong>
      <small>Word document (.docx) · Up to 8 MB</small>
    </label>
    <button class="button-primary">${next === 'tailor' ? 'Upload &amp; continue' : 'Upload CV'}${icon('arrow-right')}</button>
  </form>`;
}

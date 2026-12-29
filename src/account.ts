import type { ModelCatalogue, UserProfile } from './types';
import { icon } from './icons';
import { countLabel, escapeHtml as html, formatDateTime, modelOptions } from './view';
import { passkeyBrowserScript } from './shell';

type Contact = Pick<
  UserProfile,
  | 'full_name'
  | 'phone'
  | 'address_line_1'
  | 'address_line_2'
  | 'city'
  | 'region'
  | 'postal_code'
  | 'country'
  | 'linkedin_url'
  | 'portfolio_url'
>;
const fields: Array<[keyof Contact, string, string, number, string, string?]> = [
  ['full_name', 'fullName', 'Full name', 255, 'name'],
  ['phone', 'phone', 'Phone', 80, 'tel', 'tel'],
  ['address_line_1', 'addressLine1', 'Address line 1', 255, 'address-line1'],
  ['address_line_2', 'addressLine2', 'Address line 2', 255, 'address-line2'],
  ['city', 'city', 'Town or city', 120, 'address-level2'],
  ['region', 'region', 'County or region', 120, 'address-level1'],
  ['postal_code', 'postalCode', 'Postcode', 40, 'postal-code'],
  ['country', 'country', 'Country', 120, 'country-name'],
  ['linkedin_url', 'linkedinUrl', 'LinkedIn URL', 500, 'url', 'url'],
  ['portfolio_url', 'portfolioUrl', 'Portfolio URL', 500, 'url', 'url'],
];

/** Validate URLs before saving any fields so a bad entry cannot wipe an existing link. */
export function contactValues(body: Record<string, unknown>) {
  const contact = {} as Contact;
  let error = '';
  for (const [key, name, label, limit, , type] of fields) {
    const value = String(body[name] || '').trim();
    contact[key] = value || null;
    if (value.length > limit) error = `Keep ${label.toLowerCase()} within ${limit} characters.`;
    if (type === 'url' && value) {
      try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
      } catch {
        error = `Enter a valid ${label} starting with https:// or http://.`;
      }
    }
  }
  return { contact, error };
}

/** Group optional profile fields by where they appear in a CV or letter. */
export function profileForm(profile: Contact | null, email: string, saved: boolean, error = ''): string {
  const inputs = fields.map(
    ([key, name, label, limit, autocomplete, type]) =>
      `<label>${label}<input class="field" name="${name}" maxlength="${limit}" autocomplete="${autocomplete}"
      type="${type || 'text'}" value="${html(profile?.[key] || '')}"${type === 'url' ? ' placeholder="https://"' : ''}></label>`,
  );
  return `<header class="page-heading"><div><h1>Contact details</h1>
    <p>Choose what to include on your CV and cover letter. All fields are optional.</p></div></header>
    ${error ? `<p class="notice mb-5" role="alert">${html(error)}</p>` : saved ? '<p class="notice mb-5" role="status">Contact details saved.</p>' : ''}
    <form class="panel account-form" action="/profile" method="post">
      <fieldset><legend>Personal details</legend>
        <p>The email on your documents is <strong>${html(email)}</strong>.</p>
        <div class="account-fields">${inputs.slice(0, 2).join('')}</div>
      </fieldset>
      <fieldset><legend>Location</legend>
        <p>Street address lines appear in the cover letter header only.</p>
        <div class="account-fields">${inputs.slice(2, 8).join('')}</div>
      </fieldset>
      <fieldset><legend>Professional links</legend>
        <div class="account-fields">${inputs.slice(8).join('')}</div>
      </fieldset>
      <div class="actions"><button class="button-primary">Save contact details</button><a class="button-secondary" href="/settings">Settings</a></div>
    </form>`;
}

type Preferences = {
  catalogue: ModelCatalogue | null;
  model: string;
  models: string[];
  ai: boolean;
  discovery: boolean;
  minutes: number;
  email: string;
  delivery: boolean;
};

/** Keep refresh and save feedback independent of user-supplied query text. */
function feedback(query: Record<string, unknown>): string {
  const added = Math.min(1000, Math.max(0, Math.floor(Number(query.added) || 0)));
  const message =
    query.saved === 'model'
      ? 'Default model saved.'
      : query.saved === 'passkey'
        ? 'Passkey added.'
        : query.modelCheck === 'recent'
          ? 'Models were checked recently. The saved list is up to date.'
          : query.modelCheck === 'updated'
            ? `Model list refreshed. ${countLabel(added, 'new model')} found.`
            : query.modelCheck === 'unavailable'
              ? 'Model discovery is disabled.'
              : query.modelCheck === 'error'
                ? 'Could not refresh the list. Your previous models are still available.'
                : '';
  return message ? `<p class="notice mb-5" role="status">${message}</p>` : '';
}

/** Present account access before optional services and expose only available provider actions. */
export function settings(prefs: Preferences, query: Record<string, unknown>): string {
  const { catalogue, models, model, ai, discovery, delivery } = prefs;
  return `<div class="account-page">
    <header class="page-heading"><div><h1>Settings</h1><p>${html(prefs.email)}</p></div>
      <form method="post" action="/logout"><button class="button-secondary">${icon('logout')}Log out</button></form></header>
    ${feedback(query)}
    <section class="panel preferences">
      <div><h2>Contact details</h2><p>Manage the name, address and links that appear on your documents.</p></div>
      <a class="button-secondary" href="/profile">Edit details${icon('chevron-right')}</a>
      <div><h2>Passkeys</h2><p>Keep a backup way to sign in if you lose access to a device.</p></div>
      <a class="button-secondary" href="/passkeys">Manage passkeys${icon('chevron-right')}</a>
    </section>
    <section class="panel account-form">
      <div><h2>AI drafting</h2>
        <p>${
          ai
            ? 'Choose the default for new CVs and cover letters. Model costs and availability can vary.'
            : 'AI drafting is off. You can check advert wording, write your own letter and build a CV from your career history.'
        }</p>
        <form action="/settings/model" method="post" class="model-form">
          <label>Default model${!ai ? ' when AI is available' : ''}<select class="field" name="model">${modelOptions(models, model, catalogue?.newModelIds)}</select></label>
          <button class="button-primary">Save model</button>
        </form>
      </div>
      ${
        discovery
          ? `<form method="post" action="/settings/models/refresh">
        <h2>Available models</h2><p>${catalogue ? `Last checked ${html(formatDateTime(catalogue.checkedAt))}. ` : ''}You can refresh the shared list every ${countLabel(prefs.minutes, 'minute')}.</p>
        <button class="button-secondary mt-4">Check for newer models</button></form>`
          : ''
      }
      <div><h2>Document email</h2><p>${
        delivery
          ? 'You can email Word attachments from an application pack after review.'
          : 'Direct sending is off. Download your files in Word or PDF to send them yourself.'
      }</p></div>
    </section>
  </div>`;
}

/** Identify enrolled credentials by dates without passing credential data to the browser. */
export function passkeys(rows: Array<{ created_at: Date; last_used_at: Date | null }>): string {
  return `<div class="max-w-2xl mx-auto">
    <a class="inline-action mb-5" href="/settings">← Settings</a>
    <header class="page-heading"><div><h1>Passkeys</h1><p>Add a second passkey on another device or a security key to keep access to your account.</p></div></header>
    <section class="panel account-form">
      <div><h2>${countLabel(rows.length, 'saved passkey')}</h2>
        ${rows
          .map(
            (row) => `<p class="mt-4">${icon('key')} Added ${formatDateTime(row.created_at)}<br>
          <span class="text-sm">${row.last_used_at ? 'Last sign-in ' + formatDateTime(row.last_used_at) : 'No sign-ins yet'}</span></p>`,
          )
          .join('')}
      </div>
      <div><button id="passkey-register" class="button-primary" type="button">${icon('plus')}Add passkey</button>
      <p id="passkey-status" role="status"></p></div>
    </section>${passkeyBrowserScript()}
  </div>`;
}

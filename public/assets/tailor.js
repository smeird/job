'use strict';

/** Describes the currently selected structure without moving focus away from the menu. */
function describeFramework() {
  const selected = document.querySelector('[data-tailor] select[name="cvFramework"]');
  if (!selected) return;
  for (const description of document.querySelectorAll('[data-framework]')) {
    description.hidden = description.dataset.framework !== selected.value;
  }
}

/** Validates trimmed job details before generation and shows how much more text is required. */
function checkJobDetails() {
  for (const input of document.querySelectorAll('[data-tailor] input[required]')) {
    input.setCustomValidity(input.value && !input.value.trim() ? 'Enter a value.' : '');
  }
  const advert = document.querySelector('[data-tailor] textarea[name="jobDescription"]');
  const counter = document.getElementById('advert-length');
  if (!advert || !counter) return;
  const length = advert.value.trim().length;
  const needed = advert.minLength - length;
  const help = needed > 0 ? `Add ${needed} more character${needed === 1 ? '' : 's'}` : '';
  advert.setCustomValidity(help);
  counter.textContent = !length ? 'At least 30 characters' : help || `${length.toLocaleString()} characters`;
}

document.querySelector('form[data-tailor]')?.addEventListener('input', checkJobDetails);
document.querySelector('[name="cvFramework"]')?.addEventListener('change', describeFramework);
window.addEventListener('pageshow', checkJobDetails);
window.addEventListener('pageshow', describeFramework);

/** Reuses the normal authenticated upload while keeping unsaved job and letter fields on the current page. */
function allowNewSource(dialog) {
  if (!dialog?.showModal) return;
  const open = document.querySelector('[data-upload-cv]');
  const close = dialog.querySelector('button[type="button"]');
  const form = dialog.querySelector('form');
  const submit = form.querySelector('button');
  const file = form.querySelector('[name="cv"]');
  const message = dialog.querySelector('[role="status"]');
  const select = document.querySelector('select[name="cvId"]');

  /** Use the Documents link as the fallback when native dialogs are unavailable. */
  function openUpload(event) {
    event.preventDefault();
    file.value = '';
    file.dispatchEvent(new Event('change'));
    dialog.showModal();
  }

  /** Clear a previous failure as soon as a different file is chosen. */
  function clearMessage() {
    message.textContent = '';
  }

  /** Keep the upload result visible until the server acknowledges it. */
  function closeUpload(event) {
    if (submit.disabled) event.preventDefault();
    else dialog.close();
  }

  /** Accept only a successful redirect to the saved CV in this same workspace. */
  async function upload(event) {
    event.preventDefault();
    if (submit.disabled) return;
    const data = new FormData(form);
    message.textContent = 'Saving your CV…';
    file.disabled = close.disabled = submit.disabled = true;
    try {
      const result = await fetch(form.action, { method: 'POST', body: data });
      const destination = new URL(result.url);
      const id = destination.searchParams.get('cvId');
      if (
        !result.ok ||
        destination.origin !== location.origin ||
        destination.pathname !== '/tailor' ||
        !/^\d+$/.test(id)
      ) {
        message.textContent =
          destination.pathname === '/login'
            ? 'Sign in again before uploading. Your entries are still here.'
            : 'We couldn’t read this CV. Try an unprotected Word file with selectable text.';
        return;
      }
      select.prepend(new Option(data.get('cv').name, id));
      select.value = id;
      document.querySelector('[data-missing]')?.remove();
      const status = document.querySelector('[data-source-status]');
      status.textContent = 'New CV uploaded and selected.';
      status.hidden = false;
      dialog.close();
      select.focus();
    } catch {
      message.textContent = 'We couldn’t confirm the upload. Check Documents before trying again.';
    } finally {
      file.disabled = close.disabled = submit.disabled = false;
    }
  }
  file.addEventListener('change', clearMessage);
  open.addEventListener('click', openUpload);
  close.addEventListener('click', closeUpload);
  dialog.addEventListener('cancel', closeUpload);
  form.addEventListener('submit', upload);
}

allowNewSource(document.querySelector('.tailor-uploader'));

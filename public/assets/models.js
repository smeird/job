'use strict';

/** Check project models without submitting the surrounding settings, advert or CV form. */
function attachModelTools(tools) {
  const form = tools.closest('form');
  const select = form.querySelector('select[name="model"]');
  const refresh = tools.querySelector('[data-model-refresh]');
  const test = tools.querySelector('[data-model-test]');
  const status = tools.querySelector('[data-model-status]');
  const checked = tools.querySelector('[data-model-checked]');
  const submit = form.querySelector('button:not([type]), button[type="submit"]:not([data-model-refresh])');

  /** Require an explicit replacement when the previous model disappears. */
  function requireChoice() {
    select.querySelector('option[value=""]')?.remove();
    const prompt = select.options.length ? 'Choose another model' : 'No models available';
    select.prepend(new Option(prompt, '', true, true));
    select.value = '';
    if (select.options.length === 1) status.textContent = 'No models are available. Refresh the list later.';
  }

  /** Populate the menu with plain text and preserve a still-available choice. */
  function replaceModels(data) {
    const current = select.value;
    const added = new Set(data.newModelIds);
    const options = [];
    for (const id of data.models) {
      options.push(new Option(added.has(id) ? 'New · ' + id : id, id, id === current, id === current));
    }
    select.replaceChildren(...options);
    if (checked) checked.textContent = 'Last refreshed ' + data.checkedAt + '.';
    if (!data.models.includes(current)) {
      if (current) status.textContent += ' Your previous model is unavailable. Choose another model.';
      requireChoice();
    }
  }

  /** Send only the selected ID for testing and no document fields for either operation. */
  async function check(event) {
    event.preventDefault();
    const testing = event.currentTarget === test;
    if (refresh.disabled || (testing && !select.value)) return;
    refresh.disabled = test.disabled = select.disabled = submit.disabled = true;
    status.textContent = testing ? 'Testing ' + select.value + '…' : 'Checking OpenAI for models…';
    try {
      const response = await fetch('/settings/models/' + (testing ? 'test' : 'refresh'), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': readCookie('job_tune_csrf'),
        },
        body: JSON.stringify(testing ? { model: select.value } : {}),
      });
      if (
        response.redirected ||
        (response.status === 403 && !response.headers.get('content-type')?.includes('json'))
      ) {
        status.textContent = 'Your session expired. Sign in again before checking models.';
        return;
      }
      const data = await response.json();
      status.textContent = data.message;
      if (!response.ok) return;
      if (!testing) replaceModels(data);
      else if (data.result === 'unavailable') {
        select.selectedOptions[0].remove();
        requireChoice();
      }
    } catch {
      status.textContent = 'Couldn’t check models. Try again later.';
    } finally {
      refresh.disabled = select.disabled = submit.disabled = false;
      test.disabled = !select.value;
    }
  }

  /** Remove feedback for the previous model when a new one is chosen. */
  function selectionChanged() {
    status.textContent = '';
    test.disabled = !select.value;
  }

  refresh.addEventListener('click', check);
  test.addEventListener('click', check);
  select.addEventListener('change', selectionChanged);
  selectionChanged();
}
document.querySelectorAll('[data-model-tools]').forEach(attachModelTools);

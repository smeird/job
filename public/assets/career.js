'use strict';

/** Excludes the end date when a user indicates the role is current. */
function updateRoleDates() {
  const form = document.querySelector('[data-career-role]');
  if (form) form.elements.endDateText.disabled = form.elements.isCurrent.checked;
}

/** Disables hidden inputs and limits manual import to the number accepted by the server. */
function updateExcerptSelection() {
  const form = document.querySelector('[data-max-selection]');
  if (!form) return;
  const isNew = !form.elements.roleId?.value;
  const fields = form.querySelector('[data-new-role]');
  fields.hidden = fields.disabled = !isNew;
  const count = form.querySelectorAll('input[name="line"]:checked').length;
  const max = Number(form.dataset.maxSelection);
  for (const input of form.querySelectorAll('input[name="line"]')) {
    input.disabled = !input.checked && count >= max;
  }
  form.querySelector('output').value = count + (count === max ? ' selected (maximum)' : ' selected');
  form.querySelector('button').disabled = !count;
}

/** Keeps the displayed source in sync with the CV selector and warns before losing selections. */
function changeSource(event) {
  const select = event.target;
  if (
    document.querySelector('input[name="line"]:checked') &&
    !window.confirm('Switching CVs clears your current selection. Continue?')
  ) {
    select.form.reset();
    return;
  }
  select.form.requestSubmit();
}

/** Restores the visible form state on browser navigation and deep links. */
function prepareCareerPage() {
  updateRoleDates();
  updateExcerptSelection();
  const editor = document.getElementById('edit');
  if (editor && location.hash === '#edit') editor.open = true;
}

document.querySelector('[data-career-role]')?.addEventListener('change', updateRoleDates);
document.querySelector('[data-max-selection]')?.addEventListener('change', updateExcerptSelection);
document.querySelector('.career-switch select')?.addEventListener('change', changeSource);
window.addEventListener('pageshow', prepareCareerPage);
prepareCareerPage();

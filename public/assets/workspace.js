'use strict';

/** Keep native form validation, file picking and drag-and-drop in sync. */
function attachUpload(target) {
  const input = target.querySelector('input[type="file"]');
  const title = target.querySelector('strong');
  const hint = target.querySelector('small');
  const original = hint.textContent;
  /** Validate client-side for early feedback, before the server checks the document itself. */
  function fileChanged() {
    const file = input.files[0];
    const error = !file
      ? ''
      : !/\.docx$/i.test(file.name)
        ? 'Choose a Word document ending in .docx.'
        : file.size > 8 * 1024 * 1024
          ? 'This file is over 8 MB. Choose a smaller Word document.'
          : '';
    title.textContent = file?.name || 'Choose a file or drop it here';
    hint.textContent = error || (file ? 'Choose another file' : original);
    target.classList.toggle('invalid', Boolean(error));
    input.setCustomValidity(error);
  }
  /** Advertise an available drop destination. */
  function dragOver(event) {
    event.preventDefault();
    target.classList.add('drag-over');
  }
  /** Restore the resting appearance at the end of a drag. */
  function dragLeave() {
    target.classList.remove('drag-over');
  }
  /** Populate the ordinary multipart input and keep just one file per version. */
  function dropFile(event) {
    event.preventDefault();
    dragLeave();
    const file = event.dataTransfer.files[0];
    if (!file) return;
    const selection = new DataTransfer();
    selection.items.add(file);
    input.files = selection.files;
    fileChanged();
  }
  target.addEventListener('dragover', dragOver);
  target.addEventListener('dragleave', dragLeave);
  target.addEventListener('drop', dropFile);
  input.addEventListener('change', fileChanged);
  window.addEventListener('pageshow', fileChanged);
}
document.querySelectorAll('.drop-target').forEach(attachUpload);

/** Let the browser restore an interrupted form from same-site history where possible. */
function attachReturnButton(button) {
  if (!document.referrer || new URL(document.referrer).origin !== window.location.origin) return;
  button.hidden = false;
  button.addEventListener('click', () => history.back());
}
document.querySelectorAll('[data-return]').forEach(attachReturnButton);

import assert from 'node:assert/strict';
import test from 'node:test';
import { contactValues, profileForm } from '../src/account';
import { library, masterPreview, trash } from '../src/library';
import { currentSection, signInPage } from '../src/shell';
import type { Cv, Tailored } from '../src/types';
import { uploadForm } from '../src/view';

const source = {
  id: 2,
  original_filename: 'Candidate.docx',
  document_name: 'Portfolio CV',
  source_mode: 'upload',
  extracted_text: 'Company <script>example</script>',
  version_number: 1,
  created_at: new Date(2026, 6, 1),
} as Cv;
const first = {
  id: 4,
  original_filename: 'Candidate.docx',
  company_name: 'Eden & Sons',
  job_title: 'Quality lead',
  document_name: 'Original version',
  revision_group_key: null,
  revision_number: 1,
  has_cover_letter: 1,
  created_at: new Date(2026, 6, 2),
} as Tailored;
const second = {
  ...first,
  id: 7,
  document_name: 'Later version',
  revision_number: 2,
  revision_group_key: 'legacy-4',
  created_at: new Date(2026, 6, 3),
} as Tailored;

/** Keep search results sensitive to the original job title as well as the custom document name. */
test('renamed revisions remain grouped, dated, filtered and searchable', () => {
  const results = library([source], [first, second], 0, { q: 'Quality', type: 'tailored' });
  assert.ok(results.indexOf('Later version') < results.indexOf('Original version'));
  assert.match(results, /1 earlier version/);
  assert.match(results, /Eden &amp; Sons/);
  assert.match(results, /href="\/tailored\/7\/cover-letter.pdf"/);
  assert.doesNotMatch(results, /Portfolio CV/);
  const earlier = library([], [first, second], 0, { q: 'Original version' });
  assert.match(earlier, /href="\/tailored\/4"/);
  assert.doesNotMatch(earlier, /Later version/);
  const masters = library([source], [first], 1, { q: 'candidate.docx', type: 'master' });
  assert.match(masters, /href="\/cvs\/2"/);
  assert.doesNotMatch(masters, /href="\/tailored\/4"/);
});

/** A query parameter alone cannot expose links to a document outside the returned collection. */
test('library notices and CV previews use only the supplied records and escape CV text', () => {
  assert.doesNotMatch(library([source], [], 0, { master: 'created', cvId: '999' }), /\/cvs\/999/);
  assert.match(library([source], [], 0, { master: 'created', cvId: '2' }), /Master CV created/);
  const preview = masterPreview(source);
  assert.match(preview, /&lt;script&gt;/);
  assert.doesNotMatch(preview, /<script>/);
  assert.match(preview, /\/career\/import\?cvId=2/);
});

/** Explicit restore and typed destructive actions remain separate from active files. */
test('only trashed files offer the guarded delete form', () => {
  assert.doesNotMatch(library([source], [], 0, {}), /Delete forever/);
  const markup = trash([{ ...source, archived_at: new Date() } as Cv], [], null);
  assert.match(markup, /action="\/documents\/master\/2\/restore"/);
  assert.match(markup, /pattern="DELETE"/);
});

/** The upload destination is a closed choice with an optional positive job identifier. */
test('tailoring uploads remember the linked application', () => {
  assert.match(uploadForm('tailor', 17), /name="applicationId" value="17"/);
  assert.doesNotMatch(uploadForm('documents'), /applicationId/);
  assert.doesNotMatch(uploadForm('tailor', NaN), /applicationId/);
});

/** Sign-in and registration use the same passkey client without competing primary actions. */
test('shared shell exposes the right account action and workspace section', () => {
  assert.match(signInPage(false), /id="passkey-sign-in"/);
  assert.doesNotMatch(signInPage(false), /id="passkey-email"/);
  assert.match(signInPage(true), /id="passkey-email"/);
  assert.equal(currentSection('/applications/timeline'), '/applications');
  assert.equal(currentSection('/tailor/knowledge'), '/tailor');
  assert.equal(currentSection('/tailored/7'), '/documents');
  assert.equal(currentSection('/passkeys'), '/settings');
});

/** Preserve contact form entries for correction and escape account text on re-render. */
test('contact validation keeps the submitted data without accepting unsafe links', () => {
  const result = contactValues({ fullName: '  Ada <Example>  ', portfolioUrl: 'javascript:example()' });
  assert.match(result.error, /Portfolio URL/);
  assert.equal(result.contact.full_name, 'Ada <Example>');
  const view = profileForm(result.contact, 'ada@example.test', false, result.error);
  assert.match(view, /Ada &lt;Example&gt;/);
  assert.match(view, /role="alert"/);
  assert.equal(contactValues({ linkedinUrl: 'https://example.test/ada' }).error, '');
});

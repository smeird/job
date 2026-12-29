import assert from 'node:assert/strict';
import test from 'node:test';
import { careerImport, careerLibrary, masterBuilder } from '../src/career-views';
import { cvExcerpts, MAX_CV_SELECTION, roleFields, selectedExcerpts } from '../src/career-workspace';
import { buildMasterCvText } from '../src/master-cv';
import type { CareerKnowledgeRole } from '../src/career';
import type { CareerRole, Cv } from '../src/types';

const source = ' \r\nBuilt and tested three prototypes.\n  • Reported results.\nReported   results.\r\n- 15%\n';

/** Verifies source-backed import rejects posted text and out-of-range or malformed indices. */
test('manual selection only reads complete stored CV excerpts', () => {
  assert.deepEqual(cvExcerpts(source), [
    'Built and tested three prototypes.',
    'Reported results.',
    'Reported   results.',
    '- 15%',
  ]);
  assert.deepEqual(selectedExcerpts(source, '0'), ['Built and tested three prototypes.']);
  assert.deepEqual(selectedExcerpts(source, ['1', '2', '0', '0']), [
    'Reported results.',
    'Built and tested three prototypes.',
  ]);
  for (const input of [
    undefined,
    [],
    ['1', '4'],
    '0.5',
    '-1',
    '01',
    'Invented claim',
    ['2', null],
    new Array(MAX_CV_SELECTION + 1).fill('0'),
  ]) {
    assert.deepEqual(selectedExcerpts(source, input), []);
  }
  assert.deepEqual(cvExcerpts('X'.repeat(5001)), []);
});

/** Reusing a generated master CV should never add repeated bullet markers to a factual claim. */
test('master CV re-import preserves a source fact', () => {
  const factText = 'Prepared a launch plan.';
  const role: CareerKnowledgeRole = {
    employerName: 'Studio',
    jobTitle: 'Designer',
    facts: [{ category: 'project', factText, sourceLabel: 'User', userConfirmed: true }],
  };
  const master = buildMasterCvText([role], 'balanced');
  assert.deepEqual(selectedExcerpts(master, '2'), [factText]);
});

/** Ensures dates remain user-supplied and selecting current work clears stale end dates. */
test('career role field validation and current employment', () => {
  assert.equal(roleFields({ employerName: 'Studio', jobTitle: '   ' }), null);
  assert.equal(roleFields({ employerName: ['Studio'], jobTitle: 'Designer' }), null);
  const role = roleFields({
    employerName: ' Studio ',
    jobTitle: 'Designer',
    startDateText: '2021',
    endDateText: '2024',
    isCurrent: '1',
  });
  assert.deepEqual(role, {
    employer: 'Studio',
    title: 'Designer',
    start: '2021',
    end: null,
    current: true,
    summary: null,
    location: null,
  });
});

/** Keeps CV labels, text and employers escaped and automatic extraction hidden when unavailable. */
test('career import works without AI and excludes raw uploaded markup', () => {
  const cv = {
    id: 12,
    original_filename: '<test>.docx',
    extracted_text: '</label><script>alert(1)</script>',
    version_number: 1,
  } as Cv;
  const role = { id: 9, job_title: 'Designer', employer_name: '<Studio>', fact_count: 0 } as CareerRole;
  const view = careerImport([cv], cv, [role], 9, '', '');
  assert.match(view, /action="\/career\/import\/selected"/);
  assert.match(view, /name="line" value="0"/);
  assert.match(view, /value="9" selected/);
  assert.doesNotMatch(view, /<script>alert|<Studio>|<test>|Extract all roles/);
  assert.match(view, /&lt;script&gt;/);
  assert.match(careerImport([cv], cv, [role], 9, '<option>model</option>', ''), /Extract all roles/);
});

/** Empty library and builder paths offer immediately actionable alternatives. */
test('career onboarding avoids unavailable generation actions', () => {
  const empty = careerLibrary([], false, '');
  assert.match(empty, /href="\/career\/new"/);
  assert.match(empty, /href="\/documents#upload"/);
  assert.doesNotMatch(empty, /href="\/cvs\/generate"/);
  const builder = masterBuilder({ roles: [], roleCount: 0, factCount: 0 }, null, 'user@example.test');
  assert.doesNotMatch(builder, /action="\/cvs\/generate"/);
  assert.match(builder, /href="\/career\/import"/);
});

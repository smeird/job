import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applicationDetails,
  applicationForm,
  applicationProgress,
  filterApplications,
  nextAction,
  trackerQuery,
  trackerScreen,
  type TrackedApplication,
} from '../src/tracker';

const today = new Date(2026, 11, 29, 12);
const submitted = {
  id: 3,
  company_name: 'North Quay',
  job_title: 'Area Manager',
  location: 'Plymouth',
  application_date: '2026-11-10',
  status: 'applied' as const,
  follow_up_date: null,
  cv_document_id: null,
  tailored_cv_id: null,
};
const closed = { ...submitted, id: 5, status: 'accepted' as const, follow_up_date: '2026-12-19' };
const lead = {
  ...submitted,
  id: 12,
  company_name: 'Harbour',
  application_date: null,
  status: 'preparing' as const,
};
const all = [submitted, closed, lead];

/** Checks case-insensitive, multiword search across fields and groups available in both views. */
test('tracker group counts and results respect the current search', () => {
  const query = trackerQuery({ q: '  plyM manager Quay ', filter: 'attention' }, false);
  const { counts, visible } = filterApplications(all, query, today);
  assert.deepEqual(visible, [submitted]);
  assert.deepEqual(
    counts.map(({ count }) => count),
    [2, 2, 1, 1],
  );
  assert.deepEqual(filterApplications(all, { ...query, filter: 'accepted', timeline: true }, today).visible, [
    closed,
  ]);
  assert.deepEqual(filterApplications(all, { ...query, filter: 'quiet' }, today).visible, [submitted]);
  assert.equal(nextAction(closed, today), 'Closed');
});

/** Protects selection and URL generation from inherited object keys and non-scalar query values. */
test('tracker filter validation and result links', () => {
  assert.deepEqual(trackerQuery({ filter: 'constructor', q: ['one', 'two'] }, false), {
    filter: 'all',
    search: '',
    timeline: false,
  });
  const results = trackerScreen(all, trackerQuery({ filter: 'preparing', q: 'Harbour' }, false), today);
  assert.match(results, /href="\/applications\/timeline\?filter=preparing&amp;q=Harbour"/);
  assert.match(results, /href="\/applications\/12"/);
  assert.doesNotMatch(results, /href="\/applications\/3"/);
});

/** Keeps status and date validation identical for full and quick application changes. */
test('tracker progress validates real calendar dates and known statuses', () => {
  assert.deepEqual(
    applicationProgress({ status: 'applied', applicationDate: '2026-12-29', followUpDate: '2027-01-06' }, today),
    {
      status: 'applied',
      submitted: '2026-12-29',
      followUp: '2027-01-06',
      error: '',
    },
  );
  assert.ok(applicationProgress({ status: 'applied', applicationDate: '2026-12-30' }, today).error);
  assert.ok(applicationProgress({ status: 'applied', applicationDate: '2026-02-29' }, today).error);
  assert.ok(applicationProgress({ status: 'interested', followUpDate: '2026-02-30' }, today).error);
  assert.ok(applicationProgress({ status: '__proto__' }, today).error);
  assert.equal(applicationProgress({ status: 'preparing', followUpDate: '2028-02-29' }, today).error, '');
});

/** Ensures unsubmitted roles have their own section and the review queue has an informative empty state. */
test('timeline separates roles by recorded date and explains empty filters', () => {
  const timeline = trackerScreen(all, trackerQuery({}, true), today);
  assert.match(timeline, /By submission date[\s\S]+North Quay[\s\S]+No submission date[\s\S]+Harbour/);
  assert.match(trackerScreen([closed], trackerQuery({ filter: 'attention' }, false), today), /14 days/);
  assert.match(trackerScreen([], trackerQuery({}, false), today), /Save your first role/);
});

/** Preserves the saved advert and prevents external text from changing a form or tracker row. */
test('application views escape role names, search strings and adverts', () => {
  const input = '</textarea><script>alert(1)</script>';
  const form = applicationForm(
    { job_description: input, company_name: '" data-test="unsafe', notes: input },
    [],
    [],
  );
  assert.doesNotMatch(form, /<script>| data-test="unsafe/);
  assert.match(form, /&lt;\/textarea&gt;&lt;script&gt;/);
  assert.match(
    trackerScreen([{ ...submitted, job_title: input }], trackerQuery({}, false), today),
    /&lt;script&gt;/,
  );
  assert.doesNotMatch(trackerScreen(all, trackerQuery({ q: input }, false), today), /<script>/);
});

/** Checks the transition from an unlinked lead to a retained revision, including recoverable trash. */
test('application documents link to the right owner-scoped tailoring and revision routes', () => {
  const role = { ...lead, cv_document_id: 7, updated_at: today } as TrackedApplication;
  assert.match(applicationDetails(role, '', today), /href="\/tailor\?applicationId=12&amp;cvId=7"/);
  const linked = { ...role, tailored_cv_id: 23 } as TrackedApplication;
  assert.match(applicationDetails(linked, '', today), /href="\/tailored\/23\/retailor\?application=12"/);
  const trashed = applicationDetails({ ...linked, pack_archived: today } as TrackedApplication, '', today);
  assert.match(trashed, /href="\/documents\/trash"/);
  assert.doesNotMatch(trashed, /\/retailor/);
  assert.match(applicationForm(linked, [], []), /value="23" selected>Linked pack · in Trash/);
});

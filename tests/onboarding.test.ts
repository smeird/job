import assert from 'node:assert/strict';
import test from 'node:test';
import { nextAction, reminderQueue, type HomeJob } from '../src/onboarding';
import { dashboard } from '../src/dashboard';

const today = new Date(2026, 6, 20, 12);
const job: HomeJob = {
  id: 3,
  company_name: 'Sample',
  job_title: 'Editor',
  application_date: null,
  status: 'interested',
  follow_up_date: null,
  tailored_cv_id: null,
};
const base = { jobs: [], hasCv: true, careerFacts: 0 };

/** New users can immediately upload, create a CV from roles or save an advert. */
test('home offers direct entry points with accurate local guidance', () => {
  const home = dashboard({ jobs: [], cvs: [], packs: [], ai: false }, today);
  assert.match(home, /action="\/cvs"/);
  assert.match(home, /href="\/career\/new"/);
  assert.match(home, /href="\/applications\/new"/);
  assert.match(home, /matching terms/);
  assert.doesNotMatch(home, /No follow-ups due/);
});

/** Direct a saved CV to tailoring and a finished version to its actual review. */
test('first CV, career facts and first pack have distinct actions', () => {
  assert.equal(nextAction(base, today).href, '/tailor');
  assert.equal(nextAction({ ...base, hasCv: false, careerFacts: 2 }, today).href, '/cvs/generate');
  assert.equal(nextAction({ ...base, latestPack: { id: 15, title: 'Editor' } }, today).href, '/tailored/15');
});

/** A saved job should carry through to tailoring, and a linked pack should never trigger duplicate setup. */
test('preparing a role resumes at the current step', () => {
  assert.equal(nextAction({ ...base, jobs: [job] }, today).href, '/tailor?applicationId=3');
  assert.equal(nextAction({ ...base, jobs: [{ ...job, tailored_cv_id: 15 }] }, today).href, '/applications/3');
});

/** Follow-ups win over drafting and never include closed records. */
test('reminders are ordered consistently with explicit dates and default quiet periods', () => {
  const jobs: HomeJob[] = [
    job,
    { ...job, id: 4, status: 'applied', application_date: '2026-07-06' },
    { ...job, id: 5, follow_up_date: '2026-07-18' },
    { ...job, id: 6, status: 'accepted', follow_up_date: '2026-06-01' },
  ];
  assert.deepEqual(
    reminderQueue(jobs, today).map((item) => item.job.id),
    [5, 4],
  );
  const feature = nextAction({ ...base, jobs }, today);
  assert.equal(feature.title, '2 follow-ups due');
  assert.equal(feature.href, '/applications?filter=attention');
  assert.match(feature.copy, /overdue by 2 days/);
  assert.equal(nextAction({ ...base, jobs: [job, jobs[1]] }, today).href, '/applications/4');
});

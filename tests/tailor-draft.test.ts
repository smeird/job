import assert from 'node:assert/strict';
import test from 'node:test';
import { createDraft } from '../src/tailor-draft';
import { tailorForm, type TailorInput, type TailorOptions } from '../src/tailor-form';
import { packReview } from '../src/tailor-pack';
import { legacyRevisionRootId } from '../src/tailor-store';
import type { Cv, JobApplication, Tailored } from '../src/types';

const input: TailorInput = {
  cvId: 7,
  career: false,
  title: 'Researcher',
  company: 'Example & Co',
  description: 'Use SQL to run a weekly experiment with the research team.',
};
const options: TailorOptions = {
  ai: false,
  model: 'sample',
  models: ['sample'],
  framework: 'profile_led',
  controls: { focus: 'impact', tone: 'professional', notes: 'Focus on research.' },
  link: false,
};
const source = 'Sample Person\n\n• Built an SQL report.\n';

/** Provides a synthetic, scoped pack without using a live provider or database. */
function fixture(): Tailored {
  return {
    id: 3,
    job_title: input.title,
    company_name: input.company,
    job_description: input.description,
    original_filename: '<sample>.docx',
    tailored_text: source,
    generation_mode: 'local_fallback',
    cover_letter_text: 'Dear Team,\n\n<sample>\n\nKind regards,\nSample Person',
    revision_number: 1,
    created_at: new Date('2026-01-02T12:00:00Z'),
  } as Tailored;
}

/** Verifies that local drafting neither rewrites a CV nor exports a career evidence database as a CV. */
test('local check preserves source, supports an optional letter and rejects raw career snapshots', async () => {
  const basic = await createDraft(source, input, options, null, undefined);
  assert.equal(basic.tailoredText, source);
  assert.equal(basic.mode, 'local_fallback');
  assert.match(basic.summary, /SQL/);
  assert.match(basic.coverLetter, /Researcher at Example & Co/);
  const letter = 'Dear Team,\n\nI built a weekly SQL report.\n\nRegards,\nSample Person';
  const customised = await createDraft(source, input, { ...options, letter }, null, undefined);
  assert.equal(customised.coverLetter, letter);
  assert.equal(customised.tailoredText, source);
  await assert.rejects(createDraft(source, { ...input, career: true }, options, null, undefined), /snapshot/);
});

/** Checks the source and advert submitted to a stand-in provider and rejects incomplete generation. */
test('provider generation accepts only a complete CV, letter and review', async () => {
  const ai = { ...options, ai: true };
  /** Returns a local structured response and inspects the request without contacting a service. */
  const provider: typeof fetch = async (_url, request) => {
    const payload = JSON.parse(String(request?.body));
    assert.match(payload.instructions, /Job title \| Employer \| Dates/);
    assert.ok(payload.input.includes(source));
    assert.ok(payload.input.includes(input.description));
    assert.match(payload.input, /Profile-led/);
    assert.match(payload.input, /omissions/);
    return Response.json({
      output_text: JSON.stringify({ tailoredText: 'Summary', changeSummary: 'Reordered.', coverLetter: 'Letter' }),
    });
  };
  assert.equal((await createDraft(source, input, ai, null, 'stub', provider)).mode, 'openai');
  /** Simulates a syntactically valid, blank provider response. */
  const incomplete: typeof fetch = async () =>
    Response.json({ output_text: '{"tailoredText":" ","changeSummary":"Changed","coverLetter":"Letter"}' });
  await assert.rejects(createDraft(source, input, ai, null, 'stub', incomplete), /incomplete/);
});

/** Preserves form state safely when a provider failure or validation issue requires a retry. */
test('tailoring inputs and local letters are escaped and limited to their own source workflow', () => {
  const cv = { id: 7, version_number: 2, original_filename: 'Default.docx' } as Cv;
  const local = tailorForm(input, { ...options, letter: '</textarea><script>bad</script>' }, [cv], 4, 2);
  assert.match(local, /&lt;\/textarea&gt;&lt;script&gt;/);
  assert.match(local, /value="7" selected/);
  assert.doesNotMatch(local, /value="career"/);
  const ai = tailorForm({ ...input, career: true }, { ...options, ai: true }, [cv], 4, 2);
  assert.match(ai, /value="career" checked/);
  assert.doesNotMatch(ai, /name="localLetter"/);
});

/** Checks that saved applications lead back to the tracker and both previews escape user content. */
test('review offers a single tracker path, download choices and a safe comparison', () => {
  const output = fixture();
  const review = {
    history: [output],
    applications: [{ id: 12, job_title: 'Researcher' } as JobApplication],
    profile: {},
    email: false,
    updated: '1',
  };
  const letter = packReview(output, { ...review, section: 'letter' });
  assert.match(letter, /href="\/applications\/12"/);
  assert.doesNotMatch(letter, /\/applications\/from/);
  assert.match(letter, /cover-letter.docx/);
  assert.match(letter, /&lt;sample&gt;/);
  const comparison = packReview(output, {
    ...review,
    applications: [],
    section: 'source',
    source: '<script>test<\/script>',
  });
  assert.match(comparison, /\/applications\/from\/3/);
  assert.match(comparison, /<mark>&lt;script&gt;test&lt;\/script&gt;<\/mark>/);
  assert.equal(legacyRevisionRootId('legacy-45'), 45);
  assert.equal(legacyRevisionRootId('new-id'), -1);
});

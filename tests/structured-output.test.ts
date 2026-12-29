import assert from 'node:assert/strict';
import test from 'node:test';
import { extractCareerProfileWithOpenAi } from '../src/career';
import { discoverOpenAiModels } from '../src/openai';
import { ModelUnavailableError, testModelCompatibility } from '../src/structured-output';
import { createDraft } from '../src/tailor-draft';

/** Exercise discovery, the small compatibility check and both production schemas with one synthetic alias. */
test('a new alias works unchanged across the model check, career import and CV drafting', async () => {
  const alias = 'gpt-27.8-mini';
  const requests: string[] = [];
  const source = 'Synthetic Company, Sample Analyst';
  /** Inspect the exact requests and return the corresponding provider response without using the network. */
  const provider: typeof fetch = async (url, request) => {
    assert.equal(new Headers(request?.headers).get('Authorization'), 'Bearer synthetic-key');
    if (String(url) === 'https://api.openai.com/v1/models') return Response.json({ data: [{ id: alias }] });
    assert.equal(String(url), 'https://api.openai.com/v1/responses');
    assert.equal(request?.method, 'POST');
    assert.ok(request?.signal);
    const task = JSON.parse(String(request.body));
    assert.equal(task.model, alias);
    assert.equal(task.store, false);
    assert.equal(task.text.format.type, 'json_schema');
    assert.equal(task.text.format.strict, true);
    assert.equal(task.text.format.schema.additionalProperties, false);
    const name = task.text.format.name;
    requests.push(name);
    if (name === 'job_tune_model_check') {
      assert.equal(task.input, 'Set ok to true.');
      assert.equal(task.max_output_tokens, 256);
      assert.deepEqual(task.text.format.schema.required, ['ok']);
      assert.doesNotMatch(String(request.body), /synthetic/i);
      return Response.json({
        status: 'completed',
        output: [{ content: [{ type: 'output_text', text: '{"ok":true}' }] }],
      });
    }
    assert.equal(task.max_output_tokens, 12000);
    assert.ok(task.input.includes(source));
    const result =
      name === 'job_tune_career_evidence'
        ? {
            roles: [
              { employerName: 'Synthetic Company', jobTitle: 'Sample Analyst', roleEvidenceQuote: source },
            ],
          }
        : { tailoredText: source, changeSummary: 'Reordered', coverLetter: 'Dear team' };
    return Response.json({ output_text: JSON.stringify(result) });
  };
  const [{ id }] = await discoverOpenAiModels('synthetic-key', provider);
  await testModelCompatibility('synthetic-key', id, provider);
  const roles = await extractCareerProfileWithOpenAi('synthetic-key', id, source, provider);
  assert.equal(roles[0].jobTitle, 'Sample Analyst');
  const draft = await createDraft(
    source,
    { cvId: 8, career: false, title: 'Analyst', company: 'Example', description: 'Prepare reports.' },
    {
      ai: true,
      models: [id],
      model: id,
      framework: 'profile_led',
      link: false,
      controls: { focus: 'impact', tone: 'professional', notes: '' },
    },
    null,
    'synthetic-key',
    provider,
  );
  assert.equal(draft.model, alias);
  assert.equal(draft.tailoredText, source);
  assert.deepEqual(requests, [
    'job_tune_model_check',
    'job_tune_career_evidence',
    'job_tune_application_pack',
  ]);
});

/** Keep model availability distinct from account, quota, schema and service failures. */
test('only a specific model or structured output rejection marks a model unavailable', async () => {
  for (const [status, error, unavailable] of [
    [404, { code: 'model_not_found' }, true],
    [400, { code: 'unsupported_model' }, true],
    [400, { param: 'text.format', code: 'unsupported_parameter' }, true],
    [400, { param: 'text.format.type', message: 'json_schema is not supported with this model' }, true],
    [400, { message: 'This model does not support the Responses API.' }, true],
    [400, { code: 'invalid_json_schema', param: 'text.format' }, false],
    [400, { code: 'unsupported_value', param: 'input' }, false],
    [401, { code: 'invalid_api_key' }, false],
    [403, { code: 'permission_denied' }, false],
    [404, {}, false],
    [429, { code: 'rate_limit_exceeded' }, false],
    [500, { code: 'model_not_found' }, false],
  ] as const) {
    /** Add sensitive-looking text to ensure the application never repeats raw provider details. */
    const provider: typeof fetch = async () =>
      Response.json({ error: { message: 'Synthetic private detail', ...error } }, { status });
    /** Verify both the error category and its safe application-facing message. */
    function checkError(reason: Error): boolean {
      assert.equal(reason instanceof ModelUnavailableError, unavailable, JSON.stringify(error));
      assert.doesNotMatch(reason.message, /synthetic private detail/i);
      return true;
    }
    await assert.rejects(testModelCompatibility('key', 'gpt-test', provider), checkError);
  }
});

/** A successful HTTP status alone neither verifies a model nor proves it incompatible. */
test('inconclusive checks reject incomplete, malformed and unexpected replies safely', async () => {
  for (const payload of [
    { status: 'incomplete', output_text: '{"ok":true}' },
    { output_text: 'Private provider response' },
    { output_text: '{"ok":false}' },
    { output_text: '{"ok":"true"}' },
    { output_text: '{"ok":true,"extra":0}' },
    { output_text: '[]' },
    { output: [{ content: [{ type: 'refusal' }] }] },
  ]) {
    /** Simulate a nonconforming reply to the test prompt. */
    const provider: typeof fetch = async () => Response.json(payload);
    await assert.rejects(testModelCompatibility('key', 'gpt-test', provider), {
      name: 'Error',
      message: /^The AI provider /,
    });
  }
});

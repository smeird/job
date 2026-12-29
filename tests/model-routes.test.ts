import assert from 'node:assert/strict';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import express from 'express';
import { accountRoutes } from '../src/account-routes';
import { csrfMiddleware, requireUser } from '../src/auth';
import { availableModels, checkModel, refreshModelCatalogue } from '../src/models';
import { pool } from '../src/store';
import { tailorRoutes } from '../src/tailor-routes';

const refresh = '/settings/models/refresh';
const check = '/settings/models/test';
const fallback = 'gpt-5-mini';
const latest = 'gpt-9-mini';

/** Exercise the real authenticated routers on loopback with isolated storage and provider responses. */
async function workspace(t: TestContext) {
  const env = process.env;
  process.env = {
    ...env,
    OPENAI_API_KEY: 'synthetic-key',
    OPENAI_MODEL_DISCOVERY: 'true',
    OPENAI_MODEL_REFRESH_MINUTES: '5',
    OPENAI_MODEL: fallback,
    OPENAI_MODELS: fallback,
  };
  /** Restore the worker's settings even if a request assertion fails. */
  t.after(() => {
    process.env = env;
  });

  const db = { catalogue: '', preferences: new Map<number, string>() };
  /** Store only the shared catalogue and per-user defaults, with one synthetic CV for stale submissions. */
  t.mock.method(pool, 'query', async (sql: string, [key, value]: unknown[] = []) => {
    if (sql.includes('FROM sessions')) return [[{ id: Number(key), email: 'user@example.test' }]];
    if (sql.includes('FROM site_settings')) return [db.catalogue ? [{ setting_value: db.catalogue }] : []];
    if (sql.startsWith('INSERT INTO site_settings')) db.catalogue = String(value);
    else if (sql.startsWith('INSERT INTO user_preferences')) db.preferences.set(Number(key), String(value));
    else if (sql.includes('FROM user_preferences')) return [[{ ai_model: db.preferences.get(Number(key)) }]];
    else if (sql.includes('FROM cv_documents'))
      return [
        [
          {
            id: 1,
            version_number: 1,
            original_filename: 'Sample.docx',
            extracted_text: 'Synthetic CV',
          },
        ],
      ];
    else if (sql.includes('FROM career_facts')) return [[{ facts: 0, roles: 0 }]];
    else assert.fail('Unexpected query: ' + sql);
    return [{ affectedRows: 1 }];
  });

  const http = globalThis.fetch;
  const replies: Response[] = [];
  /** Prevent any external requests and consume one response per expected OpenAI call. */
  const provider = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.match(url, /^https:\/\/api\.openai\.com\/v1\/(models|responses)$/);
    const reply = replies.shift();
    assert.ok(reply, 'Unexpected provider request');
    return reply;
  });
  const app = express();
  app.use(express.json(), csrfMiddleware, requireUser, accountRoutes, tailorRoutes);
  const server = app.listen(0, '127.0.0.1');
  /** Close the test listener and any idle keep-alive connections. */
  t.after(() => {
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = `http://127.0.0.1:${address.port}`;
  const token = 'a'.repeat(64);
  /** Send a normal authenticated JSON request unless the test deliberately omits a credential. */
  function post(path: string, body = {}, session = '1', csrf = token) {
    return http(origin + path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        cookie: `job_tune_session=${session}; job_tune_csrf=${token}`,
        'x-csrf-token': csrf,
      },
      body: JSON.stringify(body),
    });
  }
  /** Render the real selector and its controls for this account. */
  async function settingsPage() {
    const response = await http(origin + '/settings', { headers: { cookie: 'job_tune_session=1' } });
    assert.equal(response.status, 200);
    return response.text();
  }
  return { post, db, replies, provider, settingsPage };
}

/** No discovery or billable checks should run without a session, CSRF token and enabled integration. */
test('refresh and model tests enforce authentication, CSRF and discovery settings', async (t) => {
  const { post, provider, settingsPage } = await workspace(t);
  for (const path of [refresh, check]) {
    assert.equal((await post(path, {}, '')).headers.get('location'), '/login');
    assert.equal((await post(path, {}, '1', '')).status, 403);
  }
  process.env.OPENAI_MODEL_DISCOVERY = 'false';
  assert.equal((await post(refresh)).status, 403);
  assert.equal((await post(check, { model: fallback })).status, 403);
  assert.doesNotMatch(await settingsPage(), /data-model-tools/);
  process.env.OPENAI_MODEL_DISCOVERY = 'true';
  delete process.env.OPENAI_API_KEY;
  assert.equal((await post(refresh)).status, 403);
  assert.equal((await post(check, { model: fallback })).status, 403);
  assert.match(await settingsPage(), /needs an OpenAI API key/);
  assert.equal(provider.mock.callCount(), 0);
});

/** Retired models cannot be resurrected by an old cache or a matching fallback ID. */
test('an expired last model allows immediate refresh and an explicitly rejected model stays hidden', async (t) => {
  const { post, db, replies, settingsPage } = await workspace(t);
  db.catalogue = JSON.stringify({
    checkedAt: new Date().toISOString(),
    models: [{ id: fallback, created: 1, shutdownDate: '2000-01-01' }],
  });
  assert.deepEqual(await availableModels(), []);
  replies.push(
    Response.json({ data: [{ id: 'gpt-9-lite' }] }),
    Response.json({ error: { code: 'model_not_found' } }, { status: 404 }),
  );
  const response = await post(refresh);
  assert.deepEqual((await response.json()).models, ['gpt-9-lite']);
  assert.match(await settingsPage(), /New · gpt-9-lite/);
  await post(check, { model: 'gpt-9-lite' });
  const empty = await settingsPage();
  assert.match(empty, /No models available/);
  assert.match(empty, /data-model-refresh/);
  assert.doesNotMatch(empty, /gpt-9-lite|gpt-5-mini/);
});

/** Simultaneous requests from different selectors must not incur duplicate provider work. */
test('concurrent refresh and compatibility requests share in-flight calls', async (t) => {
  const { replies, provider } = await workspace(t);
  const model = 'gpt-10-mini';
  replies.push(Response.json({ data: [{ id: model }] }), Response.json({ output_text: '{"ok":true}' }));
  const [first, second] = await Promise.all([refreshModelCatalogue(), refreshModelCatalogue()]);
  assert.deepEqual(first, second);
  assert.equal(first.recent, false);
  assert.deepEqual(await Promise.all([checkModel(model), checkModel(model)]), ['passed', 'passed']);
  assert.equal(provider.mock.callCount(), 2);
});

/** A refreshed list is shared, but saving it changes only one default and stale submissions cannot spend tokens. */
test('refresh replaces fallbacks for both users and rejects stale form choices', async (t) => {
  const { post, db, replies, provider } = await workspace(t);
  db.preferences.set(1, fallback);
  replies.push(Response.json({ data: [{ id: latest }, { id: 'gpt-4o-audio-preview' }] }));
  const response = await post(refresh);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.models, [latest]);
  assert.deepEqual(result.newModelIds, [latest]);
  assert.equal(result.recent, false);
  assert.doesNotMatch(JSON.stringify(result) + db.catalogue, /synthetic-key|user@example/);
  const recent = await (await post(refresh, {}, '2')).json();
  assert.equal(recent.recent, true);
  assert.deepEqual(recent.models, [latest]);
  assert.equal((await post('/settings/model', { model: latest }, '2')).status, 303);
  assert.equal((await post('/settings/model', { model: fallback })).status, 400);
  assert.deepEqual(
    [...db.preferences],
    [
      [1, fallback],
      [2, latest],
    ],
  );
  assert.equal((await post(check, { model: fallback })).status, 400);
  const draft = await post('/tailor', {
    cvId: 1,
    model: fallback,
    companyName: 'Example',
    jobTitle: 'Analyst',
    jobDescription: 'Analyse monthly sales and prepare weekly reports.',
  });
  assert.equal(draft.status, 400);
  const form = await draft.text();
  assert.match(form, /Analyse monthly sales/);
  assert.ok(form.includes(`value="${latest}" selected`));
  assert.equal(provider.mock.callCount(), 1);
});

/** Invalid or unsuccessful provider responses cannot erase a previously working catalogue. */
test('a failed refresh preserves the last usable list', async (t) => {
  const { post, db, replies } = await workspace(t);
  const saved = JSON.stringify({ checkedAt: '2020-01-01T00:00:00Z', models: [{ id: latest, created: 1 }] });
  db.catalogue = saved;
  replies.push(Response.json({ data: [] }), new Response(null, { status: 503 }));
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await post(refresh)).status, 502);
    assert.equal(db.catalogue, saved);
  }
  assert.equal((await post('/settings/model', { model: latest })).status, 303);
});

/** Share successful checks and suppress only models explicitly rejected by the Responses API. */
test('model tests distinguish unsupported models from temporary errors', async (t) => {
  const { post, replies, provider } = await workspace(t);
  replies.push(
    Response.json({ data: [{ id: 'gpt-8-mini' }, { id: 'gpt-8-nano' }, { id: 'gpt-8' }] }),
    Response.json({ output_text: '{"ok":true}' }),
    Response.json({ error: { code: 'model_not_found' } }, { status: 404 }),
    Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 }),
  );
  /** Compare the public status without relying on provider-specific error details. */
  async function result(model: string, session = '1') {
    const response = await post(check, { model }, session);
    assert.equal(response.status, 200);
    return (await response.json()).result;
  }
  assert.equal((await post(refresh)).status, 200);
  assert.equal(await result('gpt-8-mini'), 'passed');
  assert.equal(await result('gpt-8-mini', '2'), 'passed');
  assert.equal(await result('gpt-8-nano'), 'unavailable');
  assert.equal(await result('gpt-8'), 'inconclusive');
  assert.equal((await post('/settings/model', { model: 'gpt-8-nano' })).status, 400);
  assert.equal((await post('/settings/model', { model: 'gpt-8' })).status, 303);
  assert.equal(provider.mock.callCount(), 4);
});

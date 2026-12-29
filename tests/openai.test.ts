import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverOpenAiModels, modelSupportsJobTune, openAiResponseText } from '../src/openai';

/** Verifies that discovery keeps stable text aliases and rejects incompatible model types. */
test('model compatibility filtering', () => {
  assert.equal(modelSupportsJobTune('gpt-5.6-sol'), true);
  assert.equal(modelSupportsJobTune('gpt-5.5-pro'), true);
  assert.equal(modelSupportsJobTune('o3-mini'), true);
  assert.equal(modelSupportsJobTune('o8-mini'), true);
  for (const id of [
    'gpt-3.5-turbo',
    'gpt-4',
    'gpt-4-turbo',
    'gpt-4o-audio-preview',
    'gpt-5-chat-latest',
    'gpt-5.2-pro',
    'gpt-5.4-pro',
    'gpt-6.3-astra-healthcare',
    'gpt-6-image',
    'gpt-6.1-codex',
    'gpt-6.2-cyber',
    'o3-deep-research',
    'gpt-6-preview',
    'text-embedding-3-small',
    'gpt-5-2026-07-25',
    'gpt-6<script>',
    'gpt-6-' + 'a'.repeat(191),
  ])
    assert.equal(modelSupportsJobTune(id), false, id);
});

/** Verifies that the account catalogue is authenticated, filtered, deduplicated, and newest-first. */
test('OpenAI account model discovery', async () => {
  /** Return the older duplicate last so it cannot overwrite the newer timestamp. */
  const fakeFetch: typeof fetch = async (_url, options) => {
    assert.equal((options?.headers as Record<string, string>).Authorization, 'Bearer synthetic-key');
    return Response.json({
      data: [
        { id: 'gpt-5.6-sol', created: 30 },
        { id: 'gpt-4o-audio-preview', created: 40 },
        { id: 'o3-mini', created: 20 },
        { id: 'gpt-5.6-sol', created: 10 },
      ],
    });
  };
  const models = await discoverOpenAiModels('synthetic-key', fakeFetch);
  assert.deepEqual(models, [
    { id: 'gpt-5.6-sol', created: 30 },
    { id: 'o3-mini', created: 20 },
  ]);
});

/** Honour shutdown dates and continue past pages containing only unavailable models. */
test('discovery follows provider cursors and keeps only active project model metadata', async () => {
  const pages: string[] = [];
  /** Include untrusted or irrelevant provider fields to catch accidental persistence. */
  const fetchPage: typeof fetch = async (url) => {
    pages.push(String(url));
    if (pages.length === 1)
      return Response.json({
        has_more: true,
        last_id: 'ft:example',
        data: [{ id: 'gpt-5-mini', shutdown_date: '2000-01-01' }, { id: 'ft:example' }],
      });
    return Response.json({
      has_more: false,
      data: [
        null,
        { id: 1 },
        { id: 'gpt-6-luna', created: 5, shutdown_date: '2099-01-01', owned_by: 'private' },
      ],
    });
  };
  assert.deepEqual(await discoverOpenAiModels('test', fetchPage), [
    { id: 'gpt-6-luna', created: 5, shutdownDate: '2099-01-01' },
  ]);
  assert.deepEqual(pages, [
    'https://api.openai.com/v1/models',
    'https://api.openai.com/v1/models?after=ft%3Aexample',
  ]);
});

/** Never save the first page alone on a malformed or looping provider response. */
test('discovery rejects missing and repeated page cursors', async () => {
  for (const last_id of [null, 'gpt-6-luna']) {
    /** Emulate a page claiming more results without a usable next cursor. */
    const fetchPage: typeof fetch = async () =>
      Response.json({ data: [{ id: 'gpt-6-luna' }], has_more: true, last_id });
    await assert.rejects(discoverOpenAiModels('test', fetchPage), /Incomplete/);
  }
});

/** Verifies both supported Responses API text shapes and rejects incomplete output. */
test('Responses API text extraction', () => {
  assert.equal(openAiResponseText({ output_text: 'direct' }), 'direct');
  assert.equal(
    openAiResponseText({ output: [{ content: [{ type: 'output_text', text: 'nested' }] }] }),
    'nested',
  );
  assert.equal(openAiResponseText({ output: [{ content: [{ type: 'refusal', refusal: 'no' }] }] }), null);
});

import { openAiResponseText } from './openai';

/** Signals a model-specific rejection that can be acted on independently of a failed request. */
export class ModelUnavailableError extends Error {
  /** Keep provider messages and submitted content out of errors passed to the application. */
  constructor() {
    super('This model is unavailable or does not support structured output.');
    this.name = 'ModelUnavailableError';
  }
}

type StructuredTask = {
  name: string;
  schema: object;
  instructions: string;
  input: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
};

/** Only identify explicit model or format rejections, never quota, input or service errors. */
function modelRejected(status: number, payload: unknown): boolean {
  if (![400, 403, 404, 422].includes(status)) return false;
  const error = (payload as { error?: { code?: unknown; param?: unknown; message?: unknown } } | null)?.error;
  if (!error) return false;
  const code = typeof error.code === 'string' ? error.code : '';
  const param = typeof error.param === 'string' ? error.param : '';
  const message = typeof error.message === 'string' ? error.message : '';
  if (['model_not_found', 'model_not_supported', 'unsupported_model', 'model_access_denied'].includes(code))
    return true;
  const modelOrFormat = /^(model|text\.format(?:\.type)?|response_format)$/.test(param);
  if ((param && !modelOrFormat) || code === 'invalid_json_schema') return false;
  if (modelOrFormat && ['unsupported_parameter', 'unsupported_value'].includes(code)) return true;
  // Some Responses API rejections have no error code. Require an explicit incompatibility with the model.
  return (
    /\bmodel\b/i.test(message) &&
    /not supported|does not support|unsupported|does not exist/i.test(message) &&
    (modelOrFormat ||
      /responses api|v1\/responses|json_schema|text\.format|structured outputs?/i.test(message))
  );
}

/** Send a strict Responses API task and parse its JSON object for task-specific validation. */
export async function structuredOutput(
  apiKey: string,
  model: string,
  task: StructuredTask,
  fetcher: typeof fetch,
): Promise<Record<string, unknown>> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetcher('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(task.timeoutMs ?? 120000),
      body: JSON.stringify({
        model,
        store: false,
        instructions: task.instructions,
        input: task.input,
        text: { format: { type: 'json_schema', name: task.name, strict: true, schema: task.schema } },
        max_output_tokens: task.maxOutputTokens ?? 12000,
      }),
    });
    payload = await response.json();
  } catch {
    throw new Error('Could not read a response from the AI provider.');
  }
  if (!response.ok) {
    if (modelRejected(response.status, payload)) throw new ModelUnavailableError();
    throw new Error('The AI provider did not accept the request.');
  }
  const text = openAiResponseText(payload);
  if (!text) throw new Error('The AI provider returned no complete response.');
  try {
    const result = JSON.parse(text);
    if (result && typeof result === 'object' && !Array.isArray(result)) return result;
  } catch {
    // JSON parse errors can include excerpts of user content, so use the same safe message below.
  }
  throw new Error('The AI provider returned invalid structured output.');
}

/** Check one model with a short fixed prompt that contains no account or document data. */
export async function testModelCompatibility(
  apiKey: string,
  model: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const result = await structuredOutput(
    apiKey,
    model,
    {
      name: 'job_tune_model_check',
      instructions: 'Return a JSON object matching the supplied schema.',
      input: 'Set ok to true.',
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
        additionalProperties: false,
      },
      maxOutputTokens: 256,
      timeoutMs: 20000,
    },
    fetcher,
  );
  if (result.ok !== true || Object.keys(result).length !== 1)
    throw new Error('The AI provider did not return the expected test result.');
}

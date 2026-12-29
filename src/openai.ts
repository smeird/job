/** Minimal project model metadata kept in the shared catalogue. */
export type OpenAiModel = { id: string; created: number; shutdownDate?: string };

/** Screen stable text aliases for strict output without pinning selectors to today's model versions. */
export function modelSupportsJobTune(id: string): boolean {
  if (id.length > 191 || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(id)) return false;
  // These Pro releases lack structured outputs. Later Pro releases can support the required schema.
  if (id === 'gpt-5.2-pro' || id === 'gpt-5.4-pro') return false;
  // Strict structured outputs started with GPT-4o. Avoid legacy GPT-4, chat-only and specialised aliases.
  const textFamily = /^(?:gpt-(?:4o|4\.[1-9]\d*|[5-9]|[1-9]\d+)|o(?:[3-9]|[1-9]\d+))(?:[.-]|$)/;
  const specialised =
    /-(?:audio|realtime|transcribe|tts|speech|image|embedding|moderation|search|instruct|codex|deep-research|computer-use|chat|preview|cyber|healthcare)(?:-|$)/;
  return textFamily.test(id) && !specialised.test(id) && !/-\d{4}-\d{2}-\d{2}$/.test(id);
}

/** Apply announced shutdown dates on each read, including when OpenAI is temporarily unreachable. */
export function activeModel(model: OpenAiModel): boolean {
  return (
    modelSupportsJobTune(model.id) &&
    (!model.shutdownDate || model.shutdownDate > new Date().toISOString().slice(0, 10))
  );
}

/** Fetch every page under one deadline so an incomplete listing never replaces the last good one. */
export async function discoverOpenAiModels(
  apiKey: string,
  fetcher: typeof fetch = fetch,
): Promise<OpenAiModel[]> {
  const url = new URL('https://api.openai.com/v1/models');
  const signal = AbortSignal.timeout(15000);
  const models = new Map<string, OpenAiModel>();
  const cursors = new Set<string>();
  while (true) {
    const response = await fetcher(url.href, { headers: { Authorization: `Bearer ${apiKey}` }, signal });
    if (!response.ok) throw new Error('OpenAI did not accept the model catalogue request.');
    const page = await response.json();
    if (!Array.isArray(page?.data)) throw new Error('Invalid OpenAI model catalogue.');
    for (const item of page.data) {
      if (typeof item?.id !== 'string') continue;
      const model: OpenAiModel = { id: item.id, created: Number.isFinite(item.created) ? item.created : 0 };
      if (typeof item.shutdown_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.shutdown_date))
        model.shutdownDate = item.shutdown_date;
      const previous = models.get(model.id);
      if (activeModel(model) && (!previous || previous.created < model.created)) models.set(model.id, model);
    }
    if (!page.has_more) break;
    const cursor = page.last_id;
    if (typeof cursor !== 'string' || !cursor || cursors.has(cursor))
      throw new Error('Incomplete OpenAI model catalogue.');
    cursors.add(cursor);
    url.searchParams.set('after', cursor);
  }
  // Prefer recent releases and use the alias to resolve creation-time ties consistently.
  return [...models.values()].sort(
    (left, right) => right.created - left.created || left.id.localeCompare(right.id),
  );
}

/** Extract the assistant text only from a completed, non-refusal Responses API result. */
export function openAiResponseText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const response = payload as { status?: unknown; output_text?: unknown; output?: unknown };
  if (response.status !== undefined && response.status !== 'completed') return null;
  if (typeof response.output_text === 'string' && response.output_text.trim()) return response.output_text;
  if (!Array.isArray(response.output)) return null;
  for (const item of response.output) {
    if (!item || typeof item !== 'object' || !Array.isArray((item as { content?: unknown }).content))
      continue;
    for (const content of (item as { content: unknown[] }).content) {
      if (
        content &&
        typeof content === 'object' &&
        (content as { type?: unknown }).type === 'output_text' &&
        typeof (content as { text?: unknown }).text === 'string'
      )
        return (content as { text: string }).text;
    }
  }
  return null;
}

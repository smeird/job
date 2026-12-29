import { RowDataPacket } from './db';
import { activeModel, discoverOpenAiModels, type OpenAiModel } from './openai';
import { pool } from './store';
import { ModelUnavailableError, testModelCompatibility } from './structured-output';
import type { ModelCatalogue } from './types';

/** Returns the deployment's manual model fallbacks in operator-controlled display order. */
function configuredModels(): string[] {
  const defaults = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'];
  const configured = (process.env.OPENAI_MODELS || defaults.join(','))
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean);
  return configured.length ? [...new Set(configured)] : defaults;
}

/** Reads the last valid provider catalogue from the site-wide settings store. */
export async function cachedModelCatalogue(): Promise<ModelCatalogue | null> {
  if (!modelDiscoveryEnabled()) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT setting_value FROM site_settings WHERE setting_key=?',
    ['openai_model_catalogue'],
  );
  if (!rows.length) return null;
  try {
    const value = JSON.parse(String(rows[0].setting_value)) as Partial<ModelCatalogue>;
    if (
      !Array.isArray(value.models) ||
      typeof value.checkedAt !== 'string' ||
      !Number.isFinite(Date.parse(value.checkedAt))
    )
      return null;
    // A damaged cache can fall back to configuration. A valid but retired list must stay empty.
    const stored = value.models.filter(
      (model) =>
        model &&
        typeof model.id === 'string' &&
        Number.isFinite(model.created) &&
        (model.shutdownDate === undefined || typeof model.shutdownDate === 'string'),
    );
    if (!stored.length) return null;
    return {
      models: stored.filter(activeModel),
      checkedAt: value.checkedAt,
      newModelIds: Array.isArray(value.newModelIds)
        ? value.newModelIds.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return null;
  }
}

/** Use fallbacks only until discovery succeeds. Never re-add a missing model to a project list. */
export async function availableModels(catalogue?: ModelCatalogue | null): Promise<string[]> {
  const cached = catalogue === undefined ? await cachedModelCatalogue() : catalogue;
  // Use provider identifiers in release order when a valid catalogue exists.
  const ids = cached ? cached.models.map((model) => model.id) : configuredModels();
  // A definitive rejection takes precedence over listing metadata for the duration of the cooldown.
  return ids.filter((id) => recentCheck(id)?.result !== 'unavailable');
}

/** Returns whether signed-in users may ask the server to refresh the provider catalogue. */
export function modelDiscoveryEnabled(): boolean {
  const setting = String(process.env.OPENAI_MODEL_DISCOVERY || 'true').toLowerCase();
  return Boolean(process.env.OPENAI_API_KEY) && !['false', '0', 'off'].includes(setting);
}

/** Returns the minimum number of minutes between site-wide model catalogue refreshes. */
export function modelRefreshMinutes(): number {
  const configured = Number(process.env.OPENAI_MODEL_REFRESH_MINUTES || 5);
  return Number.isFinite(configured) ? Math.min(1440, Math.max(1, Math.floor(configured))) : 5;
}

/** Returns whether the cached catalogue is still inside the refresh cooldown. */
export function modelCatalogueIsRecent(catalogue: ModelCatalogue | null): boolean {
  if (!catalogue?.models.length) return false;
  const checkedAt = new Date(catalogue.checkedAt).getTime();
  const age = Date.now() - checkedAt;
  return age >= 0 && age < modelRefreshMinutes() * 60000;
}

type Refresh = { catalogue: ModelCatalogue; recent: boolean };
let refreshing: Promise<Refresh> | undefined;

/** Share the pending provider call between simultaneous clicks, including the initial cache read. */
export async function refreshModelCatalogue(): Promise<Refresh> {
  if (refreshing) return refreshing;
  try {
    refreshing = refreshFromProvider();
    return await refreshing;
  } finally {
    refreshing = undefined;
  }
}

/** Reuse the site-wide list during the cooldown and commit only a complete, usable response. */
async function refreshFromProvider(): Promise<Refresh> {
  const previous = await cachedModelCatalogue();
  if (previous && modelCatalogueIsRecent(previous)) return { catalogue: previous, recent: true };
  const models = await discoverOpenAiModels(process.env.OPENAI_API_KEY || '');
  // Avoid replacing a usable list with models that have all failed their checks.
  if (!models.some((model) => recentCheck(model.id)?.result !== 'unavailable'))
    throw new Error('OpenAI returned no compatible text models.');
  return { catalogue: await saveModelCatalogue(models, previous), recent: false };
}

/** Persists a validated account catalogue without storing API credentials or provider responses. */
export async function saveModelCatalogue(
  models: OpenAiModel[],
  previous: ModelCatalogue | null,
): Promise<ModelCatalogue> {
  const previousIds = new Set(previous?.models.map((model) => model.id) || configuredModels());
  const catalogue = {
    models,
    checkedAt: new Date().toISOString(),
    newModelIds: models.map((model) => model.id).filter((id) => !previousIds.has(id)),
  };
  await pool.query(
    'INSERT INTO site_settings (setting_key,setting_value) VALUES (?,?) ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value)',
    ['openai_model_catalogue', JSON.stringify(catalogue)],
  );
  return catalogue;
}

/** Returns the user's selected model or the deployment default when no preference exists. */
export async function preferredModel(userId: number, selectableModels?: string[]): Promise<string> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT ai_model FROM user_preferences WHERE user_id=?', [
    userId,
  ]);
  const models = selectableModels || (await availableModels());
  const selected = String(rows[0]?.ai_model || '');
  const configuredDefault = process.env.OPENAI_MODEL || '';
  if (models.includes(selected)) return selected;
  if (models.includes(configuredDefault)) return configuredDefault;
  // Prefer the operator's fallback order to silently defaulting to the newest release.
  return configuredModels().find((id) => models.includes(id)) || models[0] || '';
}

type CheckResult = 'passed' | 'unavailable' | 'inconclusive';
type Check = { result: CheckResult | Promise<CheckResult>; until: number };
const checks = new Map<string, Check>();

/** Only cache short-lived, project-level capability results, never inputs or provider errors. */
function recentCheck(model: string): Check | undefined {
  const check = checks.get(model);
  if (check && check.until > Date.now()) return check;
  checks.delete(model);
}

/** Suppress models explicitly rejected during testing, drafting or career extraction. */
export function markModelUnavailable(model: string): void {
  checks.set(model, { result: 'unavailable', until: Date.now() + modelRefreshMinutes() * 60000 });
}

/** Coalesce and rate-limit synthetic checks per allowed model in this application process. */
export async function checkModel(model: string): Promise<CheckResult> {
  const previous = recentCheck(model);
  if (previous) return previous.result;
  const pending = runCheck(model);
  checks.set(model, { result: pending, until: Date.now() + 30000 });
  const result = await pending;
  const lifetime = result === 'inconclusive' ? 30000 : modelRefreshMinutes() * 60000;
  if (checks.get(model)?.result === pending) checks.set(model, { result, until: Date.now() + lifetime });
  return result;
}

/** Keep ambiguous failures, such as a timeout or exhausted quota, from hiding working models. */
async function runCheck(model: string): Promise<CheckResult> {
  try {
    await testModelCompatibility(process.env.OPENAI_API_KEY || '', model);
    return 'passed';
  } catch (error) {
    return error instanceof ModelUnavailableError ? 'unavailable' : 'inconclusive';
  }
}

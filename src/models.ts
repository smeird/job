import { RowDataPacket } from 'mysql2/promise';
import { type OpenAiModel } from './openai';
import { pool } from './store';
import type { ModelCatalogue } from './types';

/** Returns the deployment's manual model fallbacks in operator-controlled display order. */
function configuredModels(): string[] {
  const defaults = ['gpt-5-mini', 'gpt-5-nano', 'gpt-4.1-mini'];
  const configured = (process.env.OPENAI_MODELS || defaults.join(','))
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean);
  return configured.length ? [...new Set(configured)] : defaults;
}

/** Reads the last valid provider catalogue from the site-wide settings store. */
export async function cachedModelCatalogue(): Promise<ModelCatalogue | null> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT setting_value FROM site_settings WHERE setting_key=?', [
    'openai_model_catalogue',
  ]);
  if (!rows.length) return null;
  try {
    const value = JSON.parse(String(rows[0].setting_value)) as Partial<ModelCatalogue>;
    if (!Array.isArray(value.models) || typeof value.checkedAt !== 'string') return null;
    const models = value.models.filter((model): model is OpenAiModel =>
      Boolean(model && typeof model.id === 'string' && typeof model.created === 'number'),
    );
    return {
      models,
      checkedAt: value.checkedAt,
      newModelIds: Array.isArray(value.newModelIds)
        ? value.newModelIds.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return null;
  }
}

/** Combines operator fallbacks with the most recently discovered account models. */
export async function availableModels(catalogue?: ModelCatalogue | null): Promise<string[]> {
  const cached = catalogue === undefined ? await cachedModelCatalogue() : catalogue;
  return [...new Set([...configuredModels(), ...(cached?.models.map((model) => model.id) || [])])];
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
  if (!catalogue) return false;
  const checkedAt = new Date(catalogue.checkedAt).getTime();
  return Number.isFinite(checkedAt) && Date.now() - checkedAt < modelRefreshMinutes() * 60000;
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
  return models.includes(configuredDefault) ? configuredDefault : models[0];
}

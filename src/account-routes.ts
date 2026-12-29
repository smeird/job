import { Router } from 'express';
import { contactValues, profileForm, settings } from './account';
import {
  cachedModelCatalogue,
  availableModels,
  checkModel,
  modelDiscoveryEnabled,
  modelRefreshMinutes,
  refreshModelCatalogue,
  preferredModel,
} from './models';
import { page, problem } from './shell';
import { pool, profileForUser, emailDeliveryConfigured } from './store';
import type { User } from './types';
import { countLabel, formatDateTime } from './view';

export const accountRoutes = Router();

/** Displays and edits the contact information used in generated cover letters. */
accountRoutes.get('/profile', async (request, response) => {
  const user = response.locals.user as User;
  const profile = await profileForUser(user.id);
  response.send(page('Contact details', profileForm(profile, user.email, request.query.saved === '1'), user));
});

/** Save only the fields declared by the contact form, scoped to the current account. */
accountRoutes.post('/profile', async (request, response) => {
  const user = response.locals.user as User;
  const { contact, error } = contactValues(request.body);
  if (error)
    return response
      .status(400)
      .send(page('Contact details', profileForm(contact, user.email, false, error), user));
  // contactValues builds the keys from the fixed field list, never from submitted property names.
  const columns = Object.keys(contact) as Array<keyof typeof contact>;
  const placeholders = columns.map(() => '?').join(',');
  const changes = columns.map((column) => `${column}=?`).join(',');
  const values = columns.map((column) => contact[column]);
  await pool.query(
    `INSERT INTO user_profiles (user_id,${columns.join(',')},updated_at) VALUES (?,${placeholders},NOW())
     ON DUPLICATE KEY UPDATE ${changes},updated_at=NOW()`,
    [user.id, ...values, ...values],
  );
  response.redirect(303, '/profile?saved=1');
});

/** Show services available on this installation without exposing credentials. */
accountRoutes.get('/settings', async (request, response) => {
  const user = response.locals.user as User;
  const catalogue = await cachedModelCatalogue();
  const models = await availableModels(catalogue);
  const model = await preferredModel(user.id, models);
  const prefs = {
    catalogue,
    models,
    model,
    email: user.email,
    ai: Boolean(process.env.OPENAI_API_KEY),
    discovery: modelDiscoveryEnabled(),
    minutes: modelRefreshMinutes(),
    delivery: emailDeliveryConfigured(),
  };
  response.send(page('Settings', settings(prefs, request.query), user));
});

/** Saves a model preference only when it belongs to the current safe catalogue. */
accountRoutes.post('/settings/model', async (request, response) => {
  const user = response.locals.user as User;
  const model = request.body?.model;
  const models = await availableModels();
  if (typeof model !== 'string' || !models.includes(model))
    return problem(response, 400, 'That model is no longer available. Choose another model in Settings.');
  await pool.query(
    'INSERT INTO user_preferences (user_id,ai_model,updated_at) VALUES (?,?,NOW()) ON DUPLICATE KEY UPDATE ai_model=VALUES(ai_model),updated_at=NOW()',
    [user.id, model],
  );
  response.redirect(303, '/settings?saved=model');
});

/** Update an open selector in place or redirect a regular Settings form back to its feedback. */
accountRoutes.post('/settings/models/refresh', async (request, response) => {
  const json = request.accepts(['html', 'json']) === 'json';
  if (!modelDiscoveryEnabled()) {
    if (json) return response.status(403).json({ message: 'Model discovery is disabled.' });
    return response.redirect(303, '/settings?modelCheck=unavailable');
  }
  try {
    const { catalogue, recent } = await refreshModelCatalogue();
    const models = await availableModels(catalogue);
    // Count only new models that remain selectable after compatibility checks.
    const newModelIds = catalogue.newModelIds.filter((id) => models.includes(id));
    if (!json)
      return response.redirect(
        303,
        recent ? '/settings?modelCheck=recent' : `/settings?modelCheck=updated&added=${newModelIds.length}`,
      );
    const next = Date.parse(catalogue.checkedAt) + modelRefreshMinutes() * 60000;
    const wait = Math.max(1, Math.ceil((next - Date.now()) / 60000));
    response.json({
      models,
      newModelIds,
      recent,
      checkedAt: formatDateTime(catalogue.checkedAt),
      message: recent
        ? `Using the shared list. You can refresh again in ${countLabel(wait, 'minute')}.`
        : `List refreshed. ${countLabel(models.length, 'model')} available, ${newModelIds.length} new.`,
    });
  } catch {
    if (json)
      return response
        .status(502)
        .json({ message: 'Couldn’t refresh models. Your list is unchanged. Try again later.' });
    response.redirect(303, '/settings?modelCheck=error');
  }
});

/** Test exactly one current project model with a fixed sample, without saving a user preference. */
accountRoutes.post('/settings/models/test', async (request, response) => {
  if (!modelDiscoveryEnabled()) return response.status(403).json({ message: 'Model testing is disabled.' });
  const model = request.body?.model;
  const models = await availableModels();
  if (typeof model !== 'string' || !models.includes(model))
    return response
      .status(400)
      .json({ message: 'That model is unavailable. Refresh the list and choose another.' });
  const result = await checkModel(model);
  const message = {
    passed: `${model} passed the structured output test.`,
    unavailable: `OpenAI rejected ${model} for this task. Choose another model.`,
    inconclusive: `Couldn’t confirm whether ${model} works. Try again later.`,
  }[result];
  response.json({ result, message });
});

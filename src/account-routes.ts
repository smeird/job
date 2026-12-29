import { Router } from 'express';
import { contactValues, profileForm, settings } from './account';
import {
  cachedModelCatalogue,
  availableModels,
  modelDiscoveryEnabled,
  modelRefreshMinutes,
  modelCatalogueIsRecent,
  saveModelCatalogue,
  preferredModel,
} from './models';
import { discoverOpenAiModels } from './openai';
import { page, problem } from './shell';
import { pool, profileForUser, emailDeliveryConfigured } from './store';
import type { User } from './types';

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
  const model = String(request.body.model || '');
  const models = await availableModels();
  if (!models.includes(model)) return problem(response, 400, 'Choose an available model.');
  await pool.query(
    'INSERT INTO user_preferences (user_id,ai_model,updated_at) VALUES (?,?,NOW()) ON DUPLICATE KEY UPDATE ai_model=VALUES(ai_model),updated_at=NOW()',
    [user.id, model],
  );
  response.redirect(303, '/settings?saved=model');
});

/** Refreshes the shared model catalogue while retaining the previous list on provider failure. */
accountRoutes.post('/settings/models/refresh', async (_request, response) => {
  if (!modelDiscoveryEnabled()) {
    response.redirect('/settings?modelCheck=unavailable');
    return;
  }
  const previous = await cachedModelCatalogue();
  if (modelCatalogueIsRecent(previous)) {
    response.redirect('/settings?modelCheck=recent');
    return;
  }
  try {
    const models = await discoverOpenAiModels(process.env.OPENAI_API_KEY || '');
    if (!models.length) throw new Error('OpenAI returned no compatible text models.');
    const catalogue = await saveModelCatalogue(models, previous);
    response.redirect(`/settings?modelCheck=updated&added=${catalogue.newModelIds.length}`);
  } catch (error) {
    console.error(`OpenAI model catalogue refresh failed: ${(error as Error).message}`);
    response.redirect('/settings?modelCheck=error');
  }
});

import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import { accountRoutes } from './account-routes';
import { requireUser, csrfMiddleware, webAuthnConfig, authRoutes } from './auth';
import { careerRoutes } from './career-routes';
import { homeForUser } from './dashboard';
import { libraryRoutes } from './library-routes';
import { page, problem } from './shell';
import { pool, profileForUser } from './store';
import { tailorRoutes } from './tailor-routes';
import { trackerRoutes } from './tracker-routes';
import type { User } from './types';

const app = express();
app.set('trust proxy', 'loopback');
app.use(express.urlencoded({ extended: false, limit: '512kb' }));
app.use(express.json());

/** Serve local, version-pinned passkey support and public assets without blocking on file reads. */
app.get('/assets/simplewebauthn.js', (_request, response) => {
  response.sendFile(
    path.resolve(
      __dirname,
      '..',
      'node_modules',
      '@simplewebauthn',
      'browser',
      'dist',
      'bundle',
      'index.umd.min.js',
    ),
  );
});
const assets = path.resolve(__dirname, '..', 'public');
app.use(
  '/assets',
  express.static(path.join(assets, 'assets'), {
    dotfiles: 'deny',
    index: false,
    maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
  }),
);
/** Allow only the browser entry points at the top level of public. */
app.get(
  ['/assets/app.css', '/assets/theme.js', '/assets/security.js', '/assets/progress.js', '/assets/passkeys.js'],
  (request, response) => {
    response.sendFile(path.basename(request.path), { root: assets });
  },
);
/** Prevent missing assets from redirecting to an HTML login page. */
app.use('/assets', (_request, response) => response.sendStatus(404));

// Authentication forms have their own WebAuthn ceremonies. Every workspace route below requires a session.
app.use(csrfMiddleware);
app.use(authRoutes);
app.use(requireUser);

/** Continue a saved role, review due follow-ups or start with a first CV. */
app.get('/', async (_request, response) => {
  const user = response.locals.user as User;
  const profile = await profileForUser(user.id);
  const home = await homeForUser(pool, user.id, profile?.full_name);
  response.send(page('Home', home, user));
});

/** Treat malformed record links as unavailable before querying the database. */
function validateRecordId(_request: Request, response: Response, next: NextFunction, value: string) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    return problem(response, 404);
  }
  next();
}

for (const router of [libraryRoutes, careerRoutes, trackerRoutes, tailorRoutes]) {
  for (const name of ['id', 'factId', 'questionId', 'otherId', 'tailoredId']) {
    router.param(name, validateRecordId);
  }
}
app.use(accountRoutes, libraryRoutes, careerRoutes, trackerRoutes, tailorRoutes);

/** Give expired links the same recovery path as unavailable records. */
app.use((_request, response) => problem(response, 404));

/** Keep operational details and personal inputs out of browser errors and logs. */
app.use((error: Error & { status?: number }, request: Request, response: Response, next: NextFunction) => {
  if (response.headersSent) return next(error);
  if (request.path.startsWith('/auth/')) {
    return response.status(400).json({ error: 'Could not complete the passkey request. Please try again.' });
  }
  if (error instanceof multer.MulterError) {
    return problem(
      response,
      400,
      error.code === 'LIMIT_FILE_SIZE' ? 'Choose a Word CV smaller than 8 MB.' : 'Choose a single Word CV.',
    );
  }
  if (error.status === 413)
    return problem(response, 413, 'This entry is too long. Shorten the text and try again.');
  if (error.status === 400)
    return problem(response, 400, 'The submitted details could not be read. Check them and try again.');
  console.error('Request failed', error.name);
  return problem(response, 500, 'Something went wrong while processing your request. Please try again later.');
});

/** Validate passkey configuration before opening the HTTP listener. */
function start(): void {
  webAuthnConfig();
  const port = Number(process.env.PORT || 3000);
  app.listen({ port, host: process.env.LISTEN_HOST || process.env.HOST || '127.0.0.1' }, () =>
    console.log(`Job Tune listening on port ${port}`),
  );
}
start();

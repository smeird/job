import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { Router, NextFunction, Request, Response } from 'express';
import { ResultSetHeader, RowDataPacket } from './db';
import crypto from 'node:crypto';
import { passkeys } from './account';
import { page, signInPage, problem } from './shell';
import { pool } from './store';
import type { User, WebAuthnChallenge, PasskeyCredential } from './types';

export const authRoutes = Router();

/** Reads a named cookie without bringing a client-session dependency into the application. */
function cookie(request: Request, name: string): string | undefined {
  return request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/** Compares two CSRF values without leaking useful timing information. */
function csrfTokensMatch(first: string, second: string): boolean {
  const left = Buffer.from(first);
  const right = Buffer.from(second);
  return left.length === right.length && left.length >= 32 && crypto.timingSafeEqual(left, right);
}

/** Enforces a double-submit CSRF token for authenticated state-changing forms. */
export function requireCsrf(request: Request, response: Response, next: NextFunction): void {
  const expected = cookie(request, 'job_tune_csrf') || '';
  const supplied = String(request.body?.csrfToken || request.headers['x-csrf-token'] || '');
  if (!csrfTokensMatch(expected, supplied)) {
    problem(response, 403, 'This form expired. Refresh the page and try again.');
    return;
  }
  next();
}

/** Issues CSRF cookies for active sessions and protects regular form posts. */
export function csrfMiddleware(request: Request, response: Response, next: NextFunction): void {
  const sessionId = cookie(request, 'job_tune_session');
  if (sessionId && !cookie(request, 'job_tune_csrf'))
    response.cookie('job_tune_csrf', crypto.randomBytes(32).toString('hex'), {
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 14 * 86400 * 1000,
    });
  // Multer exposes form fields after this middleware, so /cvs checks the token after parsing.
  const uploadPost = request.path === '/cvs' && request.is('multipart/form-data');
  if (sessionId && request.method === 'POST' && !uploadPost && !request.path.startsWith('/auth/')) {
    requireCsrf(request, response, next);
    return;
  }
  next();
}

/** Returns the server-only secret used to hash opaque WebAuthn ceremony tokens. */
function authSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.SESSION_SECRET || '';
  if (process.env.NODE_ENV === 'production' && secret.length < 32)
    throw new Error('AUTH_SECRET must contain at least 32 characters in production.');
  return secret || 'development-only-job-tune-auth-secret';
}

/** Produces a one-way HMAC so client ceremony tokens are never stored in plaintext. */
function authenticationHash(purpose: string, value: string): string {
  return crypto.createHmac('sha256', authSecret()).update(`${purpose}:${value}`).digest('hex');
}

/** Returns and validates the WebAuthn relying-party settings for this deployment. */
export function webAuthnConfig(): { rpID: string; origin: string; rpName: string } {
  const rpID = process.env.WEBAUTHN_RP_ID || 'localhost';
  const origin = process.env.WEBAUTHN_ORIGIN || `http://${rpID}:${process.env.PORT || 3000}`;
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.WEBAUTHN_RP_ID || !process.env.WEBAUTHN_ORIGIN || !origin.startsWith('https://'))
  )
    throw new Error('Production passkeys require WEBAUTHN_RP_ID and an HTTPS WEBAUTHN_ORIGIN.');
  return { rpID, origin: origin.replace(/\/$/, ''), rpName: process.env.WEBAUTHN_RP_NAME || 'Job Tune' };
}

/** Creates an opaque, single-use database record for a WebAuthn ceremony. */
async function storeWebAuthnChallenge(
  ceremony: 'registration' | 'authentication',
  challenge: string,
  details: { email?: string; userId?: number; userHandle?: Buffer; requestIpHash: string },
): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query('DELETE FROM webauthn_challenges WHERE expires_at < DATE_SUB(NOW(), INTERVAL 1 DAY)');
  await pool.query(
    'INSERT INTO webauthn_challenges (token_hash,ceremony,challenge,email,user_id,user_handle,request_ip_hash,expires_at,created_at) VALUES (?,?,?,?,?,?,?,DATE_ADD(NOW(), INTERVAL 5 MINUTE),NOW())',
    [
      authenticationHash('webauthn-token', token),
      ceremony,
      challenge,
      details.email || null,
      details.userId || null,
      details.userHandle || null,
      details.requestIpHash,
    ],
  );
  return token;
}

/** Applies a coarse IP throttle to anonymous challenge creation without storing raw addresses. */
async function passkeyRequestIsRateLimited(request: Request): Promise<boolean> {
  const requestIpHash = authenticationHash('webauthn-ip', request.ip || 'unknown');
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS requests FROM webauthn_challenges WHERE request_ip_hash=? AND created_at>DATE_SUB(NOW(), INTERVAL 15 MINUTE)',
    [requestIpHash],
  );
  return Number(rows[0].requests) >= 30;
}

/** Safely decodes the optional JSON list of transports stored with a credential. */
function credentialTransports(value: string | null): AuthenticatorTransportFuture[] | undefined {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as AuthenticatorTransportFuture[];
  } catch {
    return undefined;
  }
}

/** Looks up the authenticated user from the server-side session. */
async function currentUser(request: Request): Promise<User | null> {
  const sessionId = cookie(request, 'job_tune_session');
  if (!sessionId) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT u.id, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at > NOW()',
    [sessionId],
  );
  return rows.length ? (rows[0] as User) : null;
}

/** Redirects anonymous visitors to login while retaining a small, explicit request boundary. */
export async function requireUser(request: Request, response: Response, next: NextFunction): Promise<void> {
  const user = await currentUser(request);
  if (!user) {
    response.redirect('/login');
    return;
  }
  response.locals.user = { ...user, path: request.path };
  response.set('Cache-Control', 'private, no-store');
  next();
}

/** Creates a durable, HTTP-only session token whose authority remains in the database. */
async function startSession(response: Response, userId: number): Promise<void> {
  const id = crypto.randomBytes(32).toString('hex');
  await pool.query(
    'INSERT INTO sessions (id,user_id,expires_at,created_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 14 DAY),NOW())',
    [id, userId],
  );
  response.cookie('job_tune_session', id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 14 * 86400 * 1000,
  });
  response.cookie('job_tune_csrf', crypto.randomBytes(32).toString('hex'), {
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 14 * 86400 * 1000,
  });
}

/** Keep registration and sign-in separate while reusing the same passkey ceremonies. */
authRoutes.get(['/login', '/register'], async (request, response) => {
  if (await currentUser(request)) return response.redirect('/');
  response.send(signInPage(request.path === '/register'));
});

/** Displays a signed-in page for adding another passkey without risking account takeover. */
authRoutes.get('/passkeys', requireUser, async (_request, response) => {
  const user = response.locals.user as User;
  const [keys] = await pool.query<(RowDataPacket & { created_at: Date; last_used_at: Date | null })[]>(
    'SELECT created_at,last_used_at FROM webauthn_credentials WHERE user_id=? ORDER BY (created_at IS NULL),created_at DESC',
    [user.id],
  );
  response.send(page('Passkeys', passkeys(keys), user));
});

/** Generates registration options for a new user or the currently authenticated user. */
authRoutes.post('/auth/passkeys/register/options', async (request, response) => {
  if (await passkeyRequestIsRateLimited(request)) {
    response.status(429).json({ error: 'Too many passkey requests. Wait 15 minutes and try again.' });
    return;
  }
  const signedInUser = await currentUser(request);
  let email =
    signedInUser?.email ||
    String(request.body?.email || '')
      .trim()
      .toLowerCase();
  let userId = signedInUser?.id;
  let userHandle: Buffer;
  let excludeCredentials: Array<{ id: string; transports?: AuthenticatorTransportFuture[] }> = [];
  if (!signedInUser && (email.length > 255 || !/^\S+@\S+\.\S+$/.test(email))) {
    response.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  if (signedInUser) {
    const [users] = await pool.query<RowDataPacket[]>('SELECT webauthn_user_id FROM users WHERE id=?', [userId]);
    userHandle = users[0].webauthn_user_id ? Buffer.from(users[0].webauthn_user_id) : crypto.randomBytes(32);
    if (!users[0].webauthn_user_id) {
      await pool.query('UPDATE users SET webauthn_user_id=? WHERE id=? AND webauthn_user_id IS NULL', [
        userHandle,
        userId,
      ]);
      const [updatedUsers] = await pool.query<RowDataPacket[]>('SELECT webauthn_user_id FROM users WHERE id=?', [
        userId,
      ]);
      userHandle = Buffer.from(updatedUsers[0].webauthn_user_id);
    }
    const [credentials] = await pool.query<PasskeyCredential[]>(
      'SELECT credential_id,transports FROM webauthn_credentials WHERE user_id=?',
      [userId],
    );
    excludeCredentials = credentials.map((credential) => ({
      id: credential.credential_id,
      transports: credentialTransports(credential.transports),
    }));
  } else {
    const [existing] = await pool.query<RowDataPacket[]>('SELECT id FROM users WHERE LOWER(email)=?', [email]);
    if (existing.length) {
      response.status(409).json({ error: 'This account already exists. Sign in with its passkey.' });
      return;
    }
    userHandle = crypto.randomBytes(32);
  }
  const config = webAuthnConfig();
  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpID,
    userName: email,
    userDisplayName: email,
    userID: new Uint8Array(userHandle),
    attestationType: 'none',
    excludeCredentials,
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    supportedAlgorithmIDs: [-7, -257],
  });
  const token = await storeWebAuthnChallenge('registration', options.challenge, {
    email,
    userId,
    userHandle,
    requestIpHash: authenticationHash('webauthn-ip', request.ip || 'unknown'),
  });
  response.json({ token, options });
});

/** Verifies a registration ceremony and stores only the public credential material. */
authRoutes.post('/auth/passkeys/register/verify', async (request, response) => {
  const token = String(request.body.token || '');
  if (!/^[a-f0-9]{64}$/.test(token) || !request.body.credential) {
    response.status(400).json({ error: 'Invalid registration response.' });
    return;
  }
  const tokenHash = authenticationHash('webauthn-token', token);
  const [challenges] = await pool.query<WebAuthnChallenge[]>(
    'SELECT * FROM webauthn_challenges WHERE token_hash=? AND ceremony=? AND consumed_at IS NULL AND expires_at>NOW()',
    [tokenHash, 'registration'],
  );
  const challenge = challenges[0];
  if (!challenge || !challenge.email || !challenge.user_handle) {
    response.status(401).json({ error: 'Registration expired. Start again.' });
    return;
  }
  const config = webAuthnConfig();
  const verification = await verifyRegistrationResponse({
    response: request.body.credential as RegistrationResponseJSON,
    expectedChallenge: challenge.challenge,
    expectedOrigin: config.origin,
    expectedRPID: config.rpID,
    requireUserVerification: true,
  });
  if (!verification.verified || !verification.registrationInfo) {
    response.status(401).json({ error: 'Passkey registration could not be verified.' });
    return;
  }
  const signedInUser = await currentUser(request);
  if (challenge.user_id && signedInUser?.id !== challenge.user_id) {
    response.status(403).json({ error: 'Sign in again before adding a passkey.' });
    return;
  }
  const connection = await pool.getConnection();
  let userId = challenge.user_id;
  try {
    await connection.beginTransaction();
    const [consumed] = await connection.query<ResultSetHeader>(
      'UPDATE webauthn_challenges SET consumed_at=NOW() WHERE id=? AND consumed_at IS NULL',
      [challenge.id],
    );
    if (consumed.affectedRows !== 1) throw new Error('Registration challenge was already used.');
    if (!userId) {
      const [created] = await connection.query<ResultSetHeader>(
        'INSERT INTO users (email,password_hash,webauthn_user_id,created_at,updated_at) VALUES (?,NULL,?,NOW(),NOW())',
        [challenge.email, challenge.user_handle],
      );
      userId = created.insertId;
    }
    const credential = verification.registrationInfo.credential;
    await connection.query(
      'INSERT INTO webauthn_credentials (credential_id,user_id,credential_public_key,signature_counter,transports,device_type,backed_up,created_at) VALUES (?,?,?,?,?,?,?,NOW())',
      [
        credential.id,
        userId,
        Buffer.from(credential.publicKey),
        credential.counter,
        credential.transports ? JSON.stringify(credential.transports) : null,
        verification.registrationInfo.credentialDeviceType,
        verification.registrationInfo.credentialBackedUp ? 1 : 0,
      ],
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    // Simultaneous registrations can pass the availability check before either one commits.
    const code = (error as { code?: string }).code;
    if (code === 'ER_DUP_ENTRY' || code === '23505') {
      response.status(409).json({ error: 'This email or passkey is already registered. Try signing in.' });
      return;
    }
    throw error;
  } finally {
    connection.release();
  }
  await startSession(response, Number(userId));
  response.json({ verified: true });
});

/** Generates username-free authentication options for discoverable passkeys. */
authRoutes.post('/auth/passkeys/authenticate/options', async (request, response) => {
  if (await passkeyRequestIsRateLimited(request)) {
    response.status(429).json({ error: 'Too many passkey requests. Wait 15 minutes and try again.' });
    return;
  }
  const config = webAuthnConfig();
  const options = await generateAuthenticationOptions({ rpID: config.rpID, userVerification: 'required' });
  const token = await storeWebAuthnChallenge('authentication', options.challenge, {
    requestIpHash: authenticationHash('webauthn-ip', request.ip || 'unknown'),
  });
  response.json({ token, options });
});

/** Verifies a passkey signature, advances its replay counter, and starts a session. */
authRoutes.post('/auth/passkeys/authenticate/verify', async (request, response) => {
  const token = String(request.body.token || '');
  const credentialResponse = request.body.credential as AuthenticationResponseJSON | undefined;
  if (!/^[a-f0-9]{64}$/.test(token) || !credentialResponse?.id) {
    response.status(400).json({ error: 'Invalid authentication response.' });
    return;
  }
  const tokenHash = authenticationHash('webauthn-token', token);
  const [challenges] = await pool.query<WebAuthnChallenge[]>(
    'SELECT * FROM webauthn_challenges WHERE token_hash=? AND ceremony=? AND consumed_at IS NULL AND expires_at>NOW()',
    [tokenHash, 'authentication'],
  );
  const [credentials] = await pool.query<PasskeyCredential[]>(
    'SELECT credential_id,user_id,credential_public_key,signature_counter AS counter,transports FROM webauthn_credentials WHERE credential_id=?',
    [credentialResponse.id],
  );
  const challenge = challenges[0];
  const credential = credentials[0];
  if (!challenge || !credential || credential.counter == null) {
    response.status(401).json({ error: 'Passkey authentication failed.' });
    return;
  }
  const config = webAuthnConfig();
  const verification = await verifyAuthenticationResponse({
    response: credentialResponse,
    expectedChallenge: challenge.challenge,
    expectedOrigin: config.origin,
    expectedRPID: config.rpID,
    credential: {
      id: credential.credential_id,
      publicKey: new Uint8Array(credential.credential_public_key),
      counter: Number(credential.counter),
      transports: credentialTransports(credential.transports),
    },
    requireUserVerification: true,
  });
  if (!verification.verified) {
    response.status(401).json({ error: 'Passkey authentication failed.' });
    return;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [consumed] = await connection.query<ResultSetHeader>(
      'UPDATE webauthn_challenges SET consumed_at=NOW() WHERE id=? AND consumed_at IS NULL',
      [challenge.id],
    );
    if (consumed.affectedRows !== 1) throw new Error('Authentication challenge was already used.');
    const [updated] = await connection.query<ResultSetHeader>(
      'UPDATE webauthn_credentials SET signature_counter=?,last_used_at=NOW() WHERE credential_id=? AND signature_counter=?',
      [verification.authenticationInfo.newCounter, credential.credential_id, credential.counter],
    );
    if (updated.affectedRows !== 1) throw new Error('Credential counter changed during authentication.');
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await startSession(response, credential.user_id);
  response.json({ verified: true });
});

/** Redirects obsolete password and passcode forms to the passkey page. */
authRoutes.post(['/login', '/register', '/auth/passcode/request', '/auth/passcode/verify'], (_request, response) =>
  response.redirect(303, '/login'),
);

/** Deletes the active server-side session after a CSRF-protected form submission. */
authRoutes.post('/logout', async (request, response) => {
  const id = cookie(request, 'job_tune_session');
  if (id) await pool.query('DELETE FROM sessions WHERE id=?', [id]);
  response.clearCookie('job_tune_session');
  response.clearCookie('job_tune_csrf');
  response.redirect('/login');
});

/** Keeps old logout bookmarks harmless by redirecting without changing session state. */
authRoutes.get('/logout', (_request, response) => response.redirect('/'));

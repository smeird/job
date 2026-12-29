import { publicSiteOrigin, SITE_DESCRIPTION, SITE_SHARE_TITLE } from './branding';
import { icon, type IconName } from './icons';
import type { User } from './types';
import { escapeHtml } from './view';

const brand =
  '<a class="brand" href="/"><img width="40" height="40" src="/assets/job-tune-mark.svg" alt="">Job Tune</a>';
const theme = `<button id="theme-toggle" class="icon-button" type="button" aria-label="Switch to dark mode" aria-pressed="false">${icon('moon')}${icon('sun')}</button>`;
const logout = `<form method="post" action="/logout"><button class="nav-link">${icon('logout')}Log out</button></form>`;
const links: [string, string, IconName, string][] = [
  ['/', 'Home', 'dashboard', 'Home'],
  ['/tailor', 'Tailor CV', 'tailor', 'Tailor'],
  ['/applications', 'Applications', 'applications', 'Jobs'],
  ['/documents', 'Documents', 'documents', 'Docs'],
  ['/career', 'Career', 'career', 'Career'],
];

/** Locates the parent section using the route, independent of headings or submitted job titles. */
export function currentSection(path: string): string {
  const section = path.split('/')[1];
  if (section === 'cvs' || section === 'tailored') return '/documents';
  if (section === 'passkeys') return '/settings';
  return '/' + section;
}

/** Renders navigation landmarks, account links and the compact mobile toolbar. */
function workspace(body: string, user: User): string {
  const current = currentSection(user.path || '/');
  /** Marks exactly the selected section as current within each navigation landmark. */
  function link(path: string, label: string, symbol: IconName): string {
    return `<a class="nav-link" href="${path}"${path === current ? ' aria-current="page"' : ''}>${icon(symbol)}<span>${label}</span></a>`;
  }
  const initials = escapeHtml(Array.from(user.email)[0]?.toLocaleUpperCase() || '');
  return `<a class="skip-link" href="#main">Skip to content</a>
    <header class="rail">
      <div class="rail-brand">${brand}${theme}</div>
      <nav aria-label="Workspace">${links.map(([url, label, symbol]) => link(url, label, symbol)).join('')}</nav>
      <div class="rail-account">
        ${link('/profile', 'Contact details', 'profile')}
        ${link('/settings', 'Settings', 'settings')}
        ${logout}
      </div>
      <a class="account-link" href="/settings" title="Account settings">
        <span class="avatar" aria-hidden="true">${initials}</span>
        <span class="sr-only">Account settings</span>
        <span class="truncate">${escapeHtml(user.email)}</span>${icon('chevron-right')}
      </a>
    </header>
    <main class="site-main" id="main">${body}</main>
    <nav class="mobile-nav" aria-label="Mobile workspace">${links.map(([url, , symbol, short]) => link(url, short, symbol)).join('')}</nav>`;
}

/** Gives each visitor a single passkey action and preserves deep links to account creation. */
export function signInPage(register: boolean): string {
  const form = register
    ? `
    <form id="new-account" method="post" action="/register">
      <label>Email address<input id="passkey-email" class="field mt-2" type="email" name="email"
        maxlength="255" autocomplete="email" required placeholder="you@example.com"></label>
      <button class="button-primary" id="passkey-register">${icon('key')}Create passkey</button>
    </form>`
    : `
    <button id="passkey-sign-in" class="button-primary">${icon('key')}Sign in with a passkey</button>`;
  return page(
    register ? 'Create account' : 'Sign in',
    `
    <main class="welcome">
      <section class="poster" aria-label="About Job Tune">
        ${brand}
        <div class="poster-copy">
          <p>Your job search,<br><em>in tune.</em></p>
          <div>Tailor your CV, write cover letters and track every application in one place.</div>
        </div>
      </section>
      <div class="access">
        <header>${brand}${theme}</header>
        <div class="auth-panel">
          <h1>${register ? 'Create your account' : 'Welcome back'}</h1>
          <p>${register ? 'Enter your email, then save a passkey on your device to sign in next time.' : 'Sign in to your Job Tune workspace using your fingerprint, face, device PIN or security key.'}</p>
          ${form}
          <p id="passkey-status" role="status" aria-live="polite"></p>
          <div class="or"><span>or</span></div>
          <a class="button-secondary" href="${register ? '/login' : '/register'}">${register ? 'Sign in to an existing account' : 'Create an account'}${icon('arrow-right')}</a>
          <details class="passkey-info"><summary>${icon('help')}What’s a passkey?${icon('chevron-down')}</summary>
            <p>A passkey replaces a password. Your device checks it’s you before signing you in. Your fingerprint, face scan or PIN stays on your device.</p>
            <p>Already registered? Use the device or password manager where you saved your passkey. You can add a backup from Settings once signed in.</p>
          </details>
          <noscript>Enable JavaScript to use passkeys.</noscript>
        </div>
      </div>
    </main>
    ${passkeyBrowserScript()}`,
  );
}

/** Loads the local passkey client only where a ceremony can be started. */
export function passkeyBrowserScript(): string {
  return '<script src="/assets/simplewebauthn.js"></script><script src="/assets/passkeys.js"></script>';
}

/** Shares local assets, previews, theme preference, and progress feedback across all routes. */
export function page(title: string, body: string, user?: User): string {
  const origin = escapeHtml(publicSiteOrigin());
  const shareImageUrl = `${origin}/assets/job-tune-share.png`;
  return `<!doctype html>
    <html lang="en-GB">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
      <title>${escapeHtml(title)} · Job Tune</title>
      <meta name="theme-color" content="#f8f9f6">
      <meta name="description" content="${escapeHtml(SITE_DESCRIPTION)}">
      <meta property="og:type" content="website">
      <meta property="og:locale" content="en_GB">
      <meta property="og:site_name" content="Job Tune">
      <meta property="og:title" content="${escapeHtml(SITE_SHARE_TITLE)}">
      <meta property="og:description" content="${escapeHtml(SITE_DESCRIPTION)}">
      <meta property="og:url" content="${origin}/">
      <meta property="og:image" content="${shareImageUrl}">
      <meta property="og:image:type" content="image/png">
      <meta property="og:image:width" content="1200">
      <meta property="og:image:height" content="630">
      <meta property="og:image:alt" content="Job Tune — CV tailoring and job application tracking">
      <meta name="twitter:card" content="summary_large_image">
      <meta name="twitter:title" content="${escapeHtml(SITE_SHARE_TITLE)}">
      <meta name="twitter:description" content="${escapeHtml(SITE_DESCRIPTION)}">
      <meta name="twitter:image" content="${shareImageUrl}">
      <link rel="canonical" href="${origin}/">
      <link rel="icon" href="/assets/job-tune-mark.svg" type="image/svg+xml">
      <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png" sizes="180x180">
      <link rel="manifest" href="/assets/site.webmanifest">
      <link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/fonts/dm-sans.woff2">
      <script src="/assets/theme.js"></script>
      <link rel="stylesheet" href="/assets/app.css">
    </head>
    <body class="app-body antialiased${user ? ' workspace' : ''}">
      ${user ? workspace(body, user) : body}
      <div id="task-progress" class="task-progress hidden" role="status" aria-live="polite" aria-atomic="true" aria-hidden="true">
        <div class="task-progress-backdrop"></div>
        <section class="task-progress-card">
          <img class="task-progress-logo" src="/assets/job-tune-mark.svg" alt="" width="48" height="48">
          <h2 id="task-progress-title">Preparing your request</h2>
          <p id="task-progress-message">This may take a moment.</p>
          <div class="task-progress-bar" aria-hidden="true"><span></span></div>
          <p class="task-progress-note">Keep this tab open until the task finishes.</p>
        </section>
      </div>
      <script src="/assets/progress.js"></script>
      <script src="/assets/security.js"></script>
      <script src="/assets/workspace.js"></script>
    </body></html>`;
}

/** Provide a consistent way back without revealing whether another user's resource exists. */
export function problem(response: import('express').Response, status: number, message?: string) {
  const user = response.locals.user as User | undefined;
  const title = status === 404 ? 'Page unavailable' : status >= 500 ? 'Request unavailable' : 'Check your request';
  const content = `<section class="empty-state max-w-xl mx-auto mt-10">
    <h1>${title}</h1>
    <p role="alert">${escapeHtml(message || 'This link is out of date or the item is unavailable.')}</p>
    <div class="actions">
      <button type="button" class="button-secondary" data-return hidden>Go back</button>
      <a class="button-primary" href="/">${user ? 'Go home' : 'Sign in'}</a>
    </div>
  </section>`;
  return response.status(status).send(page(title, user ? content : `<main>${content}</main>`, user));
}

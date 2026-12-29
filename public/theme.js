'use strict';

/** Read the theme before paint, including in browsers that block local storage. */
function preferredTheme() {
  try {
    const theme = localStorage.getItem('job-tune-theme');
    if (theme) return theme === 'dark';
  } catch {
    /* The OS preference also works without local storage. */
  }
  return matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Keep the theme switch and browser chrome in sync. */
function renderThemeControl() {
  const dark = document.documentElement.classList.contains('dark');
  const button = document.getElementById('theme-toggle');
  if (button) {
    const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(dark));
    button.setAttribute('title', label);
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101c19' : '#f8f9f6');
}

/** Persist a user choice when possible, otherwise apply it for the current page. */
function toggleTheme() {
  const dark = document.documentElement.classList.toggle('dark');
  try {
    localStorage.setItem('job-tune-theme', dark ? 'dark' : 'light');
  } catch {
    /* Session only. */
  }
  renderThemeControl();
}

/** Attach the switch once the header has rendered. */
function connectTheme() {
  document.getElementById('theme-toggle')?.addEventListener('click', toggleTheme);
  renderThemeControl();
}
document.documentElement.classList.toggle('dark', preferredTheme());
document.addEventListener('DOMContentLoaded', connectTheme);

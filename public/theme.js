/*
 * Simultaneous Project Tracker — theme bootstrap.
 * Loaded synchronously in <head> so the correct theme is applied before first paint.
 * - Defaults to the operating system / browser colour scheme.
 * - Once the user flips the toggle, the choice is stored in localStorage ("spt.theme")
 *   and stays the same across visits.
 */
(() => {
  'use strict';
  const KEY = 'spt.theme';
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function readPref() {
    try {
      const v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : '';
    } catch {
      return '';
    }
  }

  function systemTheme() {
    return media && media.matches ? 'light' : 'dark';
  }

  function effective() {
    return readPref() || systemTheme();
  }

  function apply() {
    const theme = effective();
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f4f5f7' : '#050607');
    return theme;
  }

  function set(theme) {
    if (theme !== 'light' && theme !== 'dark') return effective();
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      /* storage blocked: theme still applies for this page view */
    }
    const applied = apply();
    window.dispatchEvent(new CustomEvent('spt-theme-change', { detail: { theme: applied, preference: readPref() || 'system' } }));
    return applied;
  }

  function toggle() {
    return set(effective() === 'dark' ? 'light' : 'dark');
  }

  apply();

  if (media) {
    const onSystemChange = () => {
      if (readPref()) return; // explicit user choice wins
      const applied = apply();
      window.dispatchEvent(new CustomEvent('spt-theme-change', { detail: { theme: applied, preference: 'system' } }));
    };
    if (media.addEventListener) media.addEventListener('change', onSystemChange);
    else if (media.addListener) media.addListener(onSystemChange);
  }

  window.SPTTheme = {
    get: effective,
    preference: () => readPref() || 'system',
    systemTheme,
    set,
    toggle,
    apply,
  };
})();

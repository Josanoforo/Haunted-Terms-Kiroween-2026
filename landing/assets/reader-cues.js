(() => {
  'use strict';
  if (window.__htReaderCues) return;
  window.__htReaderCues = true;

  // Same key as the landing page, so one choice covers both. Default is on.
  const KEY = 'ht-house-sound';
  const read = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
  const write = (on) => { try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* storage unavailable */ } };
  let enabled = read();

  // One element per cue, one voice at a time. Same URLs the landing page uses.
  const cues = {};
  for (const name of ['wood', 'hinge', 'whisper']) {
    const audio = new Audio('/assets/click-' + name + '.wav');
    audio.preload = 'auto';
    cues[name] = audio;
  }
  function stopAll() { for (const cue of Object.values(cues)) cue.pause(); }
  function play(name, volume) {
    stopAll();
    const cue = cues[name];
    cue.currentTime = 0;
    cue.volume = volume || 0.32;
    cue.play().catch(() => {});
  }
  // Programmatic cue for the reader (e.g. a successful local read). Honors the Sound preference; never throws.
  window.__htPlayCue = (name, volume) => {
    try { if (enabled && !document.hidden && cues[name]) play(name, volume); } catch { /* audio unavailable */ }
  };

  // wood = select/confirm, hinge = open/details/go to a section, whisper = close/back.
  const BACK = /^(back|close|cancel|dismiss|return|hide)\b/i;
  const OPEN = /^(open|show|view|details|expand|more)\b/i;
  function cueFor(el) {
    if (el.matches('summary')) return el.parentElement.open ? 'whisper' : 'hinge';
    const text = (el.textContent || '').trim();
    const label = el.getAttribute('aria-label') || '';
    if (el.matches('.app-header__brand--link') || BACK.test(label) || BACK.test(text)) return 'whisper';
    if (el.matches('[data-ht-open-original], summary, a.local-read__nav-link, a[href^="#"]') || OPEN.test(label) || OPEN.test(text)) return 'hinge';
    return 'wood';
  }

  document.addEventListener('click', (event) => {
    if (!enabled || !event.isTrusted || document.hidden || !(event.target instanceof Element)) return;
    const el = event.target.closest('button, a[href], summary, [role="button"]');
    if (!el || el.id === 'ht-sound-toggle' || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    if (el.closest('audio, [data-ht-no-cue]')) return;
    play(cueFor(el));
  }, true);

  // Accessible toggle, placed in the existing header when there is one.
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'ht-sound-toggle';
  toggle.className = 'btn btn--ghost btn--sm';
  toggle.setAttribute('data-ht-no-cue', '');
  function paint() {
    toggle.textContent = enabled ? 'Sound on' : 'Sound off';
    toggle.setAttribute('aria-pressed', String(enabled));
  }
  paint();
  toggle.addEventListener('click', () => {
    enabled = !enabled;
    write(enabled);
    if (!enabled) stopAll();
    paint();
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return;
    enabled = read();
    if (!enabled) stopAll();
    paint();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopAll(); });

  function place() {
    if (toggle.isConnected && toggle.parentElement && !toggle.dataset.fallback) {
      const header = document.querySelector('.app-header__inner');
      if (!header || toggle.parentElement === header) return;
    } else if (toggle.isConnected && toggle.dataset.fallback && !document.querySelector('.app-header__inner')) return;
    const hadFocus = document.activeElement === toggle;
    const header = document.querySelector('.app-header__inner');
    if (header) {
      delete toggle.dataset.fallback;
      toggle.removeAttribute('style');
      toggle.style.marginInlineStart = 'auto';
      header.appendChild(toggle);
    } else if (document.body) {
      toggle.dataset.fallback = '1';
      toggle.style.cssText = 'position:fixed;top:.5rem;right:.5rem;z-index:50';
      document.body.appendChild(toggle);
    }
    if (hadFocus) toggle.focus({ preventScroll: true });
  }
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; place(); });
  }
  function start() {
    place();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
})();

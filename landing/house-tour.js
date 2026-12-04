/* Haunted Terms · house tour, wave 1.
 * Hash routes: #threshold (default), #corridor, #changes | #liability | #claims.
 * Without this script the page is a plain stack of sections and in-page links.
 * Audio: only the short click cues of wave 2, after a real click and only while Sound is on (key ht-house-sound).
 *
 * Wave 2 extension point: when a destination opens, the page dispatches `ht-tour:destination` on `document`
 * with detail {destination, residents: ['landlord', ...]} (destination is null when the corridor is shown
 * without a choice). A wave 2 script can listen for it and fill `[data-encounter-slot="<destination>"]`,
 * or attach to the `[data-encounter="<resident>"]` figures. */
(() => {
  'use strict';
  const doc = document;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const scenes = { threshold: doc.getElementById('threshold'), corridor: doc.getElementById('corridor') };
  const panels = [...doc.querySelectorAll('[data-dest-panel]')];
  const doors = [...doc.querySelectorAll('.door[data-dest]')];
  const names = panels.map(p => p.dataset.destPanel);
  const lantern = {
    box: doc.getElementById('lantern'), img: doc.getElementById('lantern-img'), kicker: doc.getElementById('lantern-kicker'),
    title: doc.getElementById('lantern-title'), text: doc.getElementById('lantern-text'), light: doc.getElementById('light'),
    answer: doc.getElementById('lantern-answer'), q: doc.getElementById('lantern-q'), quote: doc.getElementById('lantern-quote'),
    cite: doc.getElementById('lantern-cite'), unclearBtn: doc.getElementById('unclear-btn'), unclear: doc.getElementById('unclear'),
    unclearTitle: doc.getElementById('unclear-title'), unclearQuote: doc.getElementById('unclear-quote'),
  };
  const LIT = { src: 'assets/house-tour/lit.webp', alt: 'A lit iron lantern on bare floorboards, its small flame steady behind dusty glass.' };
  const DARK = { src: 'assets/house-tour/dark.webp', alt: 'An unlit iron lantern on bare floorboards.' };
  const headings = { threshold: doc.getElementById('threshold-title'), corridor: doc.getElementById('corridor-title') };
  if (headings.threshold) headings.threshold.tabIndex = -1;

  let current = null;
  let started = false;

  function showScene(name) {
    for (const [key, el] of Object.entries(scenes)) el.hidden = key !== name;
    doc.title = (name === 'threshold' ? 'Explore the house' : 'The corridor') + ' — Haunted Terms';
  }

  /* Wave 3: the lantern. Choosing a door leaves the lantern dark; lighting it (a real click) swaps the matching
   * dark/lit frames and shows one precise line quoted from the first resident's published clause. The quote is
   * checked against that clause before it is shown. The "what remains unclear" sentence is the editorial
   * explanation from resident.exception, shown as unquoted prose and labelled as a reading of the sample. */
  let lit = false;
  const sentences = text => (text.match(/[^.]+\.?/g) || []).map(s => s.trim()).filter(Boolean);
  function sourceFor(dest) {
    const panel = dest ? doc.getElementById(dest) : null;
    const first = panel && panel.querySelector('[data-encounter]');
    const r = first && Array.isArray(window.HauntedResidents) ? window.HauntedResidents.find(x => x.slug === first.dataset.encounter) : null;
    if (!r || !r.evidence || !r.evidence.length) return null;
    const quote = r.evidence[0][1];
    if (!r.clause.includes(quote)) return null; // never show a quote that is not verbatim
    const gap = sentences(r.exception).pop();
    const open = gap && r.exception.includes(gap) && /\b(?:not|no)\b/i.test(gap) ? gap : null;
    return { r, quote, open };
  }
  function paintLantern(dest) {
    const chosen = dest ? doc.getElementById(dest) : null;
    const label = chosen ? chosen.querySelector('h3').textContent : '';
    const src = sourceFor(dest);
    const on = !!dest && (!src || lit);
    lantern.box.classList.toggle('is-chosen', !!dest);
    lantern.box.classList.toggle('is-lit', on);
    lantern.box.dataset.state = on ? 'lit' : 'dark';
    lantern.img.alt = on ? LIT.alt : DARK.alt;
    lantern.kicker.textContent = on ? 'The lantern is lit' : dest ? 'Door chosen' : 'Before you choose';
    lantern.title.textContent = dest ? label : 'The lantern is out.';
    lantern.text.textContent = on
      ? 'Follow the light through this room. The portraits are atmosphere; the clause itself is always in your contract.'
      : dest ? 'Two residents wait inside. Light the lantern to read one precise line from a fictional sample. Nothing is read or sent from this page.'
        : 'Pick a door, then light the lantern to read one line from a fictional sample. Nothing is read or sent from this page.';
    lantern.light.hidden = !(dest && src && !on);
    lantern.answer.hidden = !(on && src);
    if (on && src) {
      lantern.q.textContent = src.r.question;
      lantern.quote.textContent = '“' + src.quote + '”';
      lantern.cite.textContent = 'Source: ' + src.r.source + ' (fictional sample, published on this site).';
      lantern.unclearBtn.hidden = !src.open;
      lantern.unclearQuote.textContent = src.open || '';
    }
  }
  function setUnclear(open) {
    lantern.unclear.hidden = !open;
    lantern.unclearBtn.setAttribute('aria-expanded', String(open));
  }
  lantern.light.addEventListener('click', e => {
    cue('wood', e);
    lit = true;
    paintLantern(current);
    setUnclear(false);
    lantern.answer.scrollIntoView({ block: 'nearest', behavior: reduce.matches ? 'auto' : 'smooth' });
    lantern.q.focus({ preventScroll: true });
  });
  lantern.unclearBtn.addEventListener('click', e => {
    const next = lantern.unclear.hidden;
    cue(next ? 'hinge' : 'whisper', e);
    setUnclear(next);
    if (next) lantern.unclearTitle.focus({ preventScroll: true });
  });

  function select(dest) {
    panels.forEach(p => { p.hidden = p.dataset.destPanel !== dest; });
    doors.forEach(d => { if (d.dataset.dest === dest) d.setAttribute('aria-current', 'location'); else d.removeAttribute('aria-current'); });
    const chosen = dest ? doc.getElementById(dest) : null;
    const changed = dest !== current;
    if (changed) { lit = false; setUnclear(false); }
    paintLantern(dest);
    if (changed) {
      current = dest;
      const residents = chosen ? [...chosen.querySelectorAll('[data-encounter]')].map(f => f.dataset.encounter) : [];
      doc.dispatchEvent(new CustomEvent('ht-tour:destination', { detail: { destination: dest, residents } }));
    }
  }

  function route() {
    const id = decodeURIComponent(location.hash.slice(1));
    const dest = names.includes(id) ? id : null;
    const name = dest || id === 'corridor' ? 'corridor' : 'threshold';
    showScene(name);
    select(dest);
    const behavior = reduce.matches ? 'auto' : 'smooth';
    if (started) {
      if (dest) {
        const heading = doc.getElementById(dest + '-title');
        doc.getElementById(dest).scrollIntoView({ behavior, block: 'start' });
        heading.focus({ preventScroll: true });
      } else {
        window.scrollTo({ top: 0, behavior });
        (headings[name] || doc.getElementById('main')).focus({ preventScroll: true });
      }
    } else if (dest) {
      doc.getElementById(dest).scrollIntoView({ block: 'start' });
    }
    started = true;
    if (name === 'threshold') watch();
  }

  /* The Neighbour glances once, on the first visit, while the threshold is on screen. */
  const KEY = 'ht-tour-neighbour-seen';
  let glanced = false;
  function seenBefore() { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } }
  function remember() { try { localStorage.setItem(KEY, '1'); } catch { /* storage unavailable: once per page load */ } }
  function watch() {
    const eye = doc.getElementById('watcher');
    if (glanced || !eye || seenBefore()) return;
    if (doc.hidden) { doc.addEventListener('visibilitychange', function again() { if (!doc.hidden) { doc.removeEventListener('visibilitychange', again); watch(); } }); return; }
    glanced = true;
    remember();
    if (reduce.matches) {
      setTimeout(() => eye.classList.add('is-static'), 1500);
      setTimeout(() => eye.classList.remove('is-static'), 5500);
    } else {
      eye.classList.add('is-on');
      eye.addEventListener('animationend', () => eye.classList.remove('is-on'), { once: true });
    }
  }

  /* ---- Wave 2: six interactive encounters -------------------------------------------------------------
   * Source data is shared with the landing page: residents.js publishes the fictional clauses as
   * window.HauntedResidents. Every quote shown here is checked against its full clause before it is
   * rendered, so a phrase that is not verbatim is never shown. Nothing here reads the network for content;
   * the only requests are the three short click cues, fetched on the first click while Sound is on. */
  const RES = Array.isArray(window.HauntedResidents) ? window.HauntedResidents : [];
  const SOUND_KEY = 'ht-house-sound';
  const readSound = () => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } };
  let soundOn = readSound();
  const cueAudio = {};
  const stopCues = () => { for (const a of Object.values(cueAudio)) a.pause(); };
  /* wood = choose, hinge = open, whisper = close. Quiet by design (volume 0.3) and only after a real click or key. */
  function cue(name, ev) {
    if (!soundOn || doc.hidden || (ev && !ev.isTrusted)) return;
    stopCues();
    let a = cueAudio[name];
    if (!a) { a = new Audio(); a.preload = 'none'; a.src = 'assets/click-' + name + '.wav'; cueAudio[name] = a; }
    a.volume = 0.3;
    try { a.currentTime = 0; } catch { /* not seekable yet */ }
    const p = a.play(); if (p && p.catch) p.catch(() => {});
  }
  const soundBtn = doc.getElementById('sound');
  function paintSound() { if (!soundBtn) return; soundBtn.textContent = soundOn ? 'Sound on' : 'Sound off'; soundBtn.setAttribute('aria-pressed', String(soundOn)); }
  if (soundBtn) {
    soundBtn.hidden = false; paintSound();
    soundBtn.addEventListener('click', () => {
      soundOn = !soundOn;
      try { localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off'); } catch { /* storage unavailable: this page only */ }
      if (!soundOn) stopCues();
      paintSound();
    });
    window.addEventListener('storage', e => { if (e.key === SOUND_KEY) { soundOn = readSound(); if (!soundOn) stopCues(); paintSound(); } });
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) stopCues(); });
  }

  const ACTION = {
    landlord: 'Turn the spare key', sleeper: 'Shake out the last grains', lodger: 'Slide the suitcase across',
    llorona: 'Reach through the water', hush: 'Lift the seal', neighbour: 'Open the slats',
  };
  /* Plain-English readings. Each restates only what the published clause says. */
  const PLAIN = {
    landlord: 'The provider can change the terms, but only after giving you 30 days’ written notice. You can cancel before the change starts without an early-exit fee.',
    sleeper: 'You have 60 calendar days from receiving an invoice to report a billing error. If the invoice never arrived, the 60 days start when you first get a copy.',
    lodger: 'If content you upload breaks the agreement and a third party makes a claim, you reimburse the provider. That does not cover a claim caused by the provider’s own unauthorised changes to your content.',
    llorona: 'The provider’s total liability stops at the fees you paid in the three months before the event. Fraud and wilful misconduct sit outside that limit.',
    hush: 'For a claim about service charges, you first send a written complaint to support and wait 14 calendar days. An urgent request to stop disclosure of confidential information is exempt from the wait.',
    neighbour: 'Disputes go to the courts of Northbridge. The clause keeps any mandatory consumer right to bring a claim where you live.',
  };
  /* The reveal art is drawn in CSS from these parts; the class names carry the motion. */
  const FX = {
    landlord: [['i', 'key'], ['i', 'key'], ['i', 'key'], ['i', 'key'], ['i', 'key']],
    sleeper: [['i', 'bulb'], ['i', 'stream'], ['i', 'pile']],
    lodger: [['span', 'side side-a', 'Provider’s side'], ['span', 'side side-b', 'Your side'], ['i', 'case']],
    llorona: [['i', 'ring'], ['i', 'ring'], ['i', 'ring'], ['i', 'hand'], ['i', 'water']],
    hush: [['i', 'page'], ['i', 'seal']],
    neighbour: [['i', 'slat'], ['i', 'slat'], ['i', 'slat'], ['i', 'slat'], ['i', 'slat'], ['i', 'slat'], ['i', 'eye']],
  };
  const mk = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  const original = doc.getElementById('original');
  const origTitle = doc.getElementById('original-title');
  let origOpener = null;
  let origSilent = false;
  const encounters = new Map();

  function openOriginal(r, item, opener) {
    const at = r.clause.indexOf(item[1]);
    if (at < 0) return;
    origTitle.textContent = r.source;
    doc.getElementById('original-meta').textContent = 'Fictional sample. The full clause is shown unaltered.';
    const body = doc.getElementById('original-text');
    body.replaceChildren(doc.createTextNode(r.clause.slice(0, at)), mk('mark', '', item[1]), doc.createTextNode(r.clause.slice(at + item[1].length)));
    doc.getElementById('original-hint').textContent = 'Highlighted: ' + item[0] + '.';
    origOpener = opener;
    origSilent = false;
    if (!original.open) original.showModal();
    original.scrollTop = 0;
    origTitle.focus({ preventScroll: true });
    body.querySelector('mark').scrollIntoView({ block: 'center', behavior: 'auto' });
  }
  function closeOriginal(silent) {
    origSilent = !!silent;
    if (original.open) original.close();
  }
  if (original) {
    original.addEventListener('close', () => {
      const o = origOpener; origOpener = null;
      if (!origSilent && o && o.isConnected && !o.closest('[hidden]')) o.focus();
    });
    original.addEventListener('cancel', e => cue('whisper', e));
    original.addEventListener('click', e => { if (e.target === original) { cue('whisper', e); closeOriginal(); } });
    doc.getElementById('original-close').addEventListener('click', e => { cue('whisper', e); closeOriginal(); });
  }

  function setOpen(slug, open, focus) {
    const enc = encounters.get(slug);
    if (!enc) return;
    if (open) for (const other of encounters.keys()) if (other !== slug) setOpen(other, false, false);
    enc.reveal.hidden = !open;
    enc.button.setAttribute('aria-expanded', String(open));
    enc.slot.classList.toggle('is-open', [...enc.slot.children].some(c => !c.hidden));
    if (!focus) return;
    if (open) {
      enc.reveal.scrollIntoView({ block: 'nearest', behavior: reduce.matches ? 'auto' : 'smooth' });
      enc.heading.focus({ preventScroll: true });
    } else enc.button.focus();
  }

  function buildEncounter(r) {
    const fig = doc.querySelector('[data-encounter="' + r.slug + '"]');
    const slot = fig && fig.closest('[data-dest-panel]').querySelector('[data-encounter-slot]');
    const caption = fig && fig.querySelector('figcaption');
    if (!slot || !caption) return;
    const items = r.evidence.filter(e => r.clause.includes(e[1]));
    if (items.length !== r.evidence.length || !items.length) return; // never show a quote that is not verbatim
    const id = 'reveal-' + r.slug;

    const button = mk('button', 'act', ACTION[r.slug]);
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', id);
    caption.append(button);

    const reveal = mk('section', 'reveal reveal--' + r.slug);
    reveal.id = id; reveal.hidden = true;
    const art = mk('div', 'fx fx--' + r.slug);
    art.setAttribute('aria-hidden', 'true');
    for (const [tag, cls, text] of FX[r.slug]) art.append(mk(tag, cls, text));
    const heading = mk('h4', 'reveal-q', r.question);
    heading.id = id + '-q'; heading.tabIndex = -1;
    reveal.setAttribute('aria-labelledby', heading.id);
    const body = mk('div', 'reveal-body');
    body.append(
      mk('p', 'badge', 'Fictional sample · not your contract'),
      mk('p', 'kicker', r.name + ' · ' + r.topic), heading,
      mk('p', 'plain'),
    );
    const plain = body.lastChild; plain.append(mk('strong', '', 'In plain English. '), doc.createTextNode(PLAIN[r.slug]));
    const says = mk('p', 'says'); says.append(mk('strong', '', 'What the text says. '), doc.createTextNode(r.effect));
    const open = mk('p', 'says'); open.append(mk('strong', '', 'What it leaves open. '), doc.createTextNode(r.exception));
    const list = mk('ul', 'evidence');
    for (const item of items) {
      const li = mk('li');
      const quote = mk('blockquote', '', '“' + item[1] + '”');
      const more = mk('button', 'btn btn-ghost open-original', 'Open in original');
      more.type = 'button';
      more.setAttribute('aria-label', 'Open in original: ' + item[0] + ', from ' + r.source);
      more.addEventListener('click', e => { cue('hinge', e); openOriginal(r, item, more); });
      li.append(mk('p', 'ev-label', item[0]), quote, more);
      list.append(li);
    }
    const cite = mk('p', 'source'); cite.append('Source: ', mk('cite', '', r.source), ' (fictional sample, published on this site).');
    const put = mk('button', 'text-link put-away', 'Put it away');
    put.type = 'button';
    body.append(says, open, list, cite, put);
    reveal.append(art, body);
    slot.append(reveal);

    encounters.set(r.slug, { button, reveal, heading, slot });
    button.addEventListener('click', e => { const next = reveal.hidden; cue(next ? 'wood' : 'whisper', e); setOpen(r.slug, next, true); });
    button.addEventListener('keydown', e => { if (e.key === 'Escape' && !reveal.hidden) { e.preventDefault(); cue('whisper'); setOpen(r.slug, false, true); } });
    put.addEventListener('click', e => { cue('whisper', e); setOpen(r.slug, false, true); });
    reveal.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !original.open) { e.preventDefault(); cue('whisper'); setOpen(r.slug, false, true); }
    });
  }
  RES.forEach(buildEncounter);
  /* Switching rooms puts every encounter away and closes the original without moving focus. */
  doc.addEventListener('ht-tour:destination', () => {
    closeOriginal(true);
    for (const slug of encounters.keys()) setOpen(slug, false, false);
  });
  window.addEventListener('hashchange', () => closeOriginal(true));
  window.addEventListener('hashchange', route);
  route();
})();

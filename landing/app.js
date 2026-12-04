(()=>{const views=[...document.querySelectorAll('.view')];function route(){document.querySelectorAll('audio:not(#entrance-audio)').forEach(a=>a.pause());const name=location.hash.slice(1)||'home',target=document.getElementById(name),active=target?.classList.contains('view')?target:document.getElementById('home');views.forEach(v=>v.classList.toggle('hidden',v!==active));document.title=active.id==='home'?'Haunted Terms — Enter the fine print':`${active.querySelector('h2')?.textContent||'Haunted Terms'} — Design preview`;window.scrollTo(0,0);document.getElementById('main').focus({preventScroll:true})}window.addEventListener('hashchange',route);route();document.getElementById('preview').addEventListener('click',()=>document.getElementById('preview-result').classList.remove('hidden'));})();

const entrance = document.getElementById('entrance-audio');
const soundSwitch = document.getElementById('house-sound');
const SOUND_KEY = 'ht-house-sound';
function storedSound() { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } }
function storeSound(value) { try { localStorage.setItem(SOUND_KEY, value ? 'on' : 'off'); } catch {} }
let enabled = storedSound();
let entranceStarted = false;
let currentCue;
const cues = {};
for (const name of ['wood', 'hinge', 'whisper']) { cues[name] = new Audio('assets/click-' + name + '.wav'); cues[name].preload = 'auto'; }
// wood = select/confirm, hinge = open/details/navigate to a section, whisper = close/back.
function cueFor(target) {
  const summary = target.closest('summary');
  if (summary) return summary.parentElement.open ? 'whisper' : 'hinge';
  if (target.closest('.back, #close-reading')) return 'whisper';
  if (target.closest('a, summary')) return 'hinge';
  const label = (target.closest('button')?.textContent || '').trim();
  if (/^(back|close|cancel|dismiss)\b/i.test(label)) return 'whisper';
  if (/^(open|show|details|more)\b/i.test(label)) return 'hinge';
  return 'wood';
}
function playCue(name) {
  for (const cue of Object.values(cues)) cue.pause();
  currentCue = cues[name];
  currentCue.currentTime = 0;
  currentCue.volume = 0.32;
  currentCue.play().catch(() => {});
}
soundSwitch.textContent = enabled ? 'Sound on' : 'Sound off';
soundSwitch.setAttribute('aria-pressed', String(enabled));

function startEntrance() {
  if (!enabled || entranceStarted || document.hidden) return;
  entrance.play().catch(() => {});
}
entrance.volume = 0.65;
entrance.addEventListener('playing', () => { entranceStarted = true; });
document.addEventListener('play', event => {
  if (event.target instanceof HTMLMediaElement && event.target !== entrance) {
    entranceStarted = true;
    entrance.pause();
  }
}, true);
soundSwitch.addEventListener('click', () => {
  enabled = !enabled;
  storeSound(enabled);
  soundSwitch.textContent = enabled ? 'Sound on' : 'Sound off';
  soundSwitch.setAttribute('aria-pressed', String(enabled));
  if (enabled) startEntrance();
  else {
    document.querySelectorAll('audio').forEach(track => track.pause());
    currentCue?.pause();
  }
});
document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target.closest('a, button, summary, [role="button"]') : null;
  if (!enabled || !event.isTrusted || !target || target.disabled || target.getAttribute('aria-disabled') === 'true' ||
      target.closest('audio, #house-sound, button[data-resident], #next-resident, #previous-resident') || document.hidden) return;
  startEntrance();
  playCue(cueFor(target));
}, true);
window.addEventListener('storage', event => {
  if (event.key !== SOUND_KEY) return;
  enabled = storedSound();
  soundSwitch.textContent = enabled ? 'Sound on' : 'Sound off';
  soundSwitch.setAttribute('aria-pressed', String(enabled));
  if (!enabled) { document.querySelectorAll('audio').forEach(track => track.pause()); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    entrance.pause();
    currentCue?.pause();
  } else if (!entranceStarted) startEntrance();
});
startEntrance();

const portraits = [...document.querySelectorAll('button.resident-open')];
const previewVoice = new Audio();
let selectedPortrait;
let previewTimer;
function clearPortraitPreview() {
  clearTimeout(previewTimer);
  selectedPortrait = null;
  previewVoice.pause();
}
function galleryActive() {
  return enabled && !document.hidden && location.hash === '#about' &&
    !document.querySelector('#resident-reading').open;
}
function hearPortrait(card) {
  if (!galleryActive() || !card || selectedPortrait === card) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    if (!galleryActive()) return;
    selectedPortrait = card;
    entranceStarted = true;
    entrance.pause();
    currentCue?.pause();
    previewVoice.src = 'assets/' + card.dataset.resident + '.wav';
    previewVoice.play().catch(() => { if (selectedPortrait === card) selectedPortrait = null; });
  }, 280);
}
for (const card of portraits) {
  card.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') hearPortrait(card); });
  card.addEventListener('pointerleave', () => clearTimeout(previewTimer));
  card.addEventListener('focus', () => hearPortrait(card));
  card.addEventListener('click', clearPortraitPreview, true);
}
function mobilePortrait() {
  if (!galleryActive() || !matchMedia('(pointer: coarse)').matches) return;
  const middle = innerHeight / 2;
  const card = portraits.find(el => {
    const box = el.getBoundingClientRect();
    return box.top <= middle && box.bottom >= middle;
  });
  if (card) hearPortrait(card);
  else clearTimeout(previewTimer);
}
window.addEventListener('scroll', mobilePortrait, {passive:true});
window.addEventListener('hashchange', () => { clearPortraitPreview(); mobilePortrait(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) clearPortraitPreview(); });
soundSwitch.addEventListener('click', () => { if (!enabled) clearPortraitPreview(); else mobilePortrait(); });
mobilePortrait();

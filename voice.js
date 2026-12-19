// Hold-to-talk for the assistant: hold Option (Alt on Windows) for half a second, speak, let go.
// Speech is recognised on this computer (Vosk). No audio is recorded to disk or sent anywhere.
(() => {
'use strict';

// ═══════════════════════════ spoken words → typed text ═══════════════════════════
const UNITS = { zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30 };
const suffix = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

// Reads one number starting at w[i]; returns { value, next, ordinal } or null
function readNumber(w, i) {
  let total = 0, cur = 0, j = i, last = '', ordinal = false, seen = false;
  while (j < w.length) {
    const t = w[j];
    if (t in UNITS) {
      const v = UNITS[t];
      // "eight hundred five five five" is digits being read out, not 805
      if (last === 'scale' && v < 10 && UNITS[w[j + 1]] < 10) break;
      if (seen && !(last === 'scale' || (last === 'tens' && v > 0 && v < 10))) break;
      cur += v; last = 'unit';
    } else if (t in TENS) {
      if (seen && last !== 'scale') break;
      cur += TENS[t]; last = 'tens';
    } else if (t in ORD) {
      const v = ORD[t];
      if (seen && !(last === 'scale' || (last === 'tens' && v < 10))) break;
      cur += v; j++; seen = true; ordinal = true; break;
    } else if (t === 'hundred' && (seen ? cur > 0 && cur < 100 : w[i - 1] === 'a')) {
      cur = (cur || 1) * 100; last = 'scale';
    } else if (t === 'thousand' && (seen ? cur > 0 : w[i - 1] === 'a')) {
      total += (cur || 1) * 1000; cur = 0; last = 'scale';
    } else if (t === 'and' && last === 'scale' && (w[j + 1] in UNITS || w[j + 1] in TENS)) {
      j++; continue;
    } else break;
    seen = true; j++;
  }
  return seen ? { value: total + cur, next: j, ordinal } : null;
}

function spokenToTyped(text) {
  const w = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < w.length;) {
    // "oh" is only a zero next to other numbers
    const lonelyOh = w[i] === 'oh' && !(w[i + 1] in UNITS);
    // "one second" and "a second" are about time, not numbers
    const pause = (w[i] === 'one' && w[i + 1] === 'second') || (w[i] === 'second' && (w[i - 1] === 'a' || w[i - 1] === 'one'));
    let n = lonelyOh || pause ? null : readNumber(w, i);
    if (!n) { out.push(w[i++]); continue; }
    if (out[out.length - 1] === 'a' && /^(hundred|thousand)$/.test(w[i])) out.pop();
    // Numbers said back to back are one number: "three fifty", "twenty twenty six", a phone number
    let str = String(n.value), ordinal = n.ordinal, j = n.next;
    const afterMonth = /^(january|february|march|april|may|june|july|august|september|october|november|december)$/.test(out[out.length - 1]);
    while (!ordinal && !afterMonth && j < w.length) {
      const m = readNumber(w, j); if (!m || m.ordinal) break;
      str += String(m.value); j = m.next;
    }
    // "march twenty twenty six" is a year
    if (afterMonth && (n.value === 19 || n.value === 20)) {
      const m = readNumber(w, j); if (m && !m.ordinal && m.value >= 10 && m.value < 100) { str += String(m.value); j = m.next; }
    }
    if (w[j] === 'point' && w[j + 1] in UNITS) { str += '.'; j++; while (w[j] in UNITS && UNITS[w[j]] < 10) str += UNITS[w[j++]]; }
    else if (w[j] === 'and' && w[j + 1] === 'a' && w[j + 2] === 'half') { str += '.5'; j += 3; }
    out.push(ordinal ? suffix(+str) : str);
    i = j;
  }
  return out.join(' ')
    .replace(/^(?:like|lock|lag|logged) (?=\d)/, 'log ')          // "log" is often misheard at the start
    .replace(/\b(\d+) dollars? (?:and )?(\d{1,2}) cents?\b/g, (m, d, c) => `${d}.${c.padStart(2, '0')} dollars`)
    .replace(/\b(\d{1,2})([0-5]\d) ([ap]) m\b/g, '$1:$2 $3m').replace(/\b(\d{1,2}) ([ap]) m\b/g, '$1 $2m')
    .replace(/\b([a-z0-9]+(?: dot [a-z0-9]+)*) at ([a-z0-9]+) dot (com|net|org|edu)\b/g, (m, user, host, end) =>
      /^(look|looking|see|go|went|it|is|was|check|found|order|ordered|bought|shop|shopping|got)$/.test(user) ? m : `${user.replace(/ dot /g, '.')}@${host}.${end}`);
}

// ═══════════════════════════ listening ═══════════════════════════
const HOLD_MS = 500;
let model = null, loading = null, session = null, holdTimer = null, holding = false;

function loadModel() {
  if (model) return Promise.resolve(model);
  if (!loading) loading = Promise.race([
    Vosk.createModel('bloom-voice://model/en-us.tar.gz', -1),
    new Promise((_, no) => setTimeout(() => no(new Error('the speech engine did not finish loading')), 40000)),
  ]).then(m => (model = m)).catch(e => { loading = null; throw e; });
  return loading;
}

const root = () => document.getElementById('bloomAssist');
const box = () => document.getElementById('baInput');
const onScreen = () => root() && !root().classList.contains('off');
let hint = '';
function status(msg) { const i = box(); if (!hint) hint = i.placeholder; i.placeholder = msg || hint; }
function paint(s) {
  const i = box();
  i.value = [s.before, spokenToTyped([...s.done, s.partial].join(' '))].filter(Boolean).join(' ');
  i.style.height = 'auto'; i.style.height = i.scrollHeight + 'px';
}

async function start() {
  if (session) return;
  const s = session = { before: box().value.trim(), done: [], partial: '' };
  box().style.fontStyle = 'italic';
  status(model ? 'Getting the microphone ready…' : 'Loading the speech engine (a few seconds after opening)…');
  try {
    const m = await loadModel();
    s.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    if (session !== s) return release(s);          // let go before it was ready
    s.ctx = new AudioContext();
    s.rec = new m.KaldiRecognizer(s.ctx.sampleRate);
    s.rec.on('partialresult', e => { if (session === s) { s.partial = e.result.partial; paint(s); } });
    s.rec.on('result', e => { if (e.result.text) s.done.push(e.result.text); s.partial = ''; if (session === s) paint(s); s.onFinal?.(); });
    s.node = s.ctx.createScriptProcessor(4096, 1, 1);
    s.node.onaudioprocess = e => { try { s.rec.acceptWaveform(e.inputBuffer); } catch (err) { console.error(err); } };
    s.ctx.createMediaStreamSource(s.stream).connect(s.node);
    s.node.connect(s.ctx.destination);
    status('Listening… let go when you\'re done (Esc to cancel)');
  } catch (e) {
    console.error('voice:', e);
    release(s);
    if (session !== s) return;                       // already let go: don't show a stale error
    session = null; box().style.fontStyle = '';
    status(e.name === 'NotAllowedError' || e.name === 'NotFoundError' ? 'No microphone available. Check the microphone and its privacy setting.' : 'Voice could not start: ' + (e.message || e));
    setTimeout(() => status(), 5000);
  }
}
function release(s) {
  s.node?.disconnect(); s.stream?.getTracks().forEach(t => t.stop()); s.ctx?.close().catch(() => {}); s.rec?.remove();
}
// Stop listening. When `send` is true, what was heard is sent; otherwise it is thrown away.
async function stop(send) {
  const s = session; if (!s) return;
  if (!s.rec) { session = null; box().style.fontStyle = ''; status(); return; }
  if (s.stopping) return;                            // already finishing: a blur must not discard it
  s.stopping = true;
  s.node.disconnect(); s.stream.getTracks().forEach(t => t.stop());
  if (send) await new Promise(res => { s.onFinal = res; s.rec.retrieveFinalResult(); setTimeout(res, 2000); });
  if (session !== s) return;
  session = null;
  const heard = s.done.length || s.partial;
  if (send) paint(s); else { box().value = s.before; }
  box().style.fontStyle = ''; status();
  release(s);
  if (send && heard) document.getElementById('baSend').click();
}

// ═══════════════════════════ the hold-Option shortcut ═══════════════════════════
const cancelHold = () => { clearTimeout(holdTimer); holdTimer = null; };
window.addEventListener('keydown', e => {
  if (e.key === 'Alt') {
    if (!onScreen()) return;
    e.preventDefault();                              // stops Windows jumping to the menu bar
    if (e.repeat || holding || e.ctrlKey || e.shiftKey || e.metaKey) return;
    holding = true;
    holdTimer = setTimeout(() => { holdTimer = null; start(); }, HOLD_MS);
  } else if (holding) {                              // Option used with another key: not a voice command
    cancelHold(); if (session) { e.preventDefault(); stop(false); } holding = false;
  }
}, true);
window.addEventListener('keyup', e => {
  if (e.key !== 'Alt') return;
  if (onScreen()) e.preventDefault();
  if (!holding) return;
  holding = false;
  if (holdTimer) cancelHold(); else stop(true);
}, true);
window.addEventListener('blur', () => { cancelHold(); holding = false; stop(false); });

const tip = document.querySelector('#bloomAssist .ba-under span');
if (tip) tip.textContent = `Hold ${/Mac/.test(navigator.platform) ? 'Option' : 'Alt'} to talk · type “help” for examples · Ctrl+K switches to the full app`;
loadModel().catch(e => console.error('voice model:', e));   // warm up so the first hold is quick

window.Voice = { spokenToTyped, loadModel, start, stop };
})();

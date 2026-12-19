// Integrity Bloom Assistant (beta)
// A local, rule-based command box laid over the app. No outside AI: it matches words, dates, amounts and
// names, then uses the app's own data and save functions. Nothing is written without a Confirm.
// Loaded after app.html's main script, so it can use S, DB, the calc* functions and the page handlers.
(() => {
'use strict';

// ═══════════════════════════ small helpers ═══════════════════════════
const h = s => esc(s == null ? '' : String(s));
const r2 = n => Math.round(n * 100) / 100;
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;   // local date, not UTC
const today = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dLabel = s => { const d = new Date(s + 'T12:00:00'); return isNaN(d) ? s : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); };
const money = n => (n < 0 ? '−' : '') + fmt(Math.abs(n || 0));
const clientName = c => c.name || c.contact || `Client #${c.num}`;
const leadName = l => l.name || 'Unnamed lead';
const inRange = (date, r) => !r || (!!date && date >= r.from && date <= r.to);
const rangeLabel = r => !r ? 'all time' : r.from === r.to ? dLabel(r.from) : `${dLabel(r.from)} to ${dLabel(r.to)}`;
const sum = (arr, f) => arr.reduce((s, x) => s + (f(x) || 0), 0);

// ═══════════════════════════ reading dates ═══════════════════════════
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MON_RE = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\\.?';
const monthIdx = w => MONTHS.findIndex(m => m.startsWith(w.slice(0, 3)));
const UNIT_AFTER = 'hours?\\b|hrs?\\b|miles?\\b|mi\\b|%|percent\\b|dollars?\\b|bucks\\b';

// Every way of naming one day. Without a year we assume the past, unless `future` (due dates).
const ONE_DAY = [
  [/\b(\d{4})-(\d{2})-(\d{2})\b/, m => guessYear(+m[2] - 1, +m[3], m[1])],
  // "jan 8 hours" is eight hours in January, not January 8th
  [new RegExp(`\\b${MON_RE}\\s+(\\d{1,2})(?:(?:st|nd|rd|th)\\b|\\b(?!\\s*(?:${UNIT_AFTER})))(?:,?\\s+(\\d{4})\\b)?`), (m, fut) => guessYear(monthIdx(m[1]), +m[2], m[3], fut)],
  [new RegExp(`(?<![$\\d.,])\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(january|february|march|april|june|july|august|september|october|november|december)\\b(?:,?\\s+(\\d{4})\\b)?`), (m, fut) => guessYear(monthIdx(m[2]), +m[1], m[3], fut)],
  [new RegExp(`\\b(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)${MON_RE}(?:,?\\s+(\\d{4})\\b)?`), (m, fut) => guessYear(monthIdx(m[2]), +m[1], m[3], fut)],
  [/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/, (m, fut) => guessYear(+m[1] - 1, +m[2], m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : null, fut)],
  [/\b(\d{1,2})-(\d{1,2})-(\d{4}|\d{2})\b/, (m, fut) => guessYear(+m[1] - 1, +m[2], m[3].length === 2 ? '20' + m[3] : m[3], fut)],
  [/\b(\d{1,3}|a)\s+(day|week)s?\s+ago\b/, m => addDays(today(), -(m[1] === 'a' ? 1 : +m[1]) * (m[2] === 'week' ? 7 : 1))],
  [/\blast night\b/, () => addDays(today(), -1)],
  [/\bon the (\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:contact|floor|street|st\b|ave))/, (m, fut) => {
    const t = today(), day = +m[1];
    let mon = t.getMonth();
    if (fut && day < t.getDate()) mon++; else if (!fut && day > t.getDate()) mon--;
    const d = new Date(t.getFullYear(), mon, day, 12);
    return d.getDate() === day ? d : null;
  }],
  [/\bday before yesterday\b/, () => addDays(today(), -2)],
  [/\btoday\b|\btonight\b|\bthis (?:morning|afternoon)\b/, () => today()],
  [/\byesterday\b/, () => addDays(today(), -1)],
  [/\btomorrow\b/, () => addDays(today(), 1)],
  [/\b(?:(last|next|this|on)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|tues|thurs|(?<=\b(?:last|next|this|on)\s+)(?:sun|mon|tue|wed|thu|thur|fri|sat))\b/, (m, fut) => {
    const t = today(), want = DAYS.findIndex(d => d.startsWith(m[2].slice(0, 3)));
    let diff = want - t.getDay();
    if (m[1] === 'next' || (fut && m[1] !== 'last')) { if (diff <= 0) diff += 7; }
    else { if (diff > 0) diff -= 7; if (diff === 0 && m[1] === 'last') diff = -7; }
    return addDays(t, diff);
  }],
];
function guessYear(mon, day, year, future) {
  if (mon < 0 || mon > 11) return null;
  const t = today();
  let d = new Date(year ? +year : t.getFullYear(), mon, day, 12);
  if (d.getMonth() !== mon) return null;             // e.g. Feb 30
  if (!year) {
    if (future && d < addDays(t, -1)) d.setFullYear(d.getFullYear() + 1);
    if (!future && d > addDays(t, 1)) d.setFullYear(d.getFullYear() - 1);
  }
  return d;
}
function findDay(text, future) {
  let best = null;
  for (const [re, fn] of ONE_DAY) {
    const m = re.exec(text);
    if (m && (!best || m.index < best.m.index)) { const d = fn(m, future); if (d) best = { m, d }; }
  }
  return best && { index: best.m.index, len: best.m[0].length, date: iso(best.d) };
}

// Returns { range: {from,to}|null, rest: text with the date words blanked out }
function extractDates(text, future) {
  const t = today(), y = t.getFullYear(), mo = t.getMonth();
  const D = (a, b) => ({ from: iso(a), to: iso(b) });
  const monday = addDays(t, -((t.getDay() + 6) % 7));
  const cut = m => text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length);
  const monthsBack = n => new Date(y, mo - n, Math.min(t.getDate(), new Date(y, mo - n + 1, 0).getDate()), 12);
  const quarter = back => { const q = Math.floor(mo / 3) * 3 - back * 3; return D(new Date(y, q, 1, 12), back ? new Date(y, q + 3, 0, 12) : t); };
  const PERIODS = [
    // "march 1-15", "march 1 to 15"
    [new RegExp(`\\b${MON_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|to\\b|through\\b|thru\\b)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?:${UNIT_AFTER}|[/-]))(?:,?\\s+(\\d{4})\\b)?`), m => {
      const a = guessYear(monthIdx(m[1]), +m[2], m[4]), b = a && guessYear(monthIdx(m[1]), +m[3], String(a.getFullYear()));
      return a && b && a <= b ? D(a, b) : null;
    }],
    [new RegExp(`\\b(?:(?:in|for|during|of)\\s+)?${MON_RE}\\s+(20\\d\\d)\\b`), m => D(new Date(+m[2], monthIdx(m[1]), 1, 12), new Date(+m[2], monthIdx(m[1]) + 1, 0, 12))],
    [/\b(?:in|during)\s+(20\d\d)\b(?!\s*(?:dollars?|miles?))/, m => D(new Date(+m[1], 0, 1, 12), new Date(+m[1], 11, 31, 12))],
    [/\bsince last week\b/, () => D(addDays(monday, -7), t)],
    [/\bsince last month\b/, () => D(new Date(y, mo - 1, 1, 12), t)],
    [/\bsince last year\b/, () => D(new Date(y - 1, 0, 1, 12), t)],
    [/\bnext week\b/, () => D(addDays(monday, 7), addDays(monday, 13))],
    [/\bnext month\b/, () => D(new Date(y, mo + 1, 1, 12), new Date(y, mo + 2, 0, 12))],
    [/\bthis quarter\b/, () => quarter(0)],
    [/\b(?:last|previous) quarter\b/, () => quarter(1)],
    [/\b(?:past|last|previous)\s+(\d{1,3})\s+(day|week|month)s?\b/, m => { const n = +m[1]; return D(m[2] === 'month' ? monthsBack(n) : addDays(t, -(m[2] === 'week' ? n * 7 : n) + 1), t); }],
    [/\bpast week\b/, () => D(addDays(t, -6), t)],
    [/\bpast month\b/, () => D(addDays(t, -29), t)],
    [/\b(?:last|previous) week(?:'s)?\b/, () => D(addDays(monday, -7), addDays(monday, -1))],
    [/\bthis week(?:'s)?\b/, () => D(monday, t)],
    [/\b(?:last|previous) month(?:'s)?\b/, () => D(new Date(y, mo - 1, 1, 12), new Date(y, mo, 0, 12))],
    [/\bthis month(?:'s)?\b|\bmonth to date\b/, () => D(new Date(y, mo, 1, 12), t)],
    [/\b(?:last|previous) year(?:'s)?\b/, () => D(new Date(y - 1, 0, 1, 12), new Date(y - 1, 11, 31, 12))],
    [/\bthis year(?:'s)?\b|\byear to date\b|\bytd\b/, () => D(new Date(y, 0, 1, 12), t)],
  ];
  for (const [re, fn] of PERIODS) { const m = re.exec(text); const range = m && fn(m); if (range) return { range, rest: cut(m) }; }

  const first = findDay(text, future);
  if (first) {
    let rest = text.slice(0, first.index) + ' @d1 ' + text.slice(first.index + first.len);
    const second = findDay(rest, future);
    if (second) {
      rest = rest.slice(0, second.index) + ' ' + rest.slice(second.index + second.len);
      const [a, b] = [first.date, second.date].sort();
      return { range: { from: a, to: b }, rest: rest.replace(/\b(between|from)\b|@d1/g, ' ') };
    }
    if (/\bsince\s+@d1/.test(rest)) return { range: { from: first.date, to: iso(t) }, rest: rest.replace(/\bsince\s+@d1/, ' ') };
    return { range: { from: first.date, to: first.date }, rest: rest.replace(/@d1/, ' ') };
  }
  const mm = new RegExp(`\\b(?:in|for|during|of|since)\\s+${MON_RE}(?:\\s+(\\d{4}))?(?![a-z])`).exec(text);
  if (mm) {
    const i = monthIdx(mm[1]); const yr = mm[2] ? +mm[2] : (i > mo ? y - 1 : y);
    const end = /^since/.test(mm[0]) ? t : new Date(yr, i + 1, 0, 12);
    return { range: D(new Date(yr, i, 1, 12), end), rest: cut(mm) };
  }
  return { range: null, rest: text };
}

// ═══════════════════════════ reading names ═══════════════════════════
const NAME_NOISE = new Set(['the', 'and', 'estate', 'sale', 'sales', 'family', 'trust', 'of', 'house', 'home', 'job', 'lead', 'client', 'new', 'mr', 'mrs', 'ms']);
function editDistance1(a, b) {                       // true when one typo apart
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, miss = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++miss > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return miss + (a.length - i) + (b.length - j) <= 1;
}
const nameTokens = s => String(s || '').toLowerCase().replace(/['’]s\b/g, '').split(/[^a-z0-9]+/).filter(w => w.length > 1 && !NAME_NOISE.has(w));

function nameScore(label, words, initials = []) {
  const toks = nameTokens(label);
  if (!toks.length) return { score: 0, hits: [] };
  const hits = []; let score = 0;
  toks.forEach(tok => {
    const w = words.find(w => w === tok) || (tok.length >= 5 ? words.find(w => w.length >= 4 && editDistance1(w, tok)) : null);
    if (w) { hits.push(w); score += w === tok ? 2 : 1.4; }
  });
  if (hits.length === toks.length) score += 2;       // whole name given
  else if (hits.length && toks.some(t => !hits.includes(t) && initials.includes(t[0]))) score += .6;   // "Pat S"
  return { score, hits, fuzzy: !toks.some(t => words.includes(t)) };   // fuzzy: only a near-miss spelling matched
}
// Best matches among clients, leads and employees. Ties are returned together so we can ask.
function findPeople(text) {
  const words = nameTokens(text);
  const initials = text.toLowerCase().split(/[^a-z0-9']+/).filter(w => /^[b-hj-z]$/.test(w));
  const rank = (list, labels) => {
    const scored = list.map(o => {
      const best = labels(o).map(l => nameScore(l, words, initials)).sort((a, b) => b.score - a.score)[0];
      return { o, score: best.score, hits: best.hits, fuzzy: best.fuzzy };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    return scored.filter(x => x.score === scored[0].score);
  };
  const num = /(?:\bclient\s*#?|#)\s*(\d{1,4})\b/.exec(text);
  let clients = num ? S.clients.filter(c => +c.num === +num[1]).map(o => ({ o, score: 9, hits: [] })) : [];
  if (!num) clients = rank(S.clients, c => [c.name, c.contact, c.contact2, c.contact3]);   // an unknown number is never guessed from names
  return {
    clients,
    leads: rank((S.leads || []).filter(l => l.status !== 'converted'), l => [l.name]),
    employees: rank(S.employees, e => [e.name]),
  };
}

// ═══════════════════════════ reading a message ═══════════════════════════
const num = s => parseFloat(String(s).replace(/,/g, '')) * (/(k|grand|thousand)$/i.test(s) ? 1000 : /(m|million)$/i.test(s) ? 1e6 : 1);
const ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENW = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const WORD_NUM = new RegExp(`\\b(?:(${TENW.join('|')})(?:[\\s-](${ONES.slice(0, 9).join('|')}))?|(${ONES.join('|')}))(?=(?:\\s+and\\s+a\\s+half)?\\s+(?:hours?|hrs?|miles?|days?|weeks?|months?)\\b)`, 'g');
// "twenty five hours" → "25 hours", "2 1/2 hours" → "2.5 hours", "half an hour" → "0.5 hour"
const tidyNumbers = t => t
  .replace(WORD_NUM, (m, ten, unit, one) => String(one ? ONES.indexOf(one) + 1 : (TENW.indexOf(ten) + 2) * 10 + (unit ? ONES.indexOf(unit) + 1 : 0)))
  .replace(/\ban hour and a half\b/g, '1.5 hours')
  .replace(/\b(\d+)\s+(?:and\s+a\s+half|1\/2)(?=\s*(?:hours?|hrs?|miles?)\b)/g, '$1.5')
  .replace(/(?<![\d/])\b(?:a\s+)?(?:half|1\/2)\s+(?:an?\s+)?(?=(?:hour|hr|mile)s?\b)/g, '0.5 ');

function parse(raw) {
  const p = { raw: raw.trim() };
  let t = ' ' + p.raw.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"') + ' ';
  t = tidyNumbers(t);

  const take = (re, fn) => { const m = re.exec(t); if (m) { fn(m); t = t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length); } };
  take(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/, m => { const o = new RegExp(m[0].replace(/[.+]/g, '\\$&'), 'i').exec(p.raw); p.email = o ? o[0] : m[0]; });
  take(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s*-?\s*|\b\d{3}(?:\s*[.-]\s*|\s)?)\d{3}(?:\s*[.-]\s*|\s)?\d{4}\b|\b\d{3}-\d{4}\b/, m => {
    const d = m[0].replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    p.phone = d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : `${d.slice(0, 3)}-${d.slice(3)}`;
  });
  const future = /\b(task|remind|reminder|to-?do|due|follow up)\b/.test(t);
  const dates = extractDates(t, future); p.range = dates.range; t = dates.rest;
  // Wording that changes how much or when, which would otherwise be read as something else
  if (/\b\d+\s*(?:minutes?|mins?)\b|\beach way\b|\bround trip\b|\bodometer\b|\b\d{4,}\s*(?:to\b|-)\s*\d{4,}\b|(?<![\d$-])\b\d{1,2}(?::\d\d)?\s*(?:[ap]\.?m\.?)?\s*(?:-|–|to\b|until\b|till\b)\s*\d{1,2}(?::\d\d)?\s*(?:[ap]\.?m\b\.?)?(?![\d-])/.test(t))
    p.unclear = 'Please give me one total number, like "8 hours" or "42 miles". I don\'t work out time ranges, minutes, odometer readings or round trips.';
  if (/\bthe \d{1,2}(?:st|nd|rd|th)\b(?!\s+contact)|\bago\b|\b\d{1,2}(?:st|nd|rd|th) of\b/.test(t)) p.badDate = 'I\'m not sure which date you mean. Say it like "December 15".';
  take(/(\d+(?:\.\d+)?)\s*(?:%|percent\b)/, m => p.percent = +m[1]);
  take(/((?:\d[\d,]*(?:\.\d+)?|\.\d+)k?)\s*(?:mi\b|miles?\b)/, m => p.miles = num(m[1]));
  take(/(\d+(?:\.\d+)?|\.\d+)\s*(?:h\b|hr\b|hrs\b|hours?\b)/, m => p.hours = +m[1]);
  take(/\$\s?((?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:\s*(?:k|m|grand|thousand|million)\b)?)|\b(\d[\d,]*(?:\.\d+)?(?:\s*(?:k|grand|thousand))?)\s*(?:dollars?|bucks)\b|\b(\d[\d,]*(?:\.\d+)?\s*grand)\b/, m => p.amount = num(m[1] || m[2] || m[3]));
  take(/(?:\bclient\s*#?|#)\s*\d{1,4}\b/, () => {});
  const bare = t.match(/(?<![a-z0-9#.])(?:\d[\d,]*(?:\.\d+)?|\.\d+)k?(?![a-z0-9])/);
  if (bare) p.bare = num(bare[0]);

  p.text = t;                                        // what's left, for keyword matching
  p.people = findPeople(p.raw.toLowerCase());
  // Keywords are matched with the names removed, so a client called "Miles" or "Sales" doesn't confuse it
  const used = new Set([...p.people.clients, ...p.people.leads, ...p.people.employees].flatMap(x => x.hits));
  p.kw = ' ' + t.replace(/[’']s\b/g, '').split(/(\W+)/).map(w => used.has(w) ? ' ' : w).join('').replace(/\s+/g, ' ').trim() + ' ';
  return p;
}

// ═══════════════════════════ answer shapes ═══════════════════════════
const say = text => ({ text });
const table = (text, columns, rows, foot, note) => ({ text, table: { columns, rows, foot }, note });
const ask = (text, choices) => ({ text, choices });
const need = (slot, question, choices) => { const e = new Error(question); e.need = slot; e.choices = choices; return e; };
const stop = (message, action) => { const e = new Error(message); e.stop = true; e.action = action; return e; };

// Pick exactly one record, or ask which one
function pick(p, slots, kind, question) {
  if (slots[kind]) return slots[kind];
  const found = p.people[kind + 's'];
  const label = { client: clientName, lead: leadName, employee: e => e.name }[kind];
  if (found.length === 1 && !found[0].fuzzy) return (slots[kind] = found[0].o);
  if (found.length === 1) throw need(kind, `Did you mean ${label(found[0].o)}?`, [{ label: `Yes, ${label(found[0].o)}`, set: { [kind]: found[0].o } }]);
  if (found.length > 1) throw need(kind, `I found more than one match. Which ${kind} do you mean?`,
    found.slice(0, 6).map(x => ({ label: label(x.o) + (kind === 'client' ? ` (#${x.o.num})` : ''), set: { [kind]: x.o } })));
  throw need(kind, question);
}
const onlyOne = list => list.length === 1 && !list[0].fuzzy ? list[0].o : null;   // safe to link without asking
const goClient = c => ({ label: `Open ${clientName(c)}`, run: () => { hide(); openClient(c.id); } });
const goLead = l => ({ label: `Open ${leadName(l)}`, run: () => { hide(); openLead(l.id); } });
const goView = (v, label) => ({ label, run: () => { hide(); nav(v); } });

// ═══════════════════════════ questions (read only) ═══════════════════════════
async function refreshLeads() { S.leads = await DB.loadLeads(); }

function qLeads(p) {
  const all = /\b(all|inactive|every)\b/.test(p.kw), inactive = /\binactive\b/.test(p.kw);
  const list = (S.leads || []).filter(l => l.status !== 'converted' && (inactive ? !l.active : all || l.active)).sort((a, b) => b.id - a.id);
  const word = inactive ? 'inactive' : all ? '' : 'active';
  if (!list.length) return { text: `You have no ${word} leads right now.`, action: goView('leads', 'Open Leads') };
  return { ...table(`You have ${list.length} ${word} lead${list.length === 1 ? '' : 's'}.`, ['Name', 'Phone', 'Address', 'Next task'],
    list.map(l => [leadName(l), l.phone, l.address, l.nextTask])), action: goView('leads', 'Open Leads') };
}

const STATUS_WORDS = { agreement: /\bagreements?\b/, active: /\bactive\b/, invoiced: /\binvoiced\b/, consignment: /\b(in|on) consignment\b|\bconsignment (clients|jobs)\b/, check_sent: /\bcheck sent\b/, closed: /\bclosed\b/ };
function qClients(p) {
  if (/\b(upcoming|coming up|scheduled|future|on the books)\b/.test(p.kw)) {
    const now = iso(today());
    const next = S.clients.filter(c => c.startDate > now && c.status !== 'closed').sort((a, b) => a.startDate.localeCompare(b.startDate));
    if (!next.length) return { text: 'You have no upcoming jobs: no client has a start date after today.', action: goView('clients', 'Open Clients') };
    return { ...table(`You have ${next.length} upcoming job${next.length === 1 ? '' : 's'}.`, ['Starts', '#', 'Client', 'Status'],
      next.map(c => [dLabel(c.startDate), c.num, clientName(c), stLbl(c.status)])), action: goView('clients', 'Open Clients') };
  }
  const st = Object.keys(STATUS_WORDS).find(k => STATUS_WORDS[k].test(p.kw));
  const list = S.clients.filter(c => !st || c.status === st).sort((a, b) => (a.num || '').localeCompare(b.num || ''));
  if (!list.length) return say(`No clients${st ? ` with status ${stLbl(st)}` : ''}.`);
  return { ...table(`${list.length} client${list.length === 1 ? '' : 's'}${st ? ` with status ${stLbl(st)}` : ''}.`,
    ['#', 'Name', 'Status', 'Started', 'Owed'], list.map(c => [c.num, clientName(c), stLbl(c.status), c.startDate, money(calcOwed(c))]),
    ['', 'Total', '', '', money(sum(list, c => Math.max(0, calcOwed(c))))]), action: goView('clients', 'Open Clients') };
}

function qClientInfo(p, slots) {
  if (!slots.client && !p.people.clients.length && p.people.leads.length) {
    const l = pick(p, slots, 'lead', 'Which lead?');
    return { ...table(`${leadName(l)} is ${l.active ? 'an active' : 'an inactive'} lead.`, ['Field', 'Value'],
      [['Phone', l.phone], ['Email', l.email], ['Address', l.address], ['Next task', l.nextTask], ['Notes', l.notes]].filter(r => r[1])), action: goLead(l) };
  }
  const c = pick(p, slots, 'client', 'Which client?');
  const kw = p.kw;
  const contacts = [[c.contact, c.phone, c.email], [c.contact2, c.phone2, c.email2], [c.contact3, c.phone3, c.email3]];
  const one = (label, v) => ({ text: v ? `${clientName(c)}'s ${label} is ${v}.` : `${clientName(c)} has no ${label} on file.`, action: goClient(c) });
  if (/\b(phone|number|call)\b/.test(kw)) return one('phone number', contacts.filter(x => x[1]).map(x => x[0] ? `${x[1]} (${x[0]})` : x[1]).join(', '));
  if (/\be-?mail\b/.test(kw)) return one('email', contacts.filter(x => x[2]).map(x => x[2]).join(', '));
  if (/\baddress\b|\bwhere (is|does)\b/.test(kw)) return one('address', c.address);
  if (/\b(garage|keybox|key|entry|code)\b/.test(kw)) return one('entry details', c.entryDetails);
  if (/\b(owe|owes|owed|balance|outstanding)\b/.test(kw)) {
    const o = calcOwed(c);
    return { text: o > 0.005 ? `${clientName(c)} owes ${money(o)}.` : o < -0.005 ? `${clientName(c)} has a ${money(-o)} credit.` : `${clientName(c)} is paid up.`, action: goClient(c) };
  }
  if (/\bprofit\b/.test(kw)) return { text: `Current profit on ${clientName(c)} is ${money(calcProfit(c))}.`, action: goClient(c) };
  const rows = [['Status', stLbl(c.status)], ['Started', c.startDate], ['Address', c.address], ['Contact', c.contact], ['Phone', c.phone], ['Email', c.email],
    ['Flat rate', money(c.flatRate)], ['Client total', money(calcClientTotal(c))], ['Still owed', money(calcOwed(c))], ['Profit so far', money(calcProfit(c))], ['Notes', c.notes]];
  return { ...table(`Here is where ${clientName(c)} (#${c.num}) stands.`, ['', ''], rows.filter(r => r[1])), action: goClient(c) };
}

function qOwed() {
  const list = S.clients.map(c => [c, calcOwed(c)]).filter(x => x[1] > 0.005).sort((a, b) => b[1] - a[1]);
  if (!list.length) return say('Nobody owes you anything right now.');
  return table(`${list.length} client${list.length === 1 ? ' owes' : 's owe'} you ${money(sum(list, x => x[1]))} in total.`,
    ['#', 'Client', 'Status', 'Owed'], list.map(([c, o]) => [c.num, clientName(c), stLbl(c.status), money(o)]), ['', 'Total', '', money(sum(list, x => x[1]))]);
}

// Hours and pay, figured the same way as the app's employee page (regular hours × rate; consignment hours shown apart)
async function laborData(range, only) {
  const rows = await DB.loadLaborDays(); if (rows) _lbDays = rows;
  const out = [];
  for (const e of S.employees) {
    if (only && e.id !== only.id) continue;
    const snap = e.isOwner ? 'kevin' : String(e.id);
    let reg = 0, cons = 0, pay = 0, unrated = 0; const jobs = [];
    const add = (job, hrs, rate) => { reg += hrs; if (e.isOwner) return; if (rate) pay += hrs * rate; else unrated += hrs; jobs.push({ job, hrs, rate }); };
    for (const c of S.clients) {
      const slot = (c.laborEmployees || []).find(s => String(s.snapId) === snap);
      let h1 = 0, h2 = 0;
      Object.entries(c.laborHours?.[snap] || {}).forEach(([d, v]) => {
        if (!inRange(d, range)) return;
        h1 += +(v?.reg ?? v ?? 0); h2 += +(v?.cons ?? 0);
      });
      cons += h2;
      if (h1) add(clientName(c), h1, slot?.rate ?? e.rate ?? null);
    }
    (_lbDays || []).filter(x => String(x.employeeId) === snap && inRange(x.date, range)).forEach(x => {
      const split = _lbSplit(x);
      if (split.general > 0) add('General', split.general, e.rate ?? null);
      // Hours on archived jobs aren't in S.clients, but they still have to be paid
      const allocs = x.status === 'submitted' && x.submittedAllocations.length ? x.submittedAllocations : x.allocations;
      allocs.filter(a => a.hours > 0 && !S.clients.some(c => String(c.id) === String(a.clientId))).forEach(a => add('Archived job', a.hours, e.rate ?? null));
    });
    if (reg || cons) out.push({ e, reg, cons, pay, unrated, jobs });
  }
  return { out, draftCount: (_lbDays || []).filter(x => x.status !== 'submitted' && inRange(x.date, range)).length, logOk: !!rows };
}
const laborNote = d => [d.draftCount ? `${d.draftCount} labor day(s) in this range are still unsubmitted drafts on the phone and may not be counted.` : '',
  d.logOk ? '' : 'The daily labor log could not be loaded, so General hours may be missing.',
  d.out.some(x => x.unrated) ? 'Some hours have no pay rate set and are not in the pay total.' : ''].filter(Boolean).join(' ');

async function qPayroll(p, slots) {
  const t = today(), monday = addDays(t, -((t.getDay() + 6) % 7));
  const range = p.range || { from: iso(addDays(monday, -7)), to: iso(addDays(monday, -1)) };
  const who = slots.employee || (p.people.employees.length === 1 ? p.people.employees[0].o : null);
  const d = await laborData(range, who);
  const staff = d.out.filter(x => !x.e.isOwner);
  if (!staff.length) return say(`No employee hours logged for ${rangeLabel(range)}.`);
  const hasCons = staff.some(x => x.cons);
  const rates = x => [...new Set(x.jobs.map(j => j.rate).filter(Boolean))].map(r => '$' + r).join(', ') || '—';
  const res = table(`Payroll for ${rangeLabel(range)}${p.range ? '' : ' (last week, Monday to Sunday)'}: ${money(sum(staff, x => x.pay))} for ${r2(sum(staff, x => x.reg))} hours.`,
    ['Employee', 'Hours', 'Rate', ...(hasCons ? ['Consign. hrs'] : []), 'Pay'],
    staff.map(x => [x.e.name, r2(x.reg), rates(x), ...(hasCons ? [r2(x.cons)] : []), money(x.pay)]),
    ['Total', r2(sum(staff, x => x.reg)), '', ...(hasCons ? [r2(sum(staff, x => x.cons))] : []), money(sum(staff, x => x.pay))],
    [hasCons ? 'Pay covers regular hours only, matching the app\'s employee page; consignment hours are listed separately.' : '', laborNote(d)].filter(Boolean).join(' '));
  res.copy = true; res.action = goView('labor', 'Open Labor');
  return res;
}

async function qHours(p, slots) {
  const who = slots.employee || (p.people.employees.length === 1 ? p.people.employees[0].o : null);
  const d = await laborData(p.range, who);
  const job = p.people.clients.length === 1 && !who ? p.people.clients[0].o : null;
  if (job) {
    const rows = d.out.map(x => [x.e.name, r2(sum(x.jobs.filter(j => j.job === clientName(job)), j => j.hrs))]).filter(r => r[1]);
    // Kevin has no pay rate, so his hours are counted directly
    const kev = sum(Object.entries(job.laborHours?.kevin || {}).filter(([dt]) => inRange(dt, p.range)), ([, v]) => +(v?.reg ?? v ?? 0));
    if (kev) rows.push(['Kevin', r2(kev)]);
    if (!rows.length) return say(`No hours on ${clientName(job)} for ${rangeLabel(p.range)}.`);
    return { ...table(`${r2(sum(rows, r => r[1]))} hours on ${clientName(job)}, ${rangeLabel(p.range)}.`, ['Person', 'Hours'], rows), action: goClient(job) };
  }
  if (!d.out.length) return say(`No hours logged${who ? ` for ${who.name}` : ''}, ${rangeLabel(p.range)}.`);
  if (who) {
    const x = d.out[0];
    const res = table(`${who.name}: ${r2(x.reg)} hours, ${rangeLabel(p.range)}${x.pay ? ` (${money(x.pay)} pay)` : ''}.`,
      x.jobs.length ? ['Job', 'Hours'] : ['', ''], x.jobs.map(j => [j.job, r2(j.hrs)]), null, laborNote(d));
    if (!x.jobs.length) delete res.table;
    return res;
  }
  return table(`${r2(sum(d.out, x => x.reg))} total hours, ${rangeLabel(p.range)}.`, ['Person', 'Hours', 'Consign. hrs'],
    d.out.map(x => [x.e.name, r2(x.reg), r2(x.cons)]), ['Total', r2(sum(d.out, x => x.reg)), r2(sum(d.out, x => x.cons))], laborNote(d));
}

async function qMileage(p, slots) {
  const rows = await DB.loadMileageDays(); if (rows) _mlDays = rows;
  const range = p.range;
  const job = slots.client || (p.people.clients.length === 1 ? p.people.clients[0].o : null);
  const byDate = {};                                 // date → { jobs:{name:miles}, general }
  const day = d => byDate[d] || (byDate[d] = { jobs: {}, general: 0 });
  S.clients.forEach(c => { if (job && c !== job) return; Object.entries(c.mileageMiles || {}).forEach(([d, m]) => { if (+m > 0 && inRange(d, range)) day(d).jobs[clientName(c)] = +m; }); });
  if (!job) (_mlDays || []).forEach(x => {
    if (!inRange(x.date, range) || x.status !== 'submitted') return;
    const s = _mlSplit(x); if (s.general > 0) day(x.date).general = s.general;
    s.jobs.filter(j => j.name === 'Archived job').forEach(j => day(x.date).jobs['Archived job'] = j.miles);
  });
  const rateOf = name => { const c = S.clients.find(c => clientName(c) === name); return c ? _mlRate(c) : (S.settings?.mileageRate ?? 0.67); };
  let value = 0; const byJob = {};
  Object.values(byDate).forEach(v => [...Object.entries(v.jobs), ...(v.general ? [['General', v.general]] : [])].forEach(([n, m]) => {
    value += m * rateOf(n); byJob[n] = r2((byJob[n] || 0) + m);
  }));
  const list = Object.keys(byDate).sort().map(d => {
    const v = byDate[d];
    return [dLabel(d), [...Object.entries(v.jobs).map(([n, m]) => `${n} ${m}`), ...(v.general ? [`General ${v.general}`] : [])].join(', '), r2(sum(Object.values(v.jobs), m => m) + v.general)];
  });
  const total = r2(sum(list, r => r[2]));
  if (!list.length) return say(`No miles logged${job ? ` on ${clientName(job)}` : ''}, ${rangeLabel(range)}.`);
  const headline = `${total.toLocaleString('en-US')} miles${job ? ` on ${clientName(job)}` : ''}, ${rangeLabel(range)}, worth ${money(value)} at your mileage rate.`;
  const perJob = !job && list.length > 14 && !/\b(by|each|per|every) (date|day)\b|\bdaily\b/.test(p.kw);
  return { ...(perJob
    ? table(headline, ['Job', 'Miles'], Object.entries(byJob).sort((a, b) => b[1] - a[1]), ['Total', total])
    : table(headline, ['Date', 'Where', 'Miles'], list, ['Total', '', total])), action: goView('mileageLog', 'Open Mileage') };
}

// Cash actually received / paid in a date range
function qMoney(p) {
  const range = p.range;
  const got = x => ['received', 'deposited', 'in_hand'].includes(x.status) && inRange(x.date, range);
  const sent = x => ['written', 'cleared'].includes(x.status) && inRange(x.date, range);
  const dp = sum(S.clients.flatMap(c => c.dpChecks || []).filter(got), _pmtPaid);
  const inv = sum((S.invoices || []).flatMap(i => i.checks || []).filter(got), _pmtPaid);
  const manual = S.accounts?.manualEntries || [];
  const otherIn = sum(manual.filter(e => e.dir === 'in' && got(e)), e => e.amount);
  const stmt = sum(S.clients.flatMap(c => (c.statements || []).flatMap(s => s.checks || [])).filter(sent), x => x.amount);
  const otherOut = sum(manual.filter(e => e.dir === 'out' && sent(e)), e => e.amount);
  const note = 'This is money that actually moved, by payment date. It is not profit: labor and mileage are not subtracted, and archived clients are not included.';
  if (/\b(spent|spend|expenses?|paid out|pay out|went out)\b|\b(did|do|have) (we|i) (pay|paid)\b|\b(we|i) paid\b/.test(p.kw) && !/\b(got|been|get) paid\b/.test(p.kw)) {
    return table(`You paid out ${money(stmt + otherOut)}, ${rangeLabel(range)}.`, ['Money out', 'Amount'],
      [['Checks to clients (statements)', money(stmt)], ['Other expense entries', money(otherOut)]], ['Total', money(stmt + otherOut)], 'Employee payroll is separate. Ask for payroll to see it.');
  }
  return table(`You took in ${money(dp + inv + otherIn)}, ${rangeLabel(range)}.`, ['Money in', 'Amount'],
    [['Down payments', money(dp)], ['Invoice payments', money(inv)], ['Other income entries', money(otherIn)]], ['Total', money(dp + inv + otherIn)], note);
}

function qProfit(p, slots) {
  const c = slots.client || (p.people.clients.length === 1 ? p.people.clients[0].o : null);
  if (c) return { text: `Current profit on ${clientName(c)} is ${money(calcProfit(c))}.`, action: goClient(c) };
  const list = S.clients.filter(c => inRange(c.startDate, p.range)).map(c => [c, calcProfit(c)]).sort((a, b) => b[1] - a[1]);
  if (!list.length) return say(`No jobs started ${rangeLabel(p.range)}.`);
  return table(`Total profit is ${money(sum(list, x => x[1]))} across ${list.length} job(s)${p.range ? ` that started ${rangeLabel(p.range)}` : ''}.`,
    ['#', 'Client', 'Profit'], list.map(([c, v]) => [c.num, clientName(c), money(v)]), ['', 'Total', money(sum(list, x => x[1]))]);
}

function qSales(p, slots) {
  const only = slots.client || (p.people.clients.length === 1 ? p.people.clients[0].o : null);
  const rows = [];
  (only ? [only] : S.clients).forEach(c => {
    (c.sales || []).forEach(s => inRange(s.date, p.range) && rows.push([s.date, clientName(c), s.name || 'Sale', 'Outsourced', s.gross || 0]));
    (c.privateSales || []).forEach(s => inRange(s.date, p.range) && rows.push([s.date, clientName(c), s.itemName || s.name || 'Item', 'Private', s.price || 0]));
  });
  rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  if (!rows.length) return say(`No consignment sales${only ? ` for ${clientName(only)}` : ''}, ${rangeLabel(p.range)}.`);
  const total = sum(rows, r => r[4]);
  return { ...table(`${rows.length} sale(s) totaling ${money(total)}${only ? ` for ${clientName(only)}` : ''}, ${rangeLabel(p.range)}.`,
    ['Date', 'Client', 'Sale', 'Type', 'Gross'], rows.map(r => [...r.slice(0, 4), money(r[4])]), ['Total', '', '', '', money(total)]), action: only ? goClient(only) : null };
}

async function qTasks(p) {
  await refreshLeads();
  const open = S.tasks.filter(t => !t.done).map(t => {
    const list = (S.taskLists || []).find(l => String(l.id) === String(t.listId));
    return [t.text, list ? list.name : 'General', t.due || ''];
  });
  _ldTaskRows().forEach(l => open.push([l.nextTask, 'Lead: ' + leadName(l), '']));
  const rows = p.range ? open.filter(r => inRange(r[2], p.range)) : open;
  if (!rows.length) return say(p.range ? `Nothing due ${rangeLabel(p.range)}.` : 'No open tasks.');
  return { ...table(`${rows.length} open task(s).`, ['Task', 'List', 'Due'], rows.sort((a, b) => (a[2] || '9999').localeCompare(b[2] || '9999'))), action: goView('tasks', 'Open Tasks') };
}

function qInvoices(p, slots) {
  const only = slots.client || (p.people.clients.length === 1 ? p.people.clients[0].o : null);
  const unpaid = /\b(unpaid|outstanding|open|due|overdue)\b|\bnot (been )?paid\b|\b(hasn't|haven't|has not|have not) (been )?paid\b/.test(p.kw);
  const rows = (S.invoices || []).filter(i => (!only || i.clientId === only.id) && (!unpaid || i.status !== 'paid'))
    .map(i => { const c = S.clients.find(c => c.id === i.clientId); return [i.num, c ? clientName(c) : 'Archived', i.date || '', i.status, i.total || 0, calcInvOutstanding(i)]; })
    .filter(r => inRange(r[2], p.range));
  if (!rows.length) return say(`No ${unpaid ? 'unpaid ' : ''}invoices${only ? ` for ${clientName(only)}` : ''}.`);
  return { ...table(`${rows.length} ${unpaid ? 'unpaid ' : ''}invoice(s).`, ['Invoice', 'Client', 'Date', 'Status', 'Total', 'Balance'],
    rows.map(r => [...r.slice(0, 4), money(r[4]), money(r[5])]), ['Total', '', '', '', money(sum(rows, r => r[4])), money(sum(rows, r => r[5]))]), action: goView('invoices', 'Open Invoices') };
}

const PAGES = [['dashboard', /\bdash(board)?\b|\bhome page\b/], ['clients', /\bclients?\b/], ['leads', /\bleads?\b/], ['labor', /\blabor\b|\bemployees?\b/], ['mileageLog', /\bmileage\b|\bmiles\b/],
  ['tasks', /\btasks?\b/], ['invoices', /\binvoices?\b/], ['accounts', /\baccounts?\b/], ['analytics', /\banalytics\b/], ['settings', /\bsettings\b/]];
function qOpen(p, slots) {
  if (p.people.clients.length) { const c = pick(p, slots, 'client'); hide(); openClient(c.id); return say(`Opened ${clientName(c)}.`); }
  if (p.people.leads.length) { const l = pick(p, slots, 'lead'); hide(); openLead(l.id); return say(`Opened ${leadName(l)}.`); }
  const pg = PAGES.find(x => x[1].test(p.kw));
  hide(); if (pg) nav(pg[0]);
  return say('Opened the full app.');
}

// ═══════════════════════════ changes (every one is confirmed) ═══════════════════════════
// Each returns a plan: { question, rows:[[label, before, after]], warn, commit() }.
// commit() saves, reads the record back, and throws if it did not stick.
const stamp = () => ({ nextCN: S.nextCN, nextEmpId: S.nextEmpId, nextTaskId: S.nextTaskId });
async function verify(table, match, check) {
  const row = await DB.readRow(table, match);
  if (!row || (check && !check(row))) throw new Error('The database did not confirm the save. Please check the page before trying again.');
}
// Adding is the default; only clear wording overwrites what is already logged
const addMode = p => /\b(replace|overwrite|total of)\b/.test(p.kw) ? 'replace' : 'add';
const checkWording = (p, ...keys) => keys.forEach(k => { if (p[k]) throw stop(p[k]); });
const unknownJob = (p, slots) => { if (!slots.client && !p.people.clients.length && /\b(job|estate|house)\b/.test(p.kw)) throw stop('I couldn\'t find that job among your clients, so nothing was logged. Check the name and ask again.'); };

// Miles are logged per day and split between jobs; this builds the whole day so nothing already logged is lost
async function wMiles(p, slots) {
  checkWording(p, 'unclear', 'badDate');
  const miles = slots.miles ?? p.miles ?? (slots.asked === 'miles' ? p.bare : undefined) ?? p.bare;
  if (!(miles > 0)) { slots.asked = 'miles'; throw need('miles', 'How many miles? You can add the job too, like "42 for Smith".'); }
  slots.miles = miles;
  const date = (p.range || slots.range)?.from || iso(today());
  if (p.range && p.range.from !== p.range.to) throw stop('I can only log miles for one day at a time. Which day?');
  if (!slots.client && p.people.clients.length) pick(p, slots, 'client');
  unknownJob(p, slots);
  const job = slots.client || null;

  const rows = await DB.loadMileageDays();
  if (rows === null) throw stop('The mileage log could not be loaded, so nothing can be saved right now.');
  _mlDays = rows;
  const day = rows.find(x => x.date === date) || null;
  if (day?.tripActive) throw stop(`A trip is running on the phone for ${dLabel(date)}. Finish it there first.`);
  if (day && day.status !== 'submitted') throw stop(`${dLabel(date)} has an unsubmitted draft from the phone. Submit or delete it first so it isn't overwritten.`, goView('mileageLog', 'Open Mileage'));

  const jobs = new Map();                            // what is already on each job for that date
  (day?.submittedAllocations || []).forEach(a => jobs.set(String(a.clientId), a.miles));
  S.clients.forEach(c => { const m = c.mileageMiles?.[date]; if (m !== undefined && (+m > 0 || jobs.has(String(c.id)))) jobs.set(String(c.id), +m || 0); });
  const oldGeneral = day ? Math.max(0, r2(day.totalMiles - sum(day.submittedAllocations, a => a.miles))) : 0;
  const mode = addMode(p) === 'replace' ? 'replace' : (slots.mode || 'add');
  slots.mode = mode;
  const before = job ? (jobs.get(String(job.id)) || 0) : oldGeneral;
  const after = r2(mode === 'add' ? before + miles : miles);
  let general = oldGeneral;
  if (job) jobs.set(String(job.id), after); else general = after;
  const oldTotal = r2(sum([...jobs.values()], m => m) - (job ? after - before : 0) + oldGeneral);
  const total = r2(sum([...jobs.values()], m => m) + general);
  return {
    question: `Log ${miles} miles on ${dLabel(date)}${job ? ` for ${clientName(job)}` : ' as General'}?`,
    rows: [[job ? clientName(job) : 'General', `${before} mi`, `${after} mi`], ['Day total', `${oldTotal} mi`, `${total} mi`]],
    warn: [before && mode === 'add' ? `There are already ${before} mi here, so this adds to them. Say "replace" to overwrite instead.` : '',
      job ? '' : 'No job named, so these are General miles. Say "for <job name>" to change that.'].filter(Boolean).join(' '),
    action: goView('mileageLog', 'Open Mileage'),
    commit: async () => {
      mlNew(day ? date : null); ML.date = date; ML.total = String(total);
      ML.allocs = [...jobs].filter(([, m]) => m > 0).map(([clientId, m]) => ({ clientId, miles: m }));
      ML.purpose = day?.generalPurpose || '';
      if (day && total !== day.totalMiles) { ML.odoS = ''; ML.odoE = ''; }
      await window.mlSubmit();
      if (!ML.msg) throw new Error(ML.err || 'The mileage was not saved.');
      return `Saved. ${dLabel(date)} now shows ${total} miles.`;
    },
  };
}

async function wHours(p, slots) {
  checkWording(p, 'unclear', 'badDate');
  const hours = slots.hours ?? p.hours ?? p.bare;
  if (!(hours > 0)) throw need('hours', 'How many hours?');
  slots.hours = hours;
  if (/\bconsignment\b/.test(p.kw) || slots.cons) throw stop('Consignment hours are entered on the client\'s Labor section for now.', p.people.clients.length === 1 ? goClient(p.people.clients[0].o) : null);
  const emp = pick(p, slots, 'employee', 'Who worked those hours?');
  const date = (p.range || slots.range)?.from || iso(today());
  if (p.range && p.range.from !== p.range.to) throw stop('I can only log hours for one day at a time. Which day?');
  // An employee's surname alone ("Mike Jones") is not a job name
  if (!/\b(job|estate|house)\b/.test(p.kw)) {
    const staff = new Set(p.people.employees.flatMap(x => x.hits));
    p = { ...p, people: { ...p.people, clients: p.people.clients.filter(x => !x.hits.length || !x.hits.every(w => staff.has(w))) } };
  }
  if (!slots.client && p.people.clients.length) pick(p, slots, 'client');
  unknownJob(p, slots);
  const job = slots.client || null;
  const snap = emp.isOwner ? 'kevin' : String(emp.id);

  const rows = await DB.loadLaborDays();
  if (rows === null) throw stop('The labor log could not be loaded, so nothing can be saved right now.');
  _lbDays = rows;
  const day = rows.find(x => x.date === date && x.employeeId === snap) || null;
  if (day && day.status !== 'submitted') throw stop(`${emp.name} has an unsubmitted draft for ${dLabel(date)} from the phone. Submit or delete it first.`, goView('labor', 'Open Labor'));

  const jobs = new Map();
  (day?.submittedAllocations || []).forEach(a => jobs.set(String(a.clientId), a.hours));
  S.clients.forEach(c => { const v = c.laborHours?.[snap]?.[date]; if (v === undefined) return; const n = +(v?.reg ?? v ?? 0); if (n > 0 || jobs.has(String(c.id))) jobs.set(String(c.id), n); });
  const oldGeneral = day ? Math.max(0, r2(day.hours - sum(day.submittedAllocations, a => a.hours))) : 0;
  const mode = addMode(p) === 'replace' ? 'replace' : (slots.mode || 'add');
  slots.mode = mode;
  const before = job ? (jobs.get(String(job.id)) || 0) : oldGeneral;
  const after = r2(mode === 'add' ? before + hours : hours);
  let general = oldGeneral;
  if (job) jobs.set(String(job.id), after); else general = after;
  const total = r2(sum([...jobs.values()], x => x) + general);
  if (total > 24) throw stop(`That would put ${emp.name} at ${total} hours in one day.`);
  return {
    question: `Log ${hours} hours for ${emp.name} on ${dLabel(date)}${job ? ` on ${clientName(job)}` : ' as General'}?`,
    rows: [[job ? clientName(job) : 'General', `${before} hr`, `${after} hr`], ['Day total', `${r2(total - after + before)} hr`, `${total} hr`]],
    warn: [before && mode === 'add' ? `There are already ${before} hr here, so this adds to them. Say "replace" to overwrite instead.` : '',
      job ? '' : 'No job named, so these are General hours. Say "on <job name>" to change that.'].filter(Boolean).join(' '),
    action: goView('labor', 'Open Labor'),
    commit: async () => {
      lbNew(day ? date : null, snap); LB.date = date; LB.hours = String(total);
      LB.allocs = [...jobs].filter(([, n]) => n > 0).map(([clientId, n]) => ({ clientId, hours: n }));
      LB.purpose = day?.generalPurpose || '';
      await window.lbSubmit();
      if (!LB.msg) throw new Error(LB.err || 'The hours were not saved.');
      return `Saved. ${emp.name} now has ${total} hours on ${dLabel(date)}.`;
    },
  };
}

async function wSale(p, slots) {
  checkWording(p, 'badDate');
  const c = pick(p, slots, 'client', 'Which client is the consignment sale for?');
  const amount = slots.amount ?? p.amount ?? p.bare;
  if (!(amount > 0)) throw need('amount', `How much did it sell for? (${clientName(c)})`);
  slots.amount = amount;
  if (/\bprivate\b/.test(p.kw)) slots.private = true;
  const priv = !!slots.private;
  const quoted = /"([^"]+)"/.exec(p.raw) || /\b(?:item|called|named)\s*:?\s+([^,.$]+)/i.exec(p.raw);
  if (quoted) slots.label = quoted[1].trim();
  if (p.percent !== undefined) slots.percent = p.percent;
  if (p.range) slots.range = p.range;
  const date = slots.range?.from || iso(today());
  const pct = slots.percent ?? (c.consignmentType === 'buyout' && c.hasConsignment && priv ? 100 : 50);
  if (pct < 0 || pct > 100) throw stop('The percentage has to be between 0 and 100.');
  const buyout = c.hasConsignment && c.consignmentType === 'buyout';
  const label = slots.label || '';
  const list = priv ? (c.privateSales || []) : (c.sales || []);
  const dup = list.some(s => s.date === date && +(priv ? s.price : s.gross) === amount);
  return {
    question: `Add ${priv ? 'private' : 'outsourced'} consignment sale of ${money(amount)} for ${clientName(c)} on ${dLabel(date)}?`,
    rows: [['Sale amount', '', money(amount)], [buyout && !priv ? 'Kevin keeps' : 'Client share', '', `${pct}% (${money(amount * pct / 100)})`],
      [priv ? 'Item' : 'Sale name', '', label || '(blank)'], ['Date', '', dLabel(date)]],
    warn: [dup ? 'A sale with this same date and amount is already on this client. Check it isn\'t a duplicate.' : '',
      c.hasConsignment ? '' : 'This client is not set up for consignment yet.'].filter(Boolean).join(' '),
    hint: `To change something, just say it: "40%", "private"${label ? ', or a different name' : ', or a name like Antique desk'}.`,
    action: goClient(c),
    commit: async () => {
      const base = { id: gid(), name: priv ? '' : label, date, gross: amount, clientPct: pct, kevinSold: priv, kevinCommissionPct: 0, kevinCommission: 0 };
      if (priv) {
        const s = { ...base, itemName: label, price: amount, kevinBought: false };
        await DB.upsertSale(c.id, s); await verify('private_sales', { id: s.id });
        (c.privateSales = c.privateSales || []).push(s);
      } else {
        await DB.upsertOutsourcedSale(c.id, base); await verify('outsourced_sales', { id: base.id });
        (c.sales = c.sales || []).push(base);
      }
      return `Saved the ${money(amount)} sale for ${clientName(c)}.`;
    },
  };
}

// One-value changes on a client or lead
const FIELDS = {
  phone:   { label: 'phone number', kind: 'contact' },
  email:   { label: 'email', kind: 'contact' },
  address: { label: 'address', kind: 'text', col: 'address' },
  contact: { label: 'contact name', kind: 'contact' },
  entry:   { label: 'entry details', kind: 'text', col: 'entry_details', key: 'entryDetails' },
  flatRate:       { label: 'flat rate', kind: 'money', col: 'flat_rate' },
  consignmentFee: { label: 'consignment fee', kind: 'money', col: 'consignment_fee' },
  dumpsterEst:    { label: 'dumpster estimate', kind: 'money', col: 'dumpster_est' },
  dumpsterActual: { label: 'actual dumpster cost', kind: 'money', col: 'dumpster_actual' },
  consignmentRate:{ label: 'consignment hourly rate', kind: 'money', col: 'consignment_rate' },
};
// The value typed after "to", "is", "as" or a colon, keeping the original capital letters
const tailText = raw => { const m = /(?:\bto\b|\bis\b|\bas\b|:)\s+(.+?)\s*[.?!]?$/i.exec(raw); return m ? m[1].replace(/^"|"$/g, '') : null; };

async function wField(p, slots) {
  const key = slots.field, f = FIELDS[key];
  const useLead = !slots.client && (slots.lead || (!p.people.clients.length && p.people.leads.length));
  if (useLead && !['phone', 'email', 'address'].includes(key)) throw stop(`Leads don't have a ${f.label}.`);
  const rec = useLead ? pick(p, slots, 'lead', 'Which lead?') : pick(p, slots, 'client', `Whose ${f.label} is it?`);
  const slot = /\b(third|3rd)\b|contact 3/.test(p.kw) ? 3 : /\b(second|2nd|secondary)\b|contact 2/.test(p.kw) ? 2 : (slots.slot || 1);
  slots.slot = slot;
  let value = slots.value;
  if (key === 'phone') value = p.phone ?? value;
  else if (key === 'email') value = p.email ?? value;
  else if (f.kind === 'money') value = p.amount ?? p.bare ?? value;
  else value = (slots.asked === key ? p.raw : tailText(p.raw)) ?? value;
  if (value === undefined || value === null || value === '') { slots.asked = key; throw need(key, `What is the new ${f.label}?`); }
  slots.value = value;
  delete slots.asked;                                // a later "second contact" is not a new value
  const name = useLead ? leadName(rec) : clientName(rec);
  const prop = useLead ? key : (f.kind === 'contact' ? key + (slot > 1 ? slot : '') : (f.key || key));
  const col = useLead ? key : (f.kind === 'contact' ? prop : f.col);
  const show = v => f.kind === 'money' ? (v == null ? '(none)' : money(v)) : (v || '(blank)');
  const warn = [];
  if (!useLead && key.startsWith('dumpster') && !rec.hasDumpster) throw stop(`${name} has no dumpster on the agreement. Add it there first.`, goClient(rec));
  if (!useLead && key === 'consignmentFee' && !rec.hasConsFee) throw stop(`${name} has no consignment fee on the agreement. Add it there first.`, goClient(rec));
  if (rec[prop]) warn.push('This replaces what is there now.');
  if (key === 'entry' && !rec._hasEntryCol) throw stop('This database has no entry-details column.');
  const who = f.kind === 'contact' && !useLead ? (slot === 1 ? 'primary contact ' : slot === 2 ? 'second contact ' : 'third contact ') : '';
  return {
    question: `Set the ${who}${f.label} for ${name} to ${show(value)}?`,
    rows: [[who + f.label, show(rec[prop]), show(value)]], warn: warn.join(' '),
    action: useLead ? goLead(rec) : goClient(rec),
    commit: async () => {
      const old = rec[prop], oldFlag = rec['hasContact' + slot];
      rec[prop] = value;
      try {
        if (useLead) await DB.upsertLead(rec);
        else { if (f.kind === 'contact' && slot > 1) rec['hasContact' + slot] = true; await DB.upsertClient(rec); }
        await verify(useLead ? 'leads' : 'clients', { id: rec.id }, row => f.kind === 'money' ? +row[col] === +value : (row[col] || '') === value);
      } catch (e) { rec[prop] = old; if (!useLead && slot > 1) rec['hasContact' + slot] = oldFlag; throw e; }
      return `Saved. ${name}'s ${f.label} is now ${show(value)}.`;
    },
  };
}

async function wStatus(p, slots) {
  if (!slots.client && !p.people.clients.length && p.people.leads.length) {
    const l = pick(p, slots, 'lead', 'Which lead?');
    const active = !/\binactive\b|\bdeactivate\b|\bdead\b/.test(p.kw);
    return {
      question: `Mark the lead ${leadName(l)} as ${active ? 'active' : 'inactive'}?`, rows: [['Lead', l.active ? 'Active' : 'Inactive', active ? 'Active' : 'Inactive']], action: goLead(l),
      commit: async () => { const old = l.active; l.active = active; try { await DB.upsertLead(l); await verify('leads', { id: l.id }, r => r.active === active); } catch (e) { l.active = old; throw e; } return 'Saved.'; },
    };
  }
  const c = pick(p, slots, 'client', 'Which client?');
  const st = slots.status || (/\bcheck sent\b/.test(p.kw) ? 'check_sent' : CL_STATUSES.find(s => new RegExp(`\\b${s}\\b`).test(p.kw)));
  if (!st) throw need('status', `What status should ${clientName(c)} be?`, CL_STATUSES.map(s => ({ label: stLbl(s), set: { status: s } })));
  return {
    question: `Change ${clientName(c)} to ${stLbl(st)}?`, rows: [['Status', stLbl(c.status), stLbl(st)]], action: goClient(c),
    commit: async () => { const old = c.status; c.status = st; try { await DB.upsertClient(c); await verify('clients', { id: c.id }, r => r.status === st); } catch (e) { c.status = old; throw e; } return `Saved. ${clientName(c)} is now ${stLbl(st)}.`; },
  };
}

async function wFee(p, slots) {
  const c = pick(p, slots, 'client', 'Which client gets the fee?');
  const amount = slots.amount ?? p.amount ?? p.bare;
  if (!(amount > 0)) throw need('amount', 'How much is the fee?');
  slots.amount = amount;
  const m = /"([^"]+)"/.exec(p.raw) || /\b(?:called|named)\s+([^,.$]+)/i.exec(p.raw) || /\b(?:add|charge|put)\s+(?:an?\s+)?(?:\$?[\d,.]+\s+(?:dollars?\s+)?)?(.*?)\s*\bfee\b/i.exec(p.raw);
  const found = m && m[1].replace(/\$?[\d,.]+/g, '').replace(/^\s*(an?|the)\s+/i, '').trim();
  if (found) slots.label = found;
  if (slots.asked === 'label') { slots.label = p.raw.replace(/\bfee\b/i, '').trim(); delete slots.asked; }
  if (!slots.label) { slots.asked = 'label'; throw need('label', 'What should the fee be called?'); }
  const name = slots.label[0].toUpperCase() + slots.label.slice(1);
  return {
    question: `Add a ${money(amount)} "${name}" fee to ${clientName(c)}?`,
    rows: [['New fee', '', `${name}: ${money(amount)}`], ['Client total', money(calcClientTotal(c)), money(calcClientTotal(c) + amount)]],
    warn: 'It is added as a profit fee, included in the down payment (the app\'s default).', action: goClient(c),
    commit: async () => {
      const fee = { id: gid(), name, amount, actualAmount: amount, type: 'profit', dpIncluded: true, dpPct: 100, routed: 'client', invStatus: 'uninvoiced' };
      await DB.upsertFee(c.id, fee); await verify('fees', { id: fee.id });
      (c.fees = c.fees || []).push(fee);
      return `Added the ${name} fee to ${clientName(c)}.`;
    },
  };
}

async function wTask(p, slots) {
  checkWording(p, 'badDate');
  if (!slots.text) {
    const m = /\b(?:task|remind me|reminder|to-?do)\b\s*(?:to|:|for)?\s*(.+)/i.exec(p.raw);
    let text = slots.asked === 'text' ? p.raw : m && m[1];
    if (text) text = text.replace(/\s*\b(?:due|by)\s+.*$/i, '').replace(/\s*\b(?:on\s+)?(?:today|tomorrow|(?:next\s+)?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday))\s*$/i, '').replace(/^to\s+/i, '').trim();
    if (!text) { slots.asked = 'text'; throw need('text', 'What should the task say?'); }
    slots.text = text[0].toUpperCase() + text.slice(1);
    slots.range = p.range;
  }
  const due = slots.range?.from || null, text = slots.text;
  const c = onlyOne(p.people.clients);
  const list = slots.list || (c ? (slots.list = (S.taskLists || []).find(l => l.clientId === c.id)) : null);
  return {
    question: `Add the task "${text}"${due ? ` due ${dLabel(due)}` : ''}?`,
    rows: [['Task', '', text], ['List', '', list ? list.name : 'General'], ['Due', '', due ? dLabel(due) : '(none)']], action: goView('tasks', 'Open Tasks'),
    commit: async () => {
      while (await DB.readRow('tasks', { id: S.nextTaskId })) S.nextTaskId++;   // the phone may have used it
      const t = { id: S.nextTaskId++, text, listId: list?.id ?? null, clientId: list?.clientId ?? null, due, done: false };
      await DB.upsertTask(t); await verify('tasks', { id: t.id }, r => r.text === text);
      S.tasks.push(t); await DB.saveSettings(S.settings, stamp()); renderSidebar();
      return 'Task added.';
    },
  };
}

async function wDone(p, slots) {
  let t = slots.task;
  if (!t) {
    const words = nameTokens(p.raw.replace(/\b(mark|complete[d]?|finish(ed)?|check(ed)? off|done|task|as|the|is)\b/gi, ' '));
    const scored = S.tasks.filter(x => !x.done).map(x => ({ x, n: nameTokens(x.text).filter(w => words.includes(w)).length })).filter(y => y.n).sort((a, b) => b.n - a.n);
    const best = scored.filter(y => y.n === scored[0]?.n);
    if (best.length !== 1) {
      const opts = (best.length ? best.map(y => y.x) : S.tasks.filter(x => !x.done)).slice(0, 8);
      if (!opts.length) throw stop('There are no open tasks.');
      throw need('task', 'Which task is done?', opts.map(x => ({ label: x.text, set: { task: x } })));
    }
    t = slots.task = best[0].x;
  }
  return {
    question: `Mark "${t.text}" as done?`, rows: [['Task', 'Open', 'Done']], action: goView('tasks', 'Open Tasks'),
    commit: async () => { t.done = true; try { await DB.upsertTask(t); await verify('tasks', { id: t.id }, r => r.done === true); } catch (e) { t.done = false; throw e; } renderSidebar(); return 'Marked done.'; },
  };
}

async function wNewLead(p, slots) {
  if (!slots.name) {
    const m = /\blead\b\s*(?:for|named|called|:)?\s*([^,]+?)(?=\s*(?:,|\bat\b|\bphone\b|\bnumber\b|\bemail\b|\baddress\b|\(?\d{3}|$))/i.exec(p.raw);
    const name = slots.asked === 'name' ? p.raw : m && m[1].trim();
    if (!name) { slots.asked = 'name'; throw need('name', 'What is the lead\'s name?'); }
    slots.name = name.replace(/\b\w/g, x => x.toUpperCase());
    slots.phone = p.phone || ''; slots.email = p.email || '';
    const a = /\b(?:at|address(?: is)?)\s+(\d+\s+[^,]+)/i.exec(p.raw); slots.address = a && !/^\d{3}[-.\s]?\d{3}/.test(a[1]) ? a[1].trim() : '';
  }
  const dup = (S.leads || []).some(l => l.name.toLowerCase() === slots.name.toLowerCase() && l.status !== 'converted');
  return {
    question: `Add a new lead for ${slots.name}?`,
    rows: [['Name', '', slots.name], ['Phone', '', slots.phone || '(none)'], ['Email', '', slots.email || '(none)'], ['Address', '', slots.address || '(none)']],
    warn: dup ? 'There is already a lead with this name.' : '',
    commit: async () => {
      const l = { id: gid(), name: slots.name, address: slots.address, phone: slots.phone, email: slots.email, nextTask: '', notes: '', active: true, status: 'lead', clientId: null };
      await DB.upsertLead(l); await verify('leads', { id: l.id });
      (S.leads = S.leads || []).push(l);
      return `Lead added for ${l.name}.`;
    },
  };
}

async function wNewClient(p, slots) {
  if (!slots.name) {
    const m = /\bclient\b\s*(?:for|named|called|:)?\s*([^,]+?)(?=\s*(?:,|\bat\b|\bphone\b|\bnumber\b|\bemail\b|\baddress\b|\(?\d{3}|[a-z0-9._%+-]+@|$))/i.exec(p.raw);
    const name = slots.asked === 'name' ? p.raw : m && m[1].trim();
    if (!name) { slots.asked = 'name'; throw need('name', 'What is the client\'s name?'); }
    slots.name = name.replace(/\b\w/g, x => x.toUpperCase());
    slots.phone = p.phone || ''; slots.email = p.email || '';
    const at = /\b(?:at|address(?: is)?)\s+(\d+\s+[^,]+)/i.exec(p.raw); slots.address = at && !/^\d{3}[-.\s]?\d{3}/.test(at[1]) ? at[1].trim() : '';
  }
  const dup = S.clients.some(c => (c.name || '').toLowerCase() === slots.name.toLowerCase());
  return {
    question: `Create a new client named ${slots.name}?`,
    rows: [['Client', '', slots.name], ...[['Phone', slots.phone], ['Email', slots.email], ['Address', slots.address]].filter(x => x[1]).map(([k, v]) => [k, '', v])],
    warn: dup ? 'There is already a client with this name.' : 'It gets the next client number and today as the start date.',
    commit: async () => {
      addClient();                                   // the app's own new-client setup
      const c = S.clients[S.clients.length - 1];
      await new Promise(r => setTimeout(r, 1200));   // let the blank record land before naming it
      c.name = slots.name;
      ['phone', 'email', 'address'].forEach(k => { if (slots[k]) c[k] = slots[k]; });
      await DB.upsertClient(c);
      await verify('clients', { id: c.id }, r => r.name === slots.name);
      return `Created client #${c.num}, ${c.name}.`;
    },
  };
}

// Notes (client or lead) and a lead's next task
async function wNote(p, slots) {
  const next = slots.field === 'nextTask';
  const useLead = next || slots.lead || (!slots.client && !p.people.clients.length && p.people.leads.length);
  const rec = useLead ? pick(p, slots, 'lead', 'Which lead?') : pick(p, slots, 'client', 'Which client or lead is the note for?');
  if (!slots.text) {
    let to = /\bto\s+(.+)$/i.exec(p.raw);            // "add a note to Smith" names who, not what
    const own = nameTokens(`${rec.name || ''} ${rec.contact || ''}`);
    if (to && nameTokens(to[1]).every(w => own.includes(w))) to = null;
    const q = /"([^"]+)"/.exec(p.raw) || /:\s*(.+)$/.exec(p.raw) || /\b(?:saying|that says|that)\s+(.+)$/i.exec(p.raw) || to;
    const text = slots.asked === 'text' ? p.raw : q && q[1].trim();
    if (!text) { slots.asked = 'text'; throw need('text', next ? 'What is the next task?' : 'What should the note say?'); }
    slots.text = text[0].toUpperCase() + text.slice(1);
  }
  const prop = next ? 'nextTask' : 'notes', col = next ? 'next_task' : 'notes';
  const value = next || !rec.notes ? slots.text : `${rec.notes}\n${slots.text}`;
  const name = useLead ? leadName(rec) : clientName(rec);
  return {
    question: next ? `Set the next task for ${name} to "${slots.text}"?` : `Add this note to ${name}?`,
    rows: [[next ? 'Next task' : 'Note added', next ? (rec.nextTask || '(none)') : '', slots.text]], action: useLead ? goLead(rec) : goClient(rec),
    commit: async () => {
      const old = rec[prop]; rec[prop] = value;
      try { if (useLead) await DB.upsertLead(rec); else await DB.upsertClient(rec); await verify(useLead ? 'leads' : 'clients', { id: rec.id }, r => r[col] === value); }
      catch (e) { rec[prop] = old; throw e; }
      return 'Saved.';
    },
  };
}

// Income or expense entry on the Accounts page
async function wEntry(p, slots) {
  checkWording(p, 'badDate');
  const dir = slots.dir || (slots.dir = /\b(expense|spent|paid|bought|cost)\b/.test(p.kw) && !/\b(income|received|paid (us|me))\b/.test(p.kw) ? 'out' : 'in');
  const amount = slots.amount ?? p.amount ?? p.bare;
  if (!(amount > 0)) throw need('amount', 'How much?');
  slots.amount = amount;
  if (!slots.text) {
    const m = /\b(?:for|on)\s+(?!\$?\d)(.+?)\s*[.?!]?$/i.exec(p.raw);
    const text = slots.asked === 'text' ? p.raw : m && m[1].replace(/\s*\b(today|yesterday)\b/i, '').trim();
    if (!text) { slots.asked = 'text'; throw need('text', 'What was it for?'); }
    slots.text = text[0].toUpperCase() + text.slice(1);
    slots.range = p.range;
  }
  const date = slots.range?.from || iso(today());
  const c = onlyOne(p.people.clients);
  return {
    question: `Add ${dir === 'out' ? 'an expense' : 'income'} of ${money(amount)} for "${slots.text}" on ${dLabel(date)}?`,
    rows: [['Type', '', dir === 'out' ? 'Expense' : 'Income'], ['Amount', '', money(amount)], ['Description', '', slots.text], ['Status', '', dir === 'out' ? 'Cleared' : 'Deposited']],
    action: goView('accounts', 'Open Accounts'),
    commit: async () => {
      const a = S.accounts;
      while (await DB.readRow('manual_entries', { id: a.nextManualId })) a.nextManualId++;   // another computer may have used it
      const e = { id: a.nextManualId++, desc: slots.text, amount, dir, status: dir === 'out' ? 'cleared' : 'deposited', date, ref: '', clientId: c?.id ?? null, notes: '' };
      await DB.upsertManualEntry(e); await verify('manual_entries', { id: e.id }, r => r.description === e.desc);
      a.manualEntries.unshift(e);
      return 'Entry added.';
    },
  };
}

// ═══════════════════════════ deciding what was meant ═══════════════════════════
const WRITE_VERB = /\b(log|add|record|enter|mark|set|change|update|put|create|new|make|charge|save|remind|complete[d]?|finish(ed)?)\b|\b(worked|drove|sold)\b/;
const ASKING = /\b(show|what|whats|how|give|list|tell|who|see|pull up|breakdown|report|status|total|check on|did|do i|are there|any)\b/;

const INTENTS = {
  help:     { label: 'What I can do', run: () => help() },
  open:     { label: 'Open a page', run: qOpen },
  leads:    { label: 'Show leads', run: qLeads },
  clients:  { label: 'Show clients', run: qClients },
  info:     { label: 'Look up a client or lead', run: qClientInfo },
  owed:     { label: 'Who owes money', run: qOwed },
  payroll:  { label: 'Payroll breakdown', run: qPayroll },
  hours:    { label: 'Hours worked', run: qHours },
  mileage:  { label: 'Mileage report', run: qMileage },
  money:    { label: 'Money in and out', run: qMoney },
  profit:   { label: 'Profit', run: qProfit },
  sales:    { label: 'Consignment sales', run: qSales },
  tasks:    { label: 'Open tasks', run: qTasks },
  invoices: { label: 'Invoices', run: qInvoices },
  logMiles: { label: 'Log mileage', write: wMiles },
  logHours: { label: 'Log hours', write: wHours },
  sale:     { label: 'Add a consignment sale', write: wSale },
  field:    { label: 'Change a detail', write: wField },
  status:   { label: 'Change status', write: wStatus },
  fee:      { label: 'Add a fee', write: wFee },
  task:     { label: 'Add a task', write: wTask },
  done:     { label: 'Complete a task', write: wDone },
  newLead:  { label: 'Add a lead', write: wNewLead },
  newClient:{ label: 'Add a client', write: wNewClient },
  note:     { label: 'Add a note', write: wNote },
  entry:    { label: 'Add income or expense', write: wEntry },
};

// Scores every possible meaning; returns [[intent, confidence, presetSlots]] best first
function classify(p) {
  const k = p.kw, out = [];
  const spending = /^\s*(?:(?:i|we)\s+)?(?:just\s+)?(spent|paid|bought)\b/i.test(p.raw) && (p.amount !== undefined || p.bare !== undefined);
  const writing = spending || WRITE_VERB.test(k) && !/^\s*(show|what|whats|how|give|list|tell|who)\b/.test(k);
  const add = (id, score, slots) => out.push([id, score, slots || {}]);
  const has = re => re.test(k);
  const anyone = p.people.clients.length || p.people.leads.length;
  const staff = p.people.employees.length;

  if (has(/^\s*(help|what can you do|how do i use)/)) add('help', 1);
  if (has(/^\s*(open|go to|goto|take me|bring up|pull up)\b/) && !has(/^\s*open (invoices|tasks)\b/) || has(/\b(full app|full page)\b/)) add('open', .9);

  if (writing) {
    if (p.miles !== undefined || has(/\b(mileage|miles|drove)\b/)) add('logMiles', .9);
    if (p.hours !== undefined && !has(/\brate\b/)) add('logHours', .9); else if (has(/\b(hours|time|worked)\b/) && !has(/\brate\b/)) add('logHours', .7);
    const toConsign = has(/\b(to|as|into) consignment\b/) && has(/\b(mark|set|change|move|update|put)\b/);
    if (toConsign && anyone) add('status', .93, { status: 'consignment' });
    else if (has(/\bconsignment\b/) && !has(/\b(fee|rate|hourly|hours|status|notes?|tasks?|remind|client|lead)\b/)) add('sale', .84);
    if (has(/\b(consignment|private|outsourced)\b.*\b(sale|sold)\b|\bsale\b.*\bconsignment\b|\bsold\b|\b(add|mark|record|log|enter)\b.{0,20}\bsale\b/)) add('sale', .92);
    if (has(/\btask\b|\bremind|\bto-?do\b/)) {
      if (has(/\bnext task\b/) && (p.people.leads.length || has(/\blead\b/))) add('note', .93, { field: 'nextTask' });
      else if (has(/\b(complete[d]?|finish(ed)?|done|check off)\b/)) add('done', .9); else add('task', .88);
    } else if (has(/\b(complete[d]?|finished|done|check(ed)? off)\b/) && !anyone) add('done', .7);
    if (has(/\bnotes?\b/)) add('note', .88);
    if (has(/\b(new|add|create)\b.{0,12}\blead\b/) && !has(/\bnotes?\b/)) add('newLead', .9);
    if (has(/\b(new|create)\b.{0,12}\bclient\b|\badd (a )?client\b/)) add('newClient', .9);

    let field = null;
    if (p.phone || has(/\bphone\b|\bnumber\b/)) field = 'phone';
    if (p.email || has(/\be-?mail\b/)) field = 'email';
    if (has(/\baddress\b/)) field = 'address';
    if (has(/\bcontact name\b/)) field = 'contact';
    if (has(/\b(entry|garage|keybox|gate) ?(details|code)?\b/) && has(/\b(entry|garage|keybox|gate)\b/)) field = 'entry';
    if (has(/\bflat (rate|fee)\b|\bcontract (price|amount)\b|\bjob price\b/)) field = 'flatRate';
    if (has(/\bconsignment (fee)\b/)) field = 'consignmentFee';
    if (has(/\bconsignment (hourly )?rate\b/)) field = 'consignmentRate';
    if (has(/\bdumpster\b/) && !has(/\b(expense|income)\b/)) field = has(/\b(actual|actually|final|came to|paid)\b/) ? 'dumpsterActual' : 'dumpsterEst';
    const aboutText = has(/\b(tasks?|notes?|remind(er)?|to-?do)\b/);       // the words are the content, not a field
    if (field && !aboutText && !has(/\bnew (lead|client)\b|\badd (a )?(lead|client)\b/)) add('field', .91, { field });

    if (!aboutText && has(/\bfee\b/) && !has(/\bconsignment fee\b|\bflat fee\b/)) add('fee', .86);
    if (!aboutText && (has(/\b(expense|income|spent)\b/) || spending && !field)) add('entry', .85);
    if (has(/\b(status|active|inactive|closed|invoiced|check sent|agreement)\b/) && !field && anyone) add('status', .82);
  }
  // A dollar amount with nothing saying what it is: offer the possibilities instead of guessing
  if (!out.length && (writing ? p.amount !== undefined || p.bare !== undefined : p.amount !== undefined && !has(ASKING))) {
    ['sale', 'fee', 'entry'].forEach(id => add(id, .4));
    return out;
  }

  if (!out.some(x => x[1] >= .7)) {
    if (has(/\bpayroll\b|\bpay ?day\b|\bwages\b|\bowe (my |the )?(employees|guys|crew)\b/) || staff && has(/\b(owe|pay|paid|earn|earned|make|made)\b/)) add('payroll', .95);
    if (has(/\bhours\b|\bman hours\b|\bmix hours\b/) || p.hours !== undefined && !writing) add('hours', .85);
    if (has(/\bmileage\b|\bmiles\b|\bdriven\b|\bdrove\b/)) add('mileage', .85);
    const profit = has(/\bprofit|\bnet\b|\bmargin\b/) || p.people.clients.length && has(/\b(make|made|earn|earned|lose|lost)\b/);
    if (profit) add('profit', .88);
    if (!anyone && !has(/\binvoices?\b/) && has(/\b(who|which clients?)\b.*\b(owe|owes)\b|\boutstanding\b|\bowed\b|\bowes? (us|me)\b|\b(anyone|anybody) (still )?owes?\b|\bunpaid (balances|clients)\b|\bwho (still )?(hasn't|has not) paid\b/)) add('owed', .9);
    if (has(/\b(consignment|private|outsourced) sales?\b|\bsales\b|\bsold\b/)) add('sales', .84);
    if (has(/\binvoices?\b/)) add('invoices', .83);
    if (has(/\b(make|made|earn|earned|revenue|income|took in|brought in|collected|received|spent|expenses?|money|paid|pay out)\b/) && !profit && !anyone && !staff && !has(/\bowed?s?\b|\binvoices?\b|\bhasn't\b/)) add('money', .86);
    if (has(/\btasks?\b|\bto-?do\b|\bon my (list|plate)\b|\bfollow ups?\b/)) add('tasks', .85);
    if (has(/\bleads?\b/) && !p.people.leads.length) add('leads', .86);
    if (has(/\bclients\b|\bjobs\b/) && !anyone) add('clients', .75);
    if (anyone && (has(ASKING) || has(/\b(phone|number|email|address|owe|owes|balance|code|garage|keybox)\b/))) add('info', .8);
    else if (anyone && !writing) add('info', .6);
  }
  return out.sort((a, b) => b[1] - a[1]);
}

function help() {
  return table('Here is the kind of thing you can ask. Anything that changes data waits for your Confirm.', ['Ask', 'Change'], [
    ['Show me my leads', 'Log 42 miles for Smith on December 18th'],
    ['Payroll for last week', 'Log 8 hours for Mike on the Smith job yesterday'],
    ['Hours between Dec 1 and Dec 15', 'Mark a $350 consignment sale for John Smith'],
    ['How much did we make last month?', 'Set the phone number for John Smith to 316-555-0100'],
    ['Who owes me money?', 'Add a $200 appliance removal fee to Smith'],
    ['What is the status of Smith?', 'Set the dumpster actual for Smith to $425'],
    ['Consignment sales this month', 'Add a task to call the county tomorrow'],
    ['Open Smith', 'New lead Jane Doe 316-555-0111'],
  ], null, 'Invoices, statements, payments and deleting are done on the full pages; I can take you there.');
}

// Things that are deliberately left to the full pages in this beta
function handOff(p) {
  if (/^\s*(show|what|how|did|who|which|has|have|list)\b/i.test(p.raw)) return null;   // a question, not a request
  if (/\b(tasks?|notes?|remind(er)?|to-?do)\b/.test(p.kw) && !/\b(delete|remove|erase)\b/.test(p.kw)) return null;
  if (!WRITE_VERB.test(p.kw) && !/\b(delete|remove|erase|archive|send|email|print)\b/.test(p.kw)) return null;
  const c = p.people.clients.length === 1 ? p.people.clients[0].o : null;
  let what = null;
  if (/\b(delete|remove|erase|archive)\b/.test(p.kw)) what = 'Deleting';
  else if (/\b(send|print)\b|\bemail (the|an?) (invoice|statement)\b/.test(p.kw)) what = 'Sending and printing';
  else if (/\b(create|make|new|generate)\b.*\b(invoice|statement)\b/.test(p.kw)) what = 'Building invoices and statements';
  else if (/\b(payment|check|down payment|deposit)\b|\b(paid|received)\b.*\b(invoice|statement)\b/.test(p.kw) && !/\b(expense|income|check off|check sent|sale)\b/.test(p.kw)) what = 'Recording payments';
  return what && { text: `${what} isn't something I do in this beta. It's safer on the full page.`, action: c ? goClient(c) : goView('invoices', 'Open Invoices') };
}

// ═══════════════════════════ conversation ═══════════════════════════
let pending = null;        // { id, slots, p, waiting, card }
let busy = false;
let practice = (() => { try { return localStorage.getItem('assist_practice') !== 'off'; } catch (_) { return true; } })();

async function runIntent(id, p, slots) {
  const it = INTENTS[id];
  try {
    if (!it.write) {
      const res = await it.run(p, slots);
      const quick = /\bhow (much|many)\b|\btotal\b/i.test(p.raw) && !/\b(break ?down|list|show|who|which|each|by)\b/i.test(p.raw);
      if (res?.table && quick && !['payroll', 'help', 'info'].includes(id)) res.collapsed = true;
      return res;
    }
    const plan = await it.write(p, slots);
    pending = { id, slots, p, plan };
    return { card: plan, pending };
  } catch (e) {
    if (e.need) { pending = { id, slots, p, waiting: e.need, only: e.choices?.length === 1 ? e.choices[0].set : null }; return ask(e.message, e.choices && e.choices.map(c => ({ label: c.label, pick: () => resume(c.set) }))); }
    pending = null;
    if (e.stop) return { text: e.message, action: e.action };
    throw e;
  }
}
// A choice button was clicked: fill that answer in and carry on
async function resume(set) {
  if (!pending) return say('That request has expired. Ask me again.');
  const q = pending; Object.assign(q.slots, set);
  pending = null;
  return runIntent(q.id, q.p, q.slots);
}
// Merge a follow-up reply into the request we're still working on
function merged(q, p) {
  const m = { ...q.p, raw: p.raw, kw: q.p.kw + p.kw, people: { ...q.p.people } };
  ['amount', 'miles', 'hours', 'percent', 'phone', 'email', 'bare', 'range'].forEach(k => { if (p[k] !== undefined && p[k] !== null) m[k] = p[k]; });
  m.unclear = p.unclear; m.badDate = p.badDate;
  // Naming a client or a lead replaces whichever of the two was there before
  if (p.people.clients.length || p.people.leads.length) {
    m.people.clients = p.people.clients; m.people.leads = p.people.leads; delete q.slots.client; delete q.slots.lead;
  }
  if (p.people.employees.length) { m.people.employees = p.people.employees; delete q.slots.employee; }
  // "make it 450": a plain number corrects the card's main number
  if (!q.waiting && p.bare !== undefined && p.amount === undefined && p.miles === undefined && p.hours === undefined) {
    const k = { logMiles: 'miles', logHours: 'hours', sale: 'amount', fee: 'amount', entry: 'amount', field: 'amount' }[q.id];
    if (k) { delete q.slots[k]; m[k] = p.bare; }
  }
  ['amount', 'miles', 'hours'].forEach(k => { if (p[k] !== undefined) delete q.slots[k]; });
  if (p.range) q.slots.range = p.range;
  return m;
}

async function handle(raw) {
  const p = parse(raw);
  const low = p.raw.toLowerCase().replace(/[.!]+$/, '');
  const yes = /^(y|yes|yep|yeah|confirm|do it|ok|okay|save( it)?|correct|sure|go ahead)$/.test(low);
  if (pending?.plan && yes) return confirm(pending);
  if (pending?.only && yes) return resume(pending.only);
  if (pending && /^(n|no|nope|cancel|never ?mind|stop|forget it)$/.test(low)) { pending = null; return say('Cancelled. Nothing was changed.'); }
  await refreshLeads();
  p.people = findPeople(low);

  const ranked = classify(p);
  const top = ranked[0];
  if (pending) {
    const q = pending;
    // A clearly new request replaces the old one; otherwise treat this as the missing detail or a correction
    const fresh = top && top[1] >= .75 && (WRITE_VERB.test(p.kw) || ASKING.test(p.kw)) && !/^\s*(for|on|at|make it|change it|actually|replace)\b/.test(p.kw);
    if (!fresh) {
      const hasDetail = q.waiting || p.range || p.amount !== undefined || p.bare !== undefined || p.miles !== undefined || p.hours !== undefined || p.percent !== undefined || p.phone || p.email
        || p.people.clients.length || p.people.leads.length || p.people.employees.length || p.unclear || p.badDate || /\b(private|outsourced|replace|called|named|second|primary)\b/.test(p.kw);
      if (hasDetail) { pending = null; return runIntent(q.id, merged(q, p), q.slots); }
      const slot = { sale: 'label', fee: 'label', task: 'text', note: 'text' }[q.id];
      const words = p.raw.replace(/^(?:(?:no|actually)[, ]+)?(?:it'?s|its|name it|call it|make it)?\s*/i, '').replace(/[.!]+$/, '').trim();
      if (q.plan && slot && words && words.split(/\s+/).length <= (slot === 'text' ? 30 : 8) && !WRITE_VERB.test(p.kw) && !ASKING.test(p.kw)
          && !/\?$/.test(p.raw) && (!top || top[1] < .85)) {
        pending = null;
        q.slots[slot] = words[0].toUpperCase() + words.slice(1);
        return runIntent(q.id, { ...q.p, raw: words }, q.slots);   // so the older name isn't re-read
      }
    }
    pending = null;
  }

  const off = handOff(p);
  if (off) return off;
  if (!top || top[1] < .55) {
    const guesses = ranked.slice(0, 4).map(r => r[0]);
    if (guesses.length) return ask(p.amount !== undefined || p.bare !== undefined ? 'What is that amount for?' : 'I\'m not sure what you mean. Did you mean one of these?',
      [...guesses.map(id => ({ label: INTENTS[id].label, pick: () => runIntent(id, p, {}) })),
        ...(p.amount !== undefined || p.bare !== undefined ? [['Consignment fee', 'consignmentFee'], ['Dumpster estimate', 'dumpsterEst'], ['Flat rate', 'flatRate']]
          .map(([label, field]) => ({ label, pick: () => runIntent('field', p, { field }) })) : [])]);
    return { text: 'I didn\'t catch that. Try something like "show my leads", "payroll for last week", or type "help".' };
  }
  // Two readings that are both changes and nearly as likely: ask
  const second = ranked[1];
  if (second && INTENTS[top[0]].write && INTENTS[second[0]].write && second[0] !== top[0] && top[1] - second[1] < .02) {
    return ask('I can read that two ways. Which did you mean?', [top, second].map(([id, , s]) => ({ label: INTENTS[id].label, pick: () => runIntent(id, p, { ...s }) })));
  }
  return runIntent(top[0], p, { ...top[2] });
}

async function confirm(q) {
  if (!q || pending !== q || !q.plan) return say('That request is no longer waiting. Ask me again.');
  pending = null;
  if (practice) return say('Practice mode is on, so nothing was saved. Turn it off (bottom of the screen) when you want changes to count.');
  // Rebuild from current data first, in case the phone or another computer changed it while the card was open.
  // Records are looked up again by id, because a refresh replaces the objects this request was holding.
  await refreshLeads();
  for (const [k, list] of [['client', S.clients], ['lead', S.leads], ['employee', S.employees], ['task', S.tasks]]) {
    if (!q.slots[k]) continue;
    const cur = (list || []).find(x => x.id === q.slots[k].id);
    if (!cur) return say('That record is no longer there. Nothing was saved.');
    q.slots[k] = cur;
  }
  const fresh = await INTENTS[q.id].write(q.p, q.slots);
  if (JSON.stringify(fresh.rows) !== JSON.stringify(q.plan.rows)) {
    pending = { ...q, plan: fresh };
    return { text: 'This record changed while you were looking at it. Please check the new numbers.', card: fresh, pending };
  }
  const msg = await fresh.commit();
  if (S.view === 'client' || S.view === 'clients') renderPage();
  return { text: msg, action: fresh.action, ok: true };
}

// ═══════════════════════════ screen ═══════════════════════════
const css = `
#bloomAssist{position:fixed;inset:0;z-index:1500;background:var(--off);display:flex;flex-direction:column;font-family:var(--f);color:var(--t1)}
#bloomAssist.off{display:none}
.ba-top{display:flex;justify-content:space-between;align-items:center;padding:14px 20px}
.ba-top .nm{font-family:var(--fn);font-weight:600;color:var(--p2);font-size:14px}
.ba-log{flex:1;overflow-y:auto;padding:0 20px}
.ba-col{max-width:760px;margin:0 auto;width:100%}
#bloomAssist.empty{justify-content:center}
#bloomAssist.empty .ba-top{position:absolute;top:0;left:0;right:0}
#bloomAssist.empty .ba-log{flex:0}
.ba-hello{display:none;font-family:var(--fn);font-size:30px;font-weight:500;text-align:center;margin:0 20px 26px}
#bloomAssist.empty .ba-hello{display:block}
.ba-me{margin:18px 0 10px auto;width:fit-content;max-width:80%;background:var(--p5);border-radius:var(--r3);padding:9px 14px;white-space:pre-wrap}
.ba-it{margin:6px 0 14px;font-size:14.5px;line-height:1.6}
.ba-it table{width:100%;border-collapse:collapse;margin-top:10px;background:var(--sur);border:1px solid var(--bd);font-size:13px}
.ba-it th,.ba-it td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--bd);vertical-align:top;white-space:pre-wrap}
.ba-it th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--t3);background:var(--sur2)}
.ba-it tfoot td{font-weight:700;background:var(--p6)}
.ba-note{font-size:12px;color:var(--t3);margin-top:6px}
.ba-card{background:var(--sur);border:1px solid var(--p4);border-radius:var(--r3);padding:14px 16px;margin-top:4px}
.ba-card .q{font-weight:700}
.ba-warn{background:var(--warn2);color:var(--warn);border-radius:var(--r2);padding:8px 10px;font-size:12px;margin-top:10px}
.ba-btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.ba-bottom{padding:0 20px 14px}
.ba-box{display:flex;gap:8px;align-items:flex-end;background:var(--sur);border:1px solid var(--bd2);border-radius:22px;padding:10px 10px 10px 18px;box-shadow:0 4px 18px rgba(63,26,79,.08)}
.ba-box textarea{flex:1;border:none;outline:none;resize:none;font:inherit;font-size:15px;line-height:1.5;background:transparent;max-height:140px;padding:4px 0}
.ba-box button{border:none;background:var(--p2);color:#fff;width:34px;height:34px;border-radius:50%;cursor:pointer;font-size:17px;flex-shrink:0}
.ba-under{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:12px;color:var(--t3);margin-top:10px;flex-wrap:wrap}
.ba-under label{cursor:pointer;display:flex;align-items:center;gap:6px}
#baOpenBtn{position:fixed;right:34px;bottom:16px;z-index:900}
`;
let root, log, input;

function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; }
function button(label, cls, fn) { const b = el('button', 'btn btn-sm ' + cls); b.textContent = label; b.onclick = fn; return b; }

function render(res) {
  const box = el('div', 'ba-it');
  if (res.text) box.appendChild(el('div', '', h(res.text)));
  let openTable = null;
  if (res.table) {
    const t = res.table;
    const tr = (cells, tag) => '<tr>' + cells.map(c => `<${tag}>${h(c)}</${tag}>`).join('') + '</tr>';
    const LIMIT = 12;
    const tbl = el('table', '', (t.columns.some(Boolean) ? `<thead>${tr(t.columns, 'th')}</thead>` : '') +
      `<tbody>${t.rows.map(r => tr(r, 'td')).join('')}</tbody>` + (t.foot ? `<tfoot>${tr(t.foot, 'td')}</tfoot>` : ''));
    // Long tables show the first rows, with the totals still in view
    const extra = t.rows.length > LIMIT + 3 ? [...tbl.querySelectorAll('tbody tr')].slice(LIMIT) : [];
    extra.forEach(r => r.hidden = true);
    box.appendChild(tbl);
    if (extra.length) {
      const more = button(`Show all ${t.rows.length} rows`, 'btn-s', () => { extra.forEach(r => r.hidden = false); more.remove(); });
      box.appendChild(more);
    }
    if (res.collapsed) {
      const parts = [...box.children].slice(res.text ? 1 : 0);
      parts.forEach(x => x.style.display = 'none');
      openTable = () => parts.forEach(x => x.style.display = '');
    }
  }
  if (res.note) box.appendChild(el('div', 'ba-note', h(res.note)));
  const btns = el('div', 'ba-btns');
  if (openTable) { const b = button('Show breakdown', 'btn-s', () => { openTable(); b.remove(); }); btns.appendChild(b); }
  if (res.copy && res.table) btns.appendChild(button('Copy table', 'btn-s', ev => {
    const t = res.table; navigator.clipboard.writeText([t.columns, ...t.rows, ...(t.foot ? [t.foot] : [])].map(r => r.join('\t')).join('\n'));
    ev.target.textContent = 'Copied';
  }));
  (res.choices || []).forEach(c => btns.appendChild(button(c.label, 'btn-s ba-choice', () => { btns.remove(); turn(c.label, c.pick); })));
  if (res.card) {
    const plan = res.card, mine = res.pending;
    const card = el('div', 'ba-card');
    const hasBefore = plan.rows.some(r => r[1] !== '');
    card.appendChild(el('div', 'q', h(plan.question)));
    card.appendChild(el('table', '', (hasBefore ? '<thead><tr><th></th><th>Now</th><th>After</th></tr></thead>' : '') + '<tbody>' +
      plan.rows.map(r => `<tr><td>${h(r[0])}</td>${hasBefore ? `<td>${h(r[1])}</td>` : ''}<td><b>${h(r[2])}</b></td></tr>`).join('') + '</tbody>'));
    if (plan.warn) card.appendChild(el('div', 'ba-warn', h(plan.warn)));
    if (plan.hint) card.appendChild(el('div', 'ba-note', h(plan.hint)));
    const b = el('div', 'ba-btns');
    b.appendChild(button(practice ? 'Confirm (practice)' : 'Confirm', 'btn-p ba-confirm', () => { b.remove(); turn(null, () => confirm(mine)); }));
    b.appendChild(button('Cancel', 'btn-g', () => { b.remove(); if (pending === mine) pending = null; turn(null, async () => say('Cancelled. Nothing was changed.')); }));
    card.appendChild(b); box.appendChild(card);
  }
  if (res.action) btns.appendChild(button(res.action.label, 'btn-g', res.action.run));
  if (btns.children.length) box.appendChild(btns);
  return box;
}

async function turn(userText, fn) {
  if (busy) return;
  busy = true;
  root.classList.remove('empty');
  const col = log.firstChild;
  // Only the newest card can be confirmed
  col.querySelectorAll('.ba-confirm').forEach(b => b.parentElement.remove());
  col.querySelectorAll('.ba-choice').forEach(b => b.remove());   // old choices would answer the newer request
  let mine = null;
  if (userText) { mine = el('div', 'ba-me', h(userText)); col.appendChild(mine); }
  const wait = el('div', 'ba-it', '…'); col.appendChild(wait);
  log.scrollTop = log.scrollHeight;
  let res;
  try { res = await fn(); }
  catch (e) { console.error(e); pending = null; res = say(`That didn't work: ${e.message || e}`); }
  const out = render(res); wait.replaceWith(out);
  log.scrollTop = mine ? mine.offsetTop - log.offsetTop : log.scrollHeight;
  busy = false;
  input.focus();
}
function send() {
  const v = input.value.trim(); if (!v || busy) return;
  input.value = ''; input.style.height = 'auto';
  turn(v, () => handle(v));
}
function show() { root.classList.remove('off'); document.getElementById('baOpenBtn').style.display = 'none'; input.focus(); }
function hide() { root.classList.add('off'); document.getElementById('baOpenBtn').style.display = ''; }
function newChat() { if (busy) return; pending = null; log.firstChild.innerHTML = ''; root.classList.add('empty'); input.focus(); }

function build() {
  document.head.appendChild(el('style', '', css));
  root = el('div', 'empty'); root.id = 'bloomAssist';
  root.innerHTML = `
    <div class="ba-top"><span class="nm">Integrity Bloom Assistant · beta</span><span>
      <button class="btn btn-g btn-sm" id="baNew">New chat</button> <button class="btn btn-s btn-sm" id="baFull">Open full app</button></span></div>
    <div class="ba-log"><div class="ba-col"></div></div>
    <div class="ba-hello">What would you like to work on today?</div>
    <div class="ba-bottom"><div class="ba-col">
      <div class="ba-box"><textarea id="baInput" rows="1" placeholder="Ask or tell me something, like “show me my leads”"></textarea><button id="baSend" title="Send">↑</button></div>
      <div class="ba-under"><label><input type="checkbox" id="baPractice"> Practice mode (nothing is saved)</label><span>Type “help” for examples · Ctrl+K switches to the full app</span></div>
    </div></div>`;
  document.body.appendChild(root);
  const openBtn = button('✦ Assistant', 'btn-p', show); openBtn.id = 'baOpenBtn'; openBtn.style.display = 'none';
  document.body.appendChild(openBtn);
  log = root.querySelector('.ba-log'); input = root.querySelector('#baInput');
  root.querySelector('#baSend').onclick = send;
  root.querySelector('#baFull').onclick = hide;
  root.querySelector('#baNew').onclick = newChat;
  const box = root.querySelector('#baPractice');
  box.checked = practice;
  box.onchange = () => {
    practice = box.checked;
    try { localStorage.setItem('assist_practice', practice ? 'on' : 'off'); } catch (_) {}
    log.querySelectorAll('.ba-confirm').forEach(b => b.textContent = practice ? 'Confirm (practice)' : 'Confirm');
  };
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; });
  // Caught first, so the app's own shortcuts don't fire while the assistant is on screen
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); root.classList.contains('off') ? show() : hide(); return; }
    if (root.classList.contains('off')) return;
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && e.target === input) { e.preventDefault(); send(); }
  }, true);
  setTimeout(() => input.focus(), 300);
}
build();

window.Assistant = { show, hide, parse, classify, handle, confirm: () => confirm(pending), setPractice: v => { practice = v; }, render, turn };
})();

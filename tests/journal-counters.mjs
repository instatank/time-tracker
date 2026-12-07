// Behavioural sim for the Daily Journal ± counters (added 2026-12-07).
//
// Runs the REAL source out of index.html — the fenced journal-counters block
// plus the real saveDailyJournalSilent — against a fake DOM and fake storage.
// No browser, no network. `node tests/journal-counters.mjs`.
//
// What it pins:
//   1. + / − move the value, it can go below zero, and returning to 0 removes
//      the key (so "untouched" and "netted to zero" read the same).
//   2. An entry holding only a non-zero counter is NOT empty (it gets saved);
//      one holding only zeros IS empty (a never-saved draft is not written).
//   3. An entry that already exists and is stepped back to empty is STILL
//      written. Before this, the empty-draft guard skipped the write, so the
//      cloud kept the old value and the next sync brought it back.
//   4. Hidden counters don't render; with none enabled the row disappears.
//   5. Labels are escaped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function slice(startMarker, endMarker, inclusiveEnd = false) {
  const i0 = html.indexOf(startMarker);
  const i1 = html.indexOf(endMarker, i0 + 1);
  if (i0 === -1 || i1 === -1) throw new Error('FAIL: markers not found: ' + startMarker);
  return html.slice(i0, inclusiveEnd ? i1 + endMarker.length : i1);
}
const countersSrc = slice('// ── BEGIN journal-counters ──', '// ── END journal-counters ──');
const saveSrc = slice('window.saveDailyJournalSilent = function() {', '\n};\n', true);

let failures = 0;
function ok(cond, msg) {
  if (cond) console.log('ok   ' + msg);
  else { console.log('FAIL ' + msg); failures++; }
}

function make({ counters, journals = [], draft }) {
  const wrap = { innerHTML: '', style: { display: '' } };
  const env = { synced: [], localSaves: 0, uses: 0, label: '' };
  const window = {};
  const factory = new Function('window', 'env', 'wrap', 'cfg', 'journals', 'draft', `
    let djCountersConfig = cfg;
    let dailyJournals = journals;
    let dailyDraftEntry = draft;
    let editingDailyDate = draft ? draft.date : null;
    let captureFormTags = new Set();
    let dailyFormVoiceNotes = [], dailyFormAttachments = [];
    const activeTab = 'today';
    const SK = { DAILY_JOURNAL: 'dj' };
    const document = { getElementById: id => id === 'f-daily-counters' ? wrap : null };
    function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
    function activeDjCounters() { return (djCountersConfig.counters || []).filter(c => c && c.id && c.enabled !== false); }
    function noteUse() { env.uses++; }
    function liveAttachments(a) { return (a || []).filter(x => !x.deletedAt); }
    function isTrashed(x) { return !!(x && x.deletedAt); }
    function extractTags() { return []; }
    function normalizeTag(t) { return t; }
    function addToTagHistory() {}
    function nowISTIso() { return '2026-12-07T10:00:00'; }
    function saveLocal() { env.localSaves++; }
    function syncDailyJournalDoc(e) { env.synced.push(JSON.parse(JSON.stringify(e))); }
    function setDailyAutoSavedLabel(t) { env.label = t; }
    function renderMain() {}
    // In a browser, window.x = fn also makes bare x resolve; mirror that.
    const saveDailyJournalSilent = () => window.saveDailyJournalSilent();
    ${countersSrc}
    ${saveSrc}
    return { renderDailyCounters, isDailyEntryEmpty, get draft() { return dailyDraftEntry; }, get journals() { return dailyJournals; } };
  `);
  const api = factory(window, env, wrap, { counters }, journals, draft);
  return { api, env, wrap, window };
}

const DEFAULTS = [
  { id: 'superior_inferior', label: 'Superior/Inferior', enabled: true },
  { id: 'negative_scenario', label: 'Negative Scenario', enabled: true },
];
const freshDraft = () => ({ id: '2026-12-07', date: '2026-12-07', thoughts: '', reflection: '', tasks: [], tags: [] });

// ── 1 + 2: stepping, negatives, zero removes the key, first save ─────────────
{
  const { api, env, wrap, window } = make({ counters: DEFAULTS.map(c => ({ ...c })), draft: freshDraft() });
  api.renderDailyCounters();
  ok(wrap.style.display === '' && (wrap.innerHTML.match(/dj-ctr-row/g) || []).length === 2, 'two default counters render');
  ok(/Superior\/Inferior/.test(wrap.innerHTML) && /Negative Scenario/.test(wrap.innerHTML), 'default labels render');
  ok((wrap.innerHTML.match(/>0</g) || []).length === 2, 'both start at 0');

  window.bumpDailyCounter('superior_inferior', 1);
  ok(env.synced.length === 1 && env.synced[0].counters.superior_inferior === 1, 'first + on a fresh draft saves (counter-only entry is not empty)');
  ok(api.journals.length === 1, 'draft promoted into dailyJournals on first save');
  window.bumpDailyCounter('superior_inferior', 1);
  window.bumpDailyCounter('superior_inferior', 1);
  ok(api.draft.counters.superior_inferior === 3, '+ + + → 3');
  window.bumpDailyCounter('negative_scenario', -1);
  window.bumpDailyCounter('negative_scenario', -1);
  ok(api.draft.counters.negative_scenario === -2, 'can go below zero (− − → -2)');
  ok(/>-2</.test(wrap.innerHTML) && />3</.test(wrap.innerHTML), 'rendered values follow the taps');
  window.bumpDailyCounter('negative_scenario', 1);
  window.bumpDailyCounter('negative_scenario', 1);
  ok(!('negative_scenario' in api.draft.counters), 'back to 0 removes the key');
  ok(env.uses === 7, 'each tap counts one use');
}

// ── 3: existing entry stepped back to empty still writes ─────────────────────
{
  const saved = { ...freshDraft(), counters: { superior_inferior: 1 } };
  const journals = [saved];
  const { api, env, window } = make({ counters: DEFAULTS.map(c => ({ ...c })), journals, draft: saved });
  window.bumpDailyCounter('superior_inferior', -1);
  ok(env.synced.length === 1, 'existing entry stepped back to empty is still synced (cloud would keep the stale 1 otherwise)');
  ok(env.synced[0] && !(env.synced[0].counters || {}).superior_inferior, 'and the synced copy carries the zeroed counter');
}
{
  // A never-saved empty draft: the stub-prevention guard must still hold.
  const w = make({ counters: DEFAULTS, draft: freshDraft() });
  const api = w.api;
  w.window.saveDailyJournalSilent();
  ok(w.env.synced.length === 0 && w.env.label === 'Empty', 'a never-saved empty draft is still not written');
  ok(api.isDailyEntryEmpty({ counters: { a: 0 } }) === true, 'zeros-only counters map counts as empty');
  ok(api.isDailyEntryEmpty({ counters: { a: -1 } }) === false, 'a negative counter counts as content');
}

// ── 4 + 5: hidden counters, none enabled, escaping ───────────────────────────
{
  const { api, wrap } = make({
    counters: [{ id: 'a', label: 'Shown <b>', enabled: true }, { id: 'b', label: 'Hidden', enabled: false }],
    draft: freshDraft(),
  });
  api.renderDailyCounters();
  ok((wrap.innerHTML.match(/dj-ctr-row/g) || []).length === 1 && !/Hidden/.test(wrap.innerHTML), 'hidden counter is not rendered');
  ok(/Shown &lt;b&gt;/.test(wrap.innerHTML) && !/<b>/.test(wrap.innerHTML), 'label is escaped');
}
{
  const { api, wrap } = make({ counters: DEFAULTS.map(c => ({ ...c, enabled: false })), draft: freshDraft() });
  wrap.innerHTML = 'stale';
  api.renderDailyCounters();
  ok(wrap.style.display === 'none' && wrap.innerHTML === '', 'all counters hidden → row disappears (feature off)');
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
console.log('journal-counters: all assertions passed');

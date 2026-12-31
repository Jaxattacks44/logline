import { TONES } from './constants.js';
import * as S from './store.js';
import { sampleYear } from './sample.js';
import { env } from './env.js';
import { viewPeople } from './people.js';
import { enablePush, disablePush, refreshPush } from './push.js';
import { episodeText, episodePng } from './share.js';
import { makeBackup, readBackup } from './backup.js';
import { dayKey, hhmm, fromKey, dayOfYear, monthName, at, nextCheckin, pad, promptFor, weekOf } from './dates.js';
import { recap } from './recap.js';
import { pendingWrap } from './wraps.js';

const $ = (s) => document.querySelector(s);
// All user text goes through textContent, never innerHTML.
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((c) => c != null && c !== false));
  return el;
}

let view = 'now';
let busy = ''; // the loading message while Groq is working
let shareFor = null, shareBlob = null;
let openDay = null;

const today = () => dayKey(new Date());
// In demo mode after 2026, "today" is the last day of the sample year.
const stageDay = () => (S.demo && new Date().getFullYear() !== 2026 ? '2026-12-31' : today());
const logsFor = (prefix) => S.data.logs
  .map((l) => ({ ...l, d: new Date(l.logged_at) }))
  .filter((l) => dayKey(l.d).startsWith(prefix))
  .sort((a, b) => a.d - b.d)
  .map((l) => ({ id: l.id, content: l.content, time: hhmm(l.d), date: dayKey(l.d) }));
// Deleted episodes stay behind as blank markers so they sync and aren't rewritten.
const allEpisodes = () => S.data.episodes.filter((e) => !e.deleted);
const episodesFor = (prefix) => allEpisodes().filter((e) => e.date.startsWith(prefix)).sort((a, b) => a.date.localeCompare(b.date));
const runtime = (date) => `${Math.min(18 + logsFor(date).length * 3, 61)} MIN`;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600);
}

async function generate(kind, input) {
  const headers = { 'content-type': 'application/json' };
  const token = (await S.sb?.auth.getSession())?.data.session?.access_token;
  if (token) headers.authorization = `Bearer ${token}`;
  let r;
  try {
    r = await fetch('/api/generate', { method: 'POST', headers, body: JSON.stringify({ kind, input: { display_name: S.settings.display_name.trim(), ...input } }), signal: AbortSignal.timeout(35000) });
  } catch (e) {
    throw new Error(!navigator.onLine ? 'You’re offline. Your check-ins are safe; generate again when you’re back.' : e.name === 'TimeoutError' ? 'The generator took too long. Try again.' : 'Could not reach the generator. Try again.');
  }
  const body = await r.json().catch(() => null);
  if (r.ok && body?.result) return body.result;
  if (body?.error) throw new Error(body.error);
  if (r.status === 404) throw new Error('The generator function isn’t deployed. Deploy from Git or your host’s command-line tool, not drag-and-drop.');
  if (r.status === 429) throw new Error('Too many requests. Wait a minute and try again.');
  throw new Error(`The generator failed (${r.status}). Try again.`);
}

// Run one generation at a time. Failures stay on screen until dismissed.
let error = '';
async function run(job, label = 'SYNTHESIZING EPISODE') {
  if (busy) return false;
  busy = label; error = ''; render();
  let ok = true;
  try { await job(S.data); } catch (e) { console.error(e); error = e.message; ok = false; }
  busy = ''; render();
  return ok;
}

// An even spread across the list, to stay inside Groq's token limits.
const sample = (a, n) => (a.length <= n ? a : Array.from({ length: n }, (_, i) => a[Math.round((i * (a.length - 1)) / (n - 1))]));

async function cutEpisode(date, data = S.data) {
  const logs = logsFor(date).map(({ content, time }) => ({ content, time })).slice(-100);
  if (!logs.length) return;
  const ep = await generate('episode', { logs, tone: S.settings.tone, date, previous: recap(data.episodes, date) });
  if (data === S.data) S.put('episodes', { date, ...ep });
}

async function cutSeries(month, data = S.data) {
  const logs = sample(logsFor(month), 120).map(({ content, time, date }) => ({ content, time: `${date.slice(8)} ${time}` }));
  const episode_titles = episodesFor(month).map((e) => e.title.slice(0, 120));
  const s = await generate('series', { month, logs, episode_titles });
  if (data === S.data) S.put('series', { month, ...s });
}

const monthsWithLogs = (year) => [...new Set(logsFor(String(year)).map((l) => l.date.slice(0, 7)))];

// One request for the whole year, including any seasons not written yet.
async function cutShow(year) {
  await run(async (data) => {
    const months = monthsWithLogs(year).map((month) => ({
      month,
      title: data.series.find((s) => s.month === month)?.title.slice(0, 120),
      logs: sample(logsFor(month), 10).map(({ content, time, date }) => ({ content, time: `${date.slice(8)} ${time}` })),
    }));
    const { seasons, ...show } = await generate('show', { year, months });
    if (data !== S.data) return;
    for (const s of seasons) S.put('series', s);
    S.put('shows', { year, ...show });
  }, 'SYNTHESIZING SHOW');
}

const episodeInfo = (e) => ({
  ...e, number: dayOfYear(e.date), runtime: e.by ? null : runtime(e.date), toneName: TONES[e.tone] || e.tone,
  dateText: fromKey(e.date).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
});

// The image is drawn when the menu opens, so iOS still counts the Save tap as a user gesture.
function toggleShare(e) {
  shareFor = shareFor === e.id ? null : e.id;
  shareBlob = null;
  if (shareFor) episodePng(episodeInfo(e)).then((b) => { if (shareFor === e.id) { shareBlob = b; render(); } }).catch(() => toast('Could not draw the image.'));
  render();
}

async function copyText(e) {
  const text = episodeText(episodeInfo(e));
  try { await navigator.clipboard.writeText(text); } catch {
    const t = h('textarea', {}); t.value = text; document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove();
    if (!ok) return toast('Copy is blocked in this browser.');
  }
  shareFor = null; render(); toast('Copied.');
}

async function saveImage(e) {
  const name = `logline-ep${dayOfYear(e.date)}-${e.date}.png`;
  const file = new File([shareBlob], name, { type: 'image/png' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (err) { if (err.name !== 'AbortError') download(shareBlob, name); }
  } else download(shareBlob, name);
}

async function shareText(text) {
  if (navigator.share) {
    try { return await navigator.share({ text }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { toast('Sharing is blocked in this browser.'); }
}

function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function episodeCard(e) {
  const x = episodeInfo(e);
  return h('article', { class: 'card episode' },
    h('div', { class: 'meta' }, h('span', {}, `EP. ${x.number}`), h('span', {}, x.dateText)),
    h('h2', {}, `“${e.title}”`),
    e.by && h('div', { class: 'label' }, `STARRING ${e.by.toUpperCase()}`),
    (e.rating || e.mvp_log) && h('div', { class: 'cut' },
      e.rating && h('span', { class: 'badge-cut' }, e.rating),
      e.mvp_log && h('span', { class: 'badge-cut mvp' }, `MVP LOG: ${e.mvp_log}`)),
    h('div', { class: 'tags' }, h('span', { class: 'tag' }, e.genre_tag), x.runtime && h('span', { class: 'tag' }, x.runtime), h('span', { class: 'tag' }, x.toneName)),
    h('p', {}, e.body),
    e.teaser && h('p', { class: 'hint' }, `NEXT TIME: ${e.teaser}`),
    h('div', { class: 'share' },
      h('button', { class: 'mini', 'aria-expanded': String(shareFor === e.id), onclick: () => toggleShare(e) }, 'Share'),
      shareFor === e.id && [
        h('button', { class: 'mini', onclick: () => copyText(e) }, 'Copy Text'),
        h('button', { class: 'mini', disabled: !shareBlob, onclick: () => saveImage(e) }, 'Save Image')],
      !e.by && h('button', { class: 'mini star', 'aria-pressed': String(!!e.favorite), onclick: () => {
        document.activeElement.blur();
        S.put('episodes', { ...e, favorite: !e.favorite }); render();
      } }, e.favorite ? '★ Favorite' : '☆ Favorite'),
      !e.by && h('button', { class: 'mini', onclick: () => deleteEpisode(e) }, 'Delete')));
}

function deleteEpisode(e) {
  if (!confirm(`Delete “${e.title}”? Your check-ins stay, and you can cut a new episode for that day.`)) return;
  document.activeElement.blur();
  shareFor = null;
  S.put('episodes', { date: e.date, title: '', body: '', genre_tag: null, tone: e.tone, rating: null, mvp_log: null, teaser: null, favorite: false, deleted: true });
  render();
  toast('Episode deleted.');
}

// With `ep`, the pills recut today's episode in the tapped genre straight away.
function tonePicker(day, ep) {
  const current = ep ? ep.tone : S.settings.tone;
  return h('div', { class: ep ? 'chips compact' : 'chips', role: 'group', 'aria-label': 'Genre' }, Object.entries(TONES).map(([k, v]) =>
    h('button', { class: 'chip', disabled: !!busy, 'aria-pressed': String(current === k), onclick: () => {
      S.saveSettings({ tone: k });
      updatePush();
      if (ep && k !== ep.tone && logsFor(day).length) run((d) => cutEpisode(day, d)); else render();
    } }, v)));
}

function stats() {
  const days = new Set(logsFor('').map((l) => l.date));
  const d = fromKey(stageDay());
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1); // today isn't over yet
  let streak = 0;
  while (days.has(dayKey(d))) { streak++; d.setDate(d.getDate() - 1); }
  return h('div', { class: 'stats mono', 'aria-label': 'Your telemetry' },
    h('span', {}, `EP. ${pad(allEpisodes().length)}`), h('span', {}, `${streak}-DAY STREAK`), h('span', {}, `${S.data.logs.length} LOGS`));
}

function onboarding() {
  const input = h('input', { id: 'who', maxlength: 30, placeholder: 'Your name', autocomplete: 'given-name', required: true, 'aria-label': 'Your name' });
  return h('form', { class: 'card onboard', onsubmit: (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    S.saveSettings({ display_name: input.value.trim() });
    updatePush();
    document.activeElement.blur(); render();
  } }, h('div', { class: 'label' }, 'WHO’S THE STAR OF THIS SHOW?'), input, h('button', { class: 'ghost' }, 'Cast me'));
}

function viewNow() {
  const day = stageDay();
  const logs = logsFor(day);
  const ep = allEpisodes().find((e) => e.date === day);
  return [
    !S.settings.display_name && !S.demo && onboarding(),
    h('ol', { class: 'feed' }, logs.length ? [...logs].reverse().map((l) => h('li', {},
      h('time', {}, l.time), h('span', {}, l.content),
      h('button', { class: 'x', 'aria-label': `Delete ${l.content}`, onclick: () => { S.removeLog(l.id); render(); } }, '×')))
      : h('li', { class: 'empty' }, 'Nothing on tape yet. What’s happening?')),
    h('section', {},
      h('div', { class: 'label' }, `TONIGHT’S EPISODE · DROPS ${S.settings.drop}`),
      !ep && tonePicker(day),
      !ep && h('button', { class: 'primary', disabled: !!busy || !logs.length, onclick: () => run((d) => cutEpisode(day, d)) }, 'Generate Episode'),
      ep && [episodeCard(ep), tonePicker(day, ep),
        h('button', { class: 'ghost', disabled: !!busy || !logs.length, onclick: () => run((d) => cutEpisode(day, d)) }, 'Recut Episode')]),
  ];
}

const find = { q: '', season: '', week: '', fav: false };
const filtering = () => find.q.trim() || find.season || find.week || find.fav;

function episodeRow(e, keep) {
  return h('div', {},
    h('button', { class: 'row', 'aria-expanded': String(openDay === e.date), onclick: () => { document.activeElement.blur(); openDay = openDay === e.date ? keep : e.date; render(); } },
      h('span', { class: 'mono' }, `EP. ${dayOfYear(e.date)}`), h('span', {}, `${e.favorite ? '★ ' : ''}${e.title}`)),
    openDay === e.date && episodeCard(e));
}

function results() {
  const words = find.q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = episodesFor(find.season).filter((e) => (!find.fav || e.favorite) && (!find.week || weekOf(e.date) === find.week)
    && words.every((w) => `${e.title} ${e.body} ${e.genre_tag} ${e.mvp_log || ''} ep. ${dayOfYear(e.date)}`.toLowerCase().includes(w))).reverse();
  return [h('p', { class: 'empty', role: 'status' }, `${hits.length} episode${hits.length === 1 ? '' : 's'}`), ...hits.slice(0, 60).map((e) => episodeRow(e, null))];
}

function archive(body) {
  const months = [...new Set(allEpisodes().map((e) => e.date.slice(0, 7)))].sort().reverse();
  const weeks = [...new Set(episodesFor(find.season).map((e) => weekOf(e.date)))].reverse();
  const label = (w) => `Week of ${fromKey(w).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return h('div', { class: 'archive' },
    h('input', { type: 'search', value: find.q, placeholder: 'Search episodes', 'aria-label': 'Search episodes', oninput: (ev) => { find.q = ev.target.value; body(); } }),
    h('div', { class: 'filters' },
      h('select', { 'aria-label': 'Season', onchange: (ev) => { find.season = ev.target.value; find.week = ''; render(); } },
        h('option', { value: '' }, 'All seasons'), months.map((m) => h('option', { value: m, selected: m === find.season }, `${monthName(m)} ${m.slice(0, 4)}`))),
      h('select', { 'aria-label': 'Week', onchange: (ev) => { find.week = ev.target.value; render(); } },
        h('option', { value: '' }, 'All weeks'), weeks.map((w) => h('option', { value: w, selected: w === find.week }, label(w)))),
      h('button', { class: 'chip', 'aria-pressed': String(find.fav), onclick: () => { document.activeElement.blur(); find.fav = !find.fav; render(); } }, '★ Favorites')));
}

function viewSeries() {
  const months = [...new Set([...logsFor('').map((l) => l.date.slice(0, 7)), ...S.data.series.map((s) => s.month)])].sort().reverse();
  if (!months.length) return [h('p', { class: 'empty' }, 'Nothing on tape yet. Log something on the Now tab, or load the sample year below.')];
  const seasons = () => months.map((m) => {
    const s = S.data.series.find((x) => x.month === m);
    const eps = episodesFor(m);
    const moments = [eps[0], eps[Math.floor(eps.length / 2)], eps.at(-1)].filter((e, i, a) => e && a.indexOf(e) === i);
    return h('article', { class: 'card' },
      h('div', { class: 'meta' }, h('span', {}, `SERIES ${+m.slice(5)} · ${monthName(m).toUpperCase()}`), h('span', {}, `${m.slice(0, 4)} · ${eps.length} EP`)),
      s && [h('h2', {}, s.title), h('p', {}, s.summary),
        h('div', { class: 'tags' }, s.recurring_themes.map((t) => h('span', { class: 'tag' }, t))),
        moments.length > 0 && h('div', { class: 'label' }, 'TOP MOMENTS'),
        h('ul', { class: 'moments' }, moments.map((e) => h('li', {}, h('span', { class: 'mono' }, `EP. ${dayOfYear(e.date)}`), ` ${e.title}`)))],
      h('button', { class: s ? 'ghost' : 'primary', disabled: !!busy || !logsFor(m).length, onclick: () => run((d) => cutSeries(m, d), 'SYNTHESIZING SEASON') }, s ? 'Remix season' : 'Mash up this season'),
      eps.length > 0 && h('details', { open: openDay?.startsWith(m), ontoggle: (ev) => { if (!ev.target.open && openDay?.startsWith(m)) openDay = null; } },
        h('summary', {}, 'Episodes'),
        [...eps].reverse().map((e) => episodeRow(e, `${m}-`))));
  });
  const list = h('div', {});
  const body = () => list.replaceChildren(...(filtering() ? results() : seasons()).flat().filter(Boolean));
  body();
  return [allEpisodes().length > 0 && archive(body), list];
}

function viewShow() {
  const years = [...new Set([...logsFor('').map((l) => +l.date.slice(0, 4)), ...S.data.shows.map((s) => s.year)])].sort().reverse();
  if (!years.length) return [stats(), h('p', { class: 'empty' }, 'Your Show appears once you have a check-in. Load the sample year below for a preview.')];
  return [stats(), ...years.map((y) => {
    const show = S.data.shows.find((s) => s.year === y);
    const seasons = S.data.series.filter((s) => s.month.startsWith(String(y))).sort((a, b) => a.month.localeCompare(b.month));
    return h('section', {},
      show && h('article', { class: 'poster' },
        h('div', { class: 'label' }, 'TALO LABS PRESENTS'),
        h('h2', {}, show.title),
        h('div', { class: 'orbit', 'aria-hidden': 'true' }),
        h('p', {}, show.recap),
        h('ol', { class: 'arc' }, seasons.map((s) => h('li', {}, h('span', { class: 'mono' }, `S${pad(+s.month.slice(5))}`), h('span', {}, h('b', {}, s.title), h('small', {}, (s.recurring_themes || []).slice(0, 3).join(' · ')))))),
        h('div', { class: 'label' }, `${seasons.length} SEASONS · ${logsFor(String(y)).length} CHECK-INS · ${y}`)),
      h('button', { class: show ? 'ghost' : 'primary', disabled: !!busy, onclick: () => cutShow(y) }, show ? `Remaster ${y} Show` : `Make the ${y} Show`));
  })];
}

function field(label, control) { return h('label', { class: 'field' }, h('span', {}, label), control); }
const select = (value, options, onchange) => h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));

let pushBusy = false, pushNote = '';
async function toggleNotify() {
  if (pushBusy) return;
  pushBusy = true; pushNote = '';
  try {
    if (S.settings.notify) { await disablePush(); S.saveSettings({ notify: false }); }
    else { await enablePush(); S.saveSettings({ notify: true }); }
  } catch (e) { pushNote = e.message; }
  pushBusy = false; render();
}

// Send new cadence or drop time to the server.
const updatePush = () => refreshPush().then(() => { if (pushNote) { pushNote = ''; render(); } })
  .catch((e) => { pushNote = e.message; render(); });

function pushHint() {
  if (pushNote) return pushNote;
  const s = S.settings;
  if (!s.notify) return 'Turn on to get reminders even when Logline is closed.';
  const every = { '1h': 'Check-ins every hour, 08:00–22:00', '2h': 'Check-ins every 2 hours, 08:00–22:00', '3x': 'Check-ins at 09:00, 13:00 and 18:00', off: 'No check-ins' }[s.cadence];
  return `Push is on for this device, even when Logline is closed. ${every}. Episode drop at ${s.drop}.`;
}

function exportBackup() {
  const blob = new Blob([JSON.stringify(makeBackup(S.data, S.settings.display_name), null, 2)], { type: 'application/json' });
  download(blob, `logline-backup-${today()}.json`);
}

async function importBackup(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error('That file is too large to be a Logline backup.');
    const b = readBackup(await file.text());
    if (!confirm(`Restore ${b.logs.length} logs and ${b.episodes.length} episodes? Matching days are overwritten. Nothing is deleted.`)) return;
    S.importRows(b);
    if (b.display_name) S.saveSettings({ display_name: b.display_name });
    render();
    toast(S.storageFull ? 'Storage is full: not everything was kept.' : 'Backup restored.');
  } catch (e) { error = e.message; render(); }
}

function backup() {
  const picker = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => importBackup(e.target) });
  return h('section', { class: 'backup' },
    h('button', { class: 'mini', disabled: S.demo, onclick: exportBackup }, 'Export Backup (.json)'),
    h('button', { class: 'mini', disabled: S.demo || !!busy, onclick: () => picker.click() }, 'Import Backup'),
    picker,
    S.demo && h('p', { class: 'hint' }, 'Exit the sample year to back up your own tape.'));
}

const quietInput = (key) => h('input', { type: 'time', value: S.settings[key], onchange: (e) => { S.saveSettings({ [key]: e.target.value }); schedule(); render(); updatePush(); } });

function viewSetup() {
  const s = S.settings;
  const auth = () => {
    if (!S.sb) return h('p', { class: 'hint' }, env.VITE_SUPABASE_URL ? 'Connecting…' : 'Accounts are off. Everything stays on this device. Add the VITE_SUPABASE variables in Cloudflare to sync.');
    if (S.user) return [h('p', {}, `Signed in as ${S.user.email}`), h('button', { class: 'ghost', onclick: () => S.sb.auth.signOut() }, 'Sign out')];
    const email = h('input', { type: 'email', placeholder: 'email', autocomplete: 'email', required: true });
    const pass = h('input', { type: 'password', placeholder: 'password (8+ characters)', autocomplete: 'current-password', minlength: 8, required: true });
    return h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const signUp = e.submitter?.value === 'up';
      const creds = { email: email.value, password: pass.value };
      const { data, error } = await (signUp ? S.sb.auth.signUp(creds) : S.sb.auth.signInWithPassword(creds));
      if (error) toast(error.message); else if (signUp && !data.session) toast('Check your email to confirm, then sign in.');
    } }, email, pass, h('button', { class: 'primary', value: 'in' }, 'Sign in'), h('button', { class: 'ghost', value: 'up' }, 'Create account'));
  };
  return [
    h('section', { class: 'card' }, h('div', { class: 'label' }, 'CAST'),
      field('Your name', h('input', { value: s.display_name, maxlength: 30, placeholder: 'You', onchange: (e) => { S.saveSettings({ display_name: e.target.value.trim() }); updatePush(); } })),
      h('p', { class: 'hint' }, 'When you generate, your name and check-ins are sent to Groq to write the story.')),
    h('section', { class: 'card' }, h('div', { class: 'label' }, 'REMINDERS (OPTIONAL)'),
      field('Check-ins', select(s.cadence, [['1h', 'Every hour'], ['2h', 'Every 2 hours'], ['3x', '3× a day'], ['off', 'Off']], (v) => { S.saveSettings({ cadence: v }); schedule(); render(); updatePush(); })),
      field('Episode drop', h('input', { type: 'time', value: s.drop, onchange: (e) => { if (e.target.value) { S.saveSettings({ drop: e.target.value }); render(); updatePush(); } } })),
      field('Quiet from', quietInput('quietStart')),
      field('Quiet until', quietInput('quietEnd')),
      (s.quietStart || s.quietEnd) && h('button', { class: 'mini', onclick: () => { S.saveSettings({ quietStart: '', quietEnd: '' }); schedule(); render(); updatePush(); } }, 'Clear quiet hours'),
      h('p', { class: 'hint' }, 'Check-in alerts pause between these times. The Episode drop still arrives.'),
      h('button', { class: 'ghost', onclick: toggleNotify }, s.notify ? 'Notifications on · turn off' : 'Turn on notifications'),
      h('p', { class: 'hint', role: 'status' }, pushHint())),
    h('section', { class: 'card' }, h('div', { class: 'label' }, 'ACCOUNT'), auth(), S.syncError && h('p', { class: 'hint' }, `Sync: ${S.syncError}`)),
    backup(),
  ];
}

function render() {
  const views = { now: viewNow, series: viewSeries, show: viewShow, find: () => viewPeople({ h, episodeCard, render, shareText }), setup: viewSetup };
  // Don't wipe a half-typed sign-in when a background sync finishes.
  if (!($('#view').contains(document.activeElement) && document.activeElement.tagName === 'INPUT'))
    $('#view').replaceChildren(...views[view]().flat().filter(Boolean));
  $('#composer').hidden = view !== 'now';
  $('#synth').hidden = !busy;
  $('#synth-text').textContent = busy ? `${busy}...` : '';
  $('#error').hidden = !error;
  $('#error-text').textContent = error;
  document.querySelectorAll('nav button').forEach((b) => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  $('#demo').textContent = S.demo ? 'Exit sample year' : 'Load Sample Year';
  $('#banner').hidden = !(S.demo || S.storageFull);
  $('#banner').textContent = S.demo ? 'SAMPLE YEAR · made-up check-ins, nothing is saved' : 'DEVICE STORAGE FULL · new entries may not be kept';
  tick();
}

let due = null;
function schedule() { due = nextCheckin(S.settings.cadence, new Date(), S.settings.quietStart, S.settings.quietEnd); }

function tick() {
  const now = new Date();
  $('#clock').textContent = `${hhmm(now)}:${pad(now.getSeconds())}`;
  $('label[for=log]').textContent = promptFor(now).toUpperCase();
  const badge = $('#next');
  if (!due) { badge.textContent = 'REMINDERS OFF'; return; }
  const secs = Math.max(0, Math.ceil((due - now) / 1000));
  badge.textContent = `NEXT CHECK-IN T−${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs / 60) % 60)}:${pad(secs % 60)}`;
}

// The drop: cut tonight's episode, and catch up on days missed while closed.
let dropped = '', dropping = false;
async function dropCheck() {
  if (S.demo || busy || dropping) return;
  const now = new Date(), t = today();
  const passed = now >= at(now, S.settings.drop);
  let missing = [...new Set(logsFor('').map((l) => l.date))]
    .filter((d) => (d < t || (d === t && passed)) && !S.data.episodes.some((e) => e.date === d)).sort().slice(-7);
  if (!missing.length) return;
  const key = `${S.owner}:${missing.join()}`;
  if (key === dropped) return;
  // With push on, the server writes tonight's episode, so give it a few minutes first.
  if (S.user && S.settings.notify && missing.includes(t) && now - at(now, S.settings.drop) < 180000) return;
  dropped = key;
  dropping = true;
  await S.sync(); // it may already have been written elsewhere
  dropping = false;
  missing = missing.filter((d) => !S.data.episodes.some((e) => e.date === d));
  if (!missing.length) return;
  const ok = await run(async (data) => { for (const d of missing) if (data === S.data) await cutEpisode(d, data); });
  if (ok && missing.includes(t)) { toast('Tonight’s episode just dropped.'); }
}

// The month and year wrap themselves up: on the last night, or on the next visit.
const wrapTried = new Set();
let wrapping = false, nextWrap = 0;
async function wrapCheck() {
  if (S.demo || busy || dropping || wrapping || Date.now() < nextWrap) return;
  const pending = () => {
    const now = new Date();
    // With push on, the server does this just after the drop, so give it time first.
    const wait = S.user && S.settings.notify ? 15 * 60000 : 60000;
    return pendingWrap(S.data, { today: today(), closing: now - at(now, S.settings.drop) >= wait, tried: wrapTried, owner: S.owner });
  };
  if (!pending()) return;
  wrapping = true;
  await S.sync(); // it may already have been written elsewhere
  const job = busy ? null : pending();
  if (job) {
    wrapTried.add(job.key);
    nextWrap = Date.now() + 65000; // one story a minute stays inside Groq's free limit
    if (job.kind === 'series') {
      if (await run((d) => cutSeries(job.month, d), 'SYNTHESIZING SEASON')) toast(`Your ${monthName(job.month)} season is ready.`);
    } else await cutShow(job.year);
  }
  wrapping = false;
}

function beat() {
  if (due && new Date() >= due) {
    schedule();
  }
  if (beat.day !== today()) { beat.day = today(); render(); }
  dropCheck().then(wrapCheck); tick();
}

const MOODS = [['😄', 'great'], ['🙂', 'fine'], ['😴', 'sleepy'], ['😤', 'stressed'], ['🤩', 'hyped'], ['🍜', 'hungry']];

function logIt(content) {
  const input = $('#log');
  const when = new Date();
  if (S.demo) { const d = fromKey(stageDay()); when.setFullYear(d.getFullYear(), d.getMonth(), d.getDate()); }
  S.put('logs', { content, logged_at: when.toISOString() });
  input.value = '';
  render();
}

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const content = $('#log').value.trim().slice(0, 140);
  if (content) logIt(content);
});
// One tap logs the mood, along with anything already typed.
$('#moods').replaceChildren(...MOODS.map(([icon, word]) => h('button', { type: 'button', class: 'chip', onclick: () => {
  const typed = $('#log').value.trim().slice(0, 130);
  logIt(typed ? `${typed} ${icon}` : `feeling ${word} ${icon}`);
  toast(`Logged ${icon}`);
} }, `${icon} ${word}`)));
$('#error button').addEventListener('click', () => { error = ''; render(); });
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => { view = b.dataset.view; window.scrollTo(0, 0); document.activeElement.blur(); render(); }));
$('#demo').addEventListener('click', () => { openDay = null; S.setDemo(S.demo ? null : sampleYear()); toast(S.demo ? 'Sample 2026 loaded. Try Now, Series and Show.' : 'Back to your own tape.'); });

beat.day = today();
schedule(); render();
let account = null;
S.init(() => {
  if ((S.user?.id || null) !== account) { account = S.user?.id || null; updatePush(); S.sync().then(dropCheck); }
  render();
}).then(() => { updatePush(); if (!S.user) dropCheck(); });
setInterval(beat, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { beat(); S.sync(); } });
window.addEventListener('online', () => S.sync());
// Installed apps are resumed rather than reloaded, so look for a new version on return.
if ('serviceWorker' in navigator) {
  const hadWorker = !!navigator.serviceWorker.controller;
  let stale = false;
  const applyUpdate = () => {
    // Never reload over something half-typed or a story being written.
    const typing = [...document.querySelectorAll('input:not([type=time]):not([type=file])')].some((i) => i.value && i === document.activeElement);
    if (stale && !busy && !typing) { stale = false; location.reload(); }
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) { stale = true; applyUpdate(); } });
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { reg.update().catch(() => {}); applyUpdate(); } });
  }).catch(() => {});
}

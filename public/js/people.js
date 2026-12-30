// The Find tab: opt in to being found, look someone up by email, read their stories.
import * as S from './store.js';
import { monthName } from './dates.js';

let owner = null, mine = null, person = null, note = '', busy = false;

export function viewPeople({ h, episodeCard, render, shareText }) {
  if (!S.user) { owner = null; return [h('p', { class: 'empty' }, S.sb ? 'Sign in on the Setup tab to find people.' : 'Accounts aren’t connected.')]; }

  // Forget everything when the account changes.
  if (owner !== S.user.id) {
    owner = S.user.id; mine = null; person = null; note = ''; busy = false;
    load();
  }

  async function load() {
    const me = owner;
    const { data, error } = await S.sb.from('profiles').select('display_name, findable').eq('user_id', me).maybeSingle();
    if (me !== owner) return;
    if (error) note = 'Could not load your setting. Try again shortly.';
    mine = data || { findable: false, display_name: '' };
    const name = S.settings.display_name.trim();
    if (mine.findable && name && name !== mine.display_name) await save(true);
    render();
  }

  async function save(findable) {
    const row = { user_id: owner, findable, display_name: S.settings.display_name.trim().slice(0, 30) };
    const { error } = await S.sb.from('profiles').upsert(row);
    if (error) note = 'Could not save that. Try again.'; else { mine = row; note = ''; }
  }

  async function search(email) {
    if (busy) return;
    const me = owner;
    busy = true; person = null; note = 'SEARCHING...'; document.activeElement.blur(); render();
    let { data, error } = await S.sb.rpc('find_person', { p_email: email });
    if (!error && data.length) ({ data, error } = await S.sb.rpc('view_person', { p_user: data[0].user_id }));
    else if (!error) data = null;
    if (me !== owner) return;
    busy = false;
    person = data;
    note = error ? 'Search failed. Try again.' : data ? '' : 'No one found. Check the spelling, and ask them to switch on “Let people find me”.';
    render();
  }

  const input = h('input', { type: 'email', placeholder: 'their email', required: true, 'aria-label': 'Their email', autocomplete: 'off' });
  const by = person && (person.name || 'Someone');
  const textButton = (title, body) => h('div', { class: 'share' }, h('button', { class: 'mini', onclick: () => shareText(`${title}\n\n${body}\n\nLOGLINE · TALO LABS`) }, 'Share'));

  return [
    h('section', { class: 'card' },
      h('div', { class: 'label' }, 'YOUR VISIBILITY'),
      h('button', { class: 'ghost', disabled: !mine, 'aria-pressed': String(!!mine?.findable), onclick: async () => { await save(!mine.findable); render(); } },
        mine?.findable ? 'You can be found · turn off' : 'Let people find me'),
      h('p', { class: 'hint' }, 'When on, anyone signed in who types your exact email can read and share your episodes, seasons and Shows. They never see your check-ins.')),
    h('form', { class: 'card onboard', onsubmit: (e) => { e.preventDefault(); search(input.value); } },
      h('div', { class: 'label' }, 'FIND SOMEONE'), input, h('button', { class: 'primary', disabled: busy }, 'Search')),
    note && h('p', { class: 'empty', role: 'status' }, note),
    person && [
      h('h2', {}, by),
      !person.episodes.length && !person.series.length && !person.shows.length && h('p', { class: 'empty' }, 'No stories yet.'),
      person.shows.map((s) => h('article', { class: 'card' }, h('div', { class: 'meta' }, h('span', {}, 'SHOW'), h('span', {}, String(s.year))), h('h2', {}, s.title), h('p', {}, s.recap), textButton(s.title, s.recap))),
      person.series.map((s) => h('article', { class: 'card' }, h('div', { class: 'meta' }, h('span', {}, `SERIES · ${monthName(s.month).toUpperCase()}`), h('span', {}, s.month.slice(0, 4))), h('h2', {}, s.title), h('p', {}, s.summary), textButton(`${by} · ${s.title}`, s.summary))),
      person.episodes.map((e) => episodeCard({ ...e, by })),
    ],
  ].flat(2);
}

// The phone page for the case queue: a read-only list of the messages due and the draft of each. The link's fragment holds
// the secret (#a=case-queue&...); it never goes to a server. Drafts are never stored on the phone: they are drawn
// from memory and cleared when the page is hidden.
(async () => {
  const $ = (id) => document.getElementById(id);
  const say = (text, error = false) => { $('msg').textContent = text; $('msg').className = 'msg' + (error ? ' error' : ''); };
  const KEY = 'case-queue-link';

  let link = Protocol.parseLink(location.hash);
  if (link && link.app === 'case-queue') { try { localStorage.setItem(KEY, JSON.stringify(link)); } catch {} }
  else {
    link = null;
    try { const s = JSON.parse(localStorage.getItem(KEY)); link = Protocol.parseLink(Protocol.link({ page: '', secret: s.secret, relay: s.relay, name: s.name, app: 'case-queue' })); } catch { link = null; }
  }
  if (!link) { say('This link is not valid. Open the one the browser showed you, complete.', true); return; }
  $('who').textContent = link.name ? `Linked as ${link.name}` : '';

  const KINDS = [['holding', 'Holding'], ['first-contact', 'First contact'], ['closure', 'Closure']];
  const show = (detail) => { $('listView').hidden = detail; $('detailView').hidden = !detail; };
  const clearDetail = () => { $('dTitle').textContent = ''; $('dMeta').textContent = ''; $('dText').textContent = ''; };

  function drawList(state) {
    const list = $('list'); list.replaceChildren();
    if (!state.items.length) { const p = document.createElement('p'); p.textContent = `Nothing needs a message right now (${state.total} open cases).`; list.append(p); }
    for (const [kind, title] of KINDS) {
      const rows = state.items.filter((i) => i.kind === kind);
      if (!rows.length) continue;
      const h = document.createElement('h2'); h.textContent = `${title} (${rows.length})`; list.append(h);
      for (const i of rows) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'item';
        const n = document.createElement('b'); n.textContent = `${i.number}${i.name ? ' · ' + i.name : ''}`;
        const s = document.createElement('span'); s.className = 'muted'; s.textContent = i.subject;
        b.append(n, s);
        if (i.urgent) { const t = document.createElement('div'); t.className = 'tag'; t.textContent = 'Needs a real answer today'; b.append(t); }
        b.addEventListener('click', () => open(i.id));
        list.append(b);
      }
    }
    if (state.more) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = `${state.more} more on your Mac.`; list.append(p); }
    for (const r of state.review || []) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = `${r.number}: ${r.reason}`; list.append(p); }
  }

  const session = await PhoneSession.create(link, {
    onConnection: (s) => { const on = s === 'online'; $('dot').className = 'dot' + (on ? ' on' : ''); $('conn').textContent = on ? 'Connected' : 'Reconnecting…'; },
  });

  async function refresh(fresh = false) {
    say('Reading…');
    const state = await session.cases(fresh);
    if (!state) { say('Your Mac did not answer. Is the browser open on an OrgCS page?', true); return; }
    if (state.ok === false) { say(state.message || 'It did not work.', true); return; }
    say(''); drawList(state);
  }

  async function open(id) {
    show(true); clearDetail(); say('Reading…');
    const item = await session.caseItem(id);
    if (!item) { say('Your Mac did not answer.', true); show(false); return; }
    if (!item.ok) { say(item.message || 'Not available.', true); show(false); return; }
    say('');
    $('dTitle').textContent = `${item.number} · ${item.subject}`;
    $('dMeta').textContent = [item.name, item.to && 'to ' + item.to, item.status, item.lang === 'es' ? 'Spanish' : 'English'].filter(Boolean).join(' · ');
    $('dText').textContent = item.text;
  }

  $('back').addEventListener('click', () => { clearDetail(); show(false); say(''); });
  $('refresh').addEventListener('click', () => refresh(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearDetail(); });

  await session.start();
  await refresh();
})();

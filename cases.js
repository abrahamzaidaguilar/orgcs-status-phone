// The phone page for the case queue: the messages due and the draft of each. When the Mac allows it, you can edit a message
// and approve it (two confirmations for a first contact or a closure); the Mac checks it again and sends it when the browser is
// free. The link's fragment holds the secret (#a=case-queue&...); it never goes to a server. Drafts are never stored on the
// phone: they are drawn from memory and cleared when the page is hidden.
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
  let stateAt = 0, current = null, pollTimer = 0;
  const KIND_NAME = { holding: 'holding', 'first-contact': 'first-contact', closure: 'closure' };
  const stopPoll = () => { clearTimeout(pollTimer); pollTimer = 0; };
  const hideSend = () => { $('sendBar').hidden = true; $('confirm').hidden = true; $('after').hidden = true; $('dEdit').hidden = true; };
  const clearDetail = () => { stopPoll(); hideSend(); current = null; $('dTitle').textContent = ''; $('dMeta').textContent = ''; $('dText').textContent = ''; $('dEdit').value = ''; $('note').textContent = ''; };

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
    stateAt = state.at || 0;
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
    current = item;
    if (item.canSend) { $('dEdit').value = item.text; $('dEdit').hidden = false; $('dText').hidden = true; $('sendBar').hidden = false; $('note').textContent = 'You can edit the message. Your Mac sends it when you are not using the browser.'; }
    else { $('dText').textContent = item.text; $('dText').hidden = false; $('note').textContent = 'Read only here. Send it from your Mac.'; }
    const known = await session.sendStatus(id);
    if (known && known.state && known.state !== 'none') showStatus(known);
  }

  function showStatus(r) {
    const labels = { queued: 'Waiting for your browser to be free…', sending: 'Sending…', sent: 'Sent.', skipped: 'Not sent', failed: 'Not sent', rejected: 'Not accepted', cancelled: 'Cancelled.' };
    const text = (labels[r.state] || r.state) + (r.message && !/^(Sent\.|Sending…|Cancelled\.)$/.test(r.message) && r.state !== 'queued' ? ': ' + r.message : '');
    say(text, ['skipped', 'failed', 'rejected'].includes(r.state));
    $('after').hidden = r.state !== 'queued';
    $('sendBar').hidden = !current || !current.canSend || ['queued', 'sending', 'sent'].includes(r.state);
    if (['queued', 'sending'].includes(r.state) && current) { stopPoll(); const id = current.caseId; pollTimer = setTimeout(async () => { if (!current || current.caseId !== id) return; const next = await session.sendStatus(id); if (next && current && current.caseId === id) showStatus(next); else if (current && current.caseId === id) showStatus(r); }, 4000); }
    else stopPoll();
  }

  // Sending: confirmation first (a second one for a first contact or a closure), then the Mac decides.
  let taps = 0;
  function askConfirm() {
    const text = $('dEdit').value.trim();
    if (!text) { say('The message is empty.', true); return; }
    taps = 0; say('');
    $('sendBar').hidden = true; $('dEdit').readOnly = true;
    nextConfirm();
  }
  function nextConfirm() {
    const needed = current.taps || 2;
    $('confirmText').textContent = taps === 0
      ? `Send to ${current.to}? Case ${current.number}.`
      : `This is a ${KIND_NAME[current.kind] || ''} message to a customer. Send it for real?`;
    $('confirm').hidden = false;
    $('confirmYes').dataset.last = String(taps + 1 >= needed);
  }
  function cancelConfirm() { $('confirm').hidden = true; $('dEdit').readOnly = false; $('sendBar').hidden = false; taps = 0; }
  async function confirmed() {
    taps += 1;
    if ($('confirmYes').dataset.last !== 'true') { nextConfirm(); return; }
    $('confirm').hidden = true;
    const text = $('dEdit').value.trim();
    say('Sending to your Mac…');
    const r = await session.send(current.caseId, text, taps, stateAt);
    $('dEdit').readOnly = false;
    if (!r) { say('Your Mac did not answer. Nothing was sent.', true); $('sendBar').hidden = false; return; }
    if (!r.ok) { say(r.message || 'Not accepted.', true); $('sendBar').hidden = false; return; }
    showStatus(r);
  }

  $('send').addEventListener('click', askConfirm);
  $('confirmYes').addEventListener('click', confirmed);
  $('confirmNo').addEventListener('click', cancelConfirm);
  $('cancelQueued').addEventListener('click', async () => { if (!current) return; const r = await session.cancel(current.caseId); if (!r) say('Your Mac did not answer.', true); else showStatus(r.ok ? { state: 'cancelled' } : { state: 'sending', message: r.message }); if (r && r.ok && current.canSend) { $('sendBar').hidden = false; } });
  $('back').addEventListener('click', () => { clearDetail(); show(false); say(''); });
  $('refresh').addEventListener('click', () => refresh(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearDetail(); show(false); } });

  await session.start();
  await refresh();
})();

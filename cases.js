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
  const KIND_NAME = { holding: 'holding', 'first-contact': 'first-contact', closure: 'closure', followup: 'follow-up' };
  const stopPoll = () => { clearTimeout(pollTimer); pollTimer = 0; };
  const hideSend = () => { $('sendBar').hidden = true; $('confirm').hidden = true; $('after').hidden = true; $('dEdit').hidden = true; };
  const clearDetail = () => { stopPoll(); hideSend(); $('brief').hidden = true; $('bCust').textContent = ''; $('bOurs').textContent = ''; $('facts').textContent = ''; $('kinds').replaceChildren(); $('dText').hidden = false; current = null; $('dTitle').textContent = ''; $('dMeta').textContent = ''; $('dText').textContent = ''; $('dEdit').value = ''; $('note').textContent = ''; };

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

  // ---- all my open cases, and opening one ----------------------------------------------------------------
  let tab = 'due', allOffset = 0;
  const setTab = (t) => { tab = t; $('list').hidden = t !== 'due'; $('allList').hidden = t !== 'all'; $('more').hidden = t !== 'all' || !allMore; $('tabDue').className = t === 'due' ? 'primary' : ''; $('tabAll').className = t === 'all' ? 'primary' : ''; };
  let allMore = false;
  function drawAll(page, append) {
    const box = $('allList'); if (!append) box.replaceChildren();
    if (!page.items.length && !append) { const p = document.createElement('p'); p.textContent = 'You have no open cases.'; box.append(p); }
    for (const c of page.items) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'item';
      const n = document.createElement('b'); n.textContent = `${c.number}${c.name ? ' · ' + c.name : ''}`;
      const s = document.createElement('span'); s.className = 'muted'; s.textContent = c.subject;
      const m = document.createElement('div'); m.className = 'muted';
      m.textContent = [c.status, c.sev && 'Sev ' + c.sev, c.who === 'customer' ? 'Customer wrote last' : c.who === 'us' ? 'We wrote last' : 'No emails', c.days != null && (c.days === 0 ? 'today' : c.days + ' d ago')].filter(Boolean).join(' · ');
      b.append(n, s, m); b.addEventListener('click', () => openFull(c.id)); box.append(b);
    }
    allMore = page.more; allOffset = page.offset + page.items.length; $('more').hidden = tab !== 'all' || !allMore;
  }
  async function loadAll(more = false, fresh = false) {
    say('Reading…');
    const page = await session.all(more ? allOffset : 0, fresh);
    if (!page) { say('Your Mac did not answer. Is the browser open on an OrgCS page?', true); return; }
    if (page.ok === false) { say(page.message || 'It did not work.', true); return; }
    say(''); drawAll(page, more);
  }

  const KIND_LABEL = { holding: 'Holding', 'first-contact': 'First contact' };
  async function openFull(id) {
    show(true); clearDetail(); say('Reading the case…');
    const b = await session.openCase(id);
    if (!b) { say('Your Mac did not answer.', true); show(false); return; }
    if (!b.ok) { say(b.message || 'Not available.', true); show(false); return; }
    say('');
    $('dTitle').textContent = `${b.number} · ${b.subject}`;
    $('dMeta').textContent = [b.name, b.to && 'to ' + b.to, b.status, b.facts.severity && 'Sev ' + b.facts.severity, b.lang === 'es' ? 'Spanish' : 'English'].filter(Boolean).join(' · ');
    const f = b.facts;
    $('facts').textContent = [f.whoLast === 'customer' ? 'The customer wrote last' : f.whoLast === 'us' ? 'We wrote last' : 'No emails yet', f.daysSinceCustomer != null && `customer ${f.daysSinceCustomer} d ago`, f.daysSinceUs != null && `us ${f.daysSinceUs} d ago`, f.escalated && 'Escalated'].filter(Boolean).join(' · ');
    $('bCust').textContent = b.lastCustomer ? (b.lastCustomer.subject ? b.lastCustomer.subject + '\n\n' : '') + b.lastCustomer.text : 'The customer has not written.';
    $('bOurs').textContent = b.lastOurs ? (b.lastOurs.subject ? b.lastOurs.subject + '\n\n' : '') + b.lastOurs.text : 'We have not written yet.';
    $('brief').hidden = false;
    current = { caseId: b.caseId, number: b.number, to: b.to, canSend: b.canSend, opened: true, stateTs: b.stateTs, kind: '', taps: 2, tapsMap: b.taps, drafts: b.drafts };
    const box = $('kinds');
    for (const k of b.kinds) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.dataset.kind = k;
      btn.textContent = k === 'followup' ? (b.followMode === 'ack' ? 'Follow-up (acknowledge)' : 'Follow-up (nudge)') : KIND_LABEL[k] || k;
      btn.addEventListener('click', () => pickKind(k)); box.append(btn);
    }
    if (!b.kinds.length) { $('note').textContent = 'No message fits this case’s status right now.'; return; }
    pickKind(b.suggested || b.kinds[0]);
    const known = await session.sendStatus(id);
    if (known && known.state && known.state !== 'none') showStatus(known);
  }
  function pickKind(k) {
    if (!current || !current.opened) return;
    current.kind = k; current.taps = current.tapsMap[k] || 2;
    for (const btn of $('kinds').children) { if (btn.dataset.kind === k) btn.setAttribute('aria-current', 'true'); else btn.removeAttribute('aria-current'); }
    const text = current.drafts[k] || '';
    if (current.canSend) { $('dEdit').value = text; $('dEdit').hidden = false; $('dText').hidden = true; $('sendBar').hidden = false; $('note').textContent = 'Edit the message if you want. Your Mac sends it when you are not using the browser.'; }
    else { $('dText').textContent = text; $('dText').hidden = false; $('note').textContent = 'Read only here. Send it from your Mac.'; }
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
    const r = await session.send(current.caseId, text, taps, current.opened ? current.stateTs : stateAt, current.opened ? current.kind : undefined);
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
  $('refresh').addEventListener('click', () => (tab === 'all' ? loadAll(false, true) : refresh(true)));
  $('tabDue').addEventListener('click', () => setTab('due'));
  $('tabAll').addEventListener('click', async () => { setTab('all'); if (!$('allList').children.length) await loadAll(); });
  $('more').addEventListener('click', () => loadAll(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearDetail(); show(false); } });

  await session.start();
  await refresh();
})();

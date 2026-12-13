/* =====================================================================
   EL CAMINO — compte Steam, profil RP, panier, demandes, classement, galerie
   Parle au serveur (server.js) : toutes les validations et tous les prix sont refaits côté serveur.
   ===================================================================== */
(() => {
  'use strict';

  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const MENU = window.MENU;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => Number(n).toLocaleString('fr-FR') + ' $';
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fmtDate = (iso) => cap(new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso + 'T12:00:00')));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const state = { me: null, pending: false, dev: false, eventTypes: [], cart: [], my: null, codeOn: '', quote: null };

  /* ---------- appels au serveur ---------- */
  async function api(path, opts = {}) {
    const o = { method: opts.method || 'GET', headers: { 'X-Requested-With': 'elcamino' }, credentials: 'same-origin' };
    if (opts.body !== undefined) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
    let r;
    try { r = await fetch(path, o); } catch { throw new Error('Le serveur du site est injoignable. Réessayez dans un instant.'); }
    let data = {};
    try { data = await r.json(); } catch { /* corps vide */ }
    if (!r.ok) { const e = new Error(data.error || 'Une erreur est survenue.'); e.status = r.status; throw e; }
    return data;
  }
  const busy = (btn, on) => { if (!btn) return; btn.disabled = on; btn.classList.toggle('is-busy', on); btn.setAttribute('aria-busy', String(on)); };

  /* ---------- notifications ---------- */
  function toast(msg, kind = 'ok', action) {
    const el = document.createElement('div');
    el.className = 'toast toast--' + kind;
    el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
    el.innerHTML = `<span>${esc(msg)}</span>`;
    const dismiss = () => { el.classList.add('is-out'); setTimeout(() => el.remove(), 400); };
    if (action) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toast__act'; b.textContent = action.label;
      b.addEventListener('click', () => { action.fn(); dismiss(); });
      el.appendChild(b);
    }
    $('#toasts').appendChild(el);
    setTimeout(dismiss, kind === 'err' ? 7000 : 4800);
  }

  /* ---------- fenêtres ---------- */
  function openDlg(d) {
    clearTimeout(d._t);
    if (!d.open) d.showModal();
    requestAnimationFrame(() => requestAnimationFrame(() => d.classList.add('is-in')));
  }
  function closeDlg(d) {
    if (!d.open) return;
    d.classList.remove('is-in');
    clearTimeout(d._t);
    d._t = setTimeout(() => { if (d.open) d.close(); }, reduce ? 0 : 360);
  }
  $$('dialog').forEach((d) => {
    d.addEventListener('close', () => { d.classList.remove('is-in'); if (d.id === 'lb') $('#lbStage').innerHTML = ''; });
    d.addEventListener('click', (e) => {
      if (e.target === d || (d.id === 'lb' && e.target === $('#lbStage'))) closeDlg(d);
    });
  });
  document.addEventListener('click', (e) => {
    const x = e.target.closest('[data-close]');
    if (x) { const d = x.closest('dialog'); if (d) closeDlg(d); }
  });

  const dlgLogin = $('#dlgLogin'), dlgProfile = $('#dlgProfile'), dlgOpt = $('#dlgOpt');
  const drawCart = $('#drawCart'), drawAcct = $('#drawAcct'), lb = $('#lb');

  /* ---------- retour de Steam : on retrouve sa place dans la page ---------- */
  const keepScroll = () => { try { sessionStorage.setItem('ec_back', String(Math.round(scrollY))); } catch { /* navigation privée */ } };
  const params = new URLSearchParams(location.search);
  const authFlag = params.get('auth');
  if (authFlag) history.replaceState(null, '', location.pathname + location.hash);

  /* ---------- connexion / profil ---------- */
  function openLogin() { openDlg(dlgLogin); }
  function openProfile() { closeDlg(dlgLogin); $('#profileErr').textContent = ''; openDlg(dlgProfile); setTimeout(() => $('input[name="lastName"]', dlgProfile).focus(), 420); }
  const loginOrProfile = () => (state.pending ? openProfile() : openLogin());
  function ensureLogin(intent) {
    if (state.me) return true;
    if (intent) { try { sessionStorage.setItem('ec_intent', intent); } catch { /* ignoré */ } }
    loginOrProfile();
    return false;
  }
  function resumeIntent() {
    let it = null;
    try { it = sessionStorage.getItem('ec_intent'); sessionStorage.removeItem('ec_intent'); } catch { /* ignoré */ }
    if (it === 'cart' && state.cart.length) setTimeout(() => { paintCart(); openDlg(drawCart); }, 500);
    else if (it && it.startsWith('apply:') && JOBS[it.slice(6)]) setTimeout(() => openApply(it.slice(6)), 500);
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-login]')) loginOrProfile(); });
  $('#steamBtn').addEventListener('click', keepScroll);
  $('#devGo').addEventListener('click', (e) => {
    e.preventDefault(); keepScroll();
    const id = encodeURIComponent($('#devSteam').value.trim());
    location.href = `/api/auth/dev?steamid=${id}&next=/`;
  });

  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), btn = $('button[type="submit"]', e.target), err = $('#profileErr');
    err.textContent = ''; busy(btn, true);
    try {
      const d = await api('/api/profile', { method: 'POST', body: { lastName: f.get('lastName'), firstName: f.get('firstName'), age: f.get('age') } });
      state.me = d.user; state.pending = false; paintAuth();
      closeDlg(dlgProfile);
      toast(`Compte créé. Bienvenue, ${d.user.firstName} !`);
      resumeIntent();
    } catch (er) {
      err.textContent = er.message;
      if (er.status === 401) { state.pending = false; closeDlg(dlgProfile); setTimeout(openLogin, 400); }
    } finally { busy(btn, false); }
  });

  function paintAuth() {
    const me = state.me, b = $('#acctBtn'), t = $('#acctTxt');
    b.classList.toggle('is-in', !!me);
    t.textContent = me ? me.firstName : state.pending ? 'Terminer mon profil' : 'Connexion';
    b.setAttribute('aria-label', me ? 'Mon compte : ' + me.name : state.pending ? 'Terminer mon profil' : 'Connexion avec Steam');
    $$('[data-who]').forEach((w) => {
      w.classList.toggle('is-in', !!me);
      $('[data-who-name]', w).textContent = me ? me.name : 'Connectez-vous avec Steam';
    });
    $('#cartSend').textContent = me ? 'Envoyer la commande' : 'Se connecter pour commander';
    if (!me) { state.my = null; resetOffers(); }
    paintRewardRow();
    paintVip();
    if (drawAcct.open) paintAcct();
  }
  $('#acctBtn').addEventListener('click', () => { if (state.me) openAcct(); else loginOrProfile(); });

  async function loadMe() {
    try {
      const d = await api('/api/me');
      state.me = d.user; state.pending = !!d.pending; state.dev = !!d.dev; state.eventTypes = d.eventTypes || [];
    } catch { state.me = null; }
    $('#devBox').hidden = !state.dev;
    const sel = $('#evType');
    if (sel.options.length <= 1) state.eventTypes.forEach((t) => sel.add(new Option(t, t)));
    paintAuth();
  }

  /* ---------- panier ---------- */
  const CART_KEY = 'ec_cart';
  const validLine = (l) => {
    if (!l || typeof l !== 'object') return false;
    const it = MENU && MENU.find(String(l.id));
    if (!it || !it.orderable) return false;
    if (!(Number.isInteger(l.qty) && l.qty >= 1 && l.qty <= 20)) return false;
    if (it.flavors) {
      if (!it.flavors.includes(l.flavor)) return false;
      if (!Array.isArray(l.sides) || l.sides.some((s) => !it.sides.some((x) => x.id === s))) return false;
    }
    return true;
  };
  function loadCart() {
    try { const a = JSON.parse(localStorage.getItem(CART_KEY) || '[]'); return Array.isArray(a) ? a.filter(validLine).slice(0, 20) : []; } catch { return []; }
  }
  const lineKey = (l) => [l.id, l.flavor || '', (l.sides || []).slice().sort().join('+')].join('|');
  const unitOf = (l) => MENU.find(l.id).price + (l.sides ? l.sides.length * MENU.sidePrice : 0);
  const detailOf = (l) => {
    const it = MENU.find(l.id);
    if (!it.flavors) return '';
    const names = (l.sides || []).map((s) => it.sides.find((x) => x.id === s).name);
    return l.flavor + (names.length ? ' + ' + names.join(', ') : '');
  };
  function saveCart() { try { localStorage.setItem(CART_KEY, JSON.stringify(state.cart)); } catch { /* ignoré */ } paintCart(); }
  function addToCart(line) {
    const ex = state.cart.find((x) => lineKey(x) === lineKey(line));
    if (ex) ex.qty = Math.min(20, ex.qty + line.qty); else state.cart.push(line);
    saveCart();
    const b = $('#cartBadge'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
  }
  const cartLines = () => state.cart.map((l) => ({ id: l.id, qty: l.qty, flavor: l.flavor, sides: l.sides }));
  const isClosed = () => !!(window.SITE && window.SITE.status && window.SITE.status.mode === 'closed');
  function paintCart() {
    const n = state.cart.reduce((a, l) => a + l.qty, 0);
    const total = state.cart.reduce((a, l) => a + unitOf(l) * l.qty, 0);
    const badge = $('#cartBadge');
    badge.hidden = n === 0; badge.textContent = n;
    $('#cartBtn').setAttribute('aria-label', n ? `Ouvrir le panier : ${n} article${n > 1 ? 's' : ''}, ${total} dollars` : 'Ouvrir le panier');
    $('#cartList').innerHTML = state.cart.map((l, i) => {
      const it = MENU.find(l.id), d = detailOf(l);
      return `<li data-i="${i}"><img src="${it.photo}" alt=""><div><h4>${esc(it.name)}</h4>${d ? `<small>${esc(d)}</small>` : ''}<small>${money(unitOf(l))} l’unité${it.soldOut ? ' · épuisé' : ''}</small></div><div class="cl__r"><b>${money(unitOf(l) * l.qty)}</b><div class="qty" role="group" aria-label="Quantité"><button type="button" data-q="-1" aria-label="Un de moins">−</button><output>${l.qty}</output><button type="button" data-q="1" aria-label="Un de plus">+</button></div><button class="cl__rm" type="button" data-rm>Retirer</button></div></li>`;
    }).join('');
    $('#cartEmpty').hidden = n > 0;
    $('#cartOpts').hidden = n === 0;
    $('#cartClosed').hidden = !isClosed();
    $('#cartSend').disabled = n === 0 || isClosed();
    paintRewardRow();
    // un code ou un plat offert est actif : le prix exact est recalculé par le serveur
    clearTimeout(quoteT);
    if (n && (state.codeOn || $('#cartReward').checked)) { state.quote = null; quoteT = setTimeout(() => refreshQuote('auto'), 350); }
    else state.quote = null;
    paintTotals();
  }

  /* ---------- prix exact : codes promo, bons cadeaux, plat offert (tout est recalculé par le serveur) ---------- */
  let quoteT = 0, quoteSeq = 0;
  const setCodeMsg = (t, bad) => { const m = $('#cartCodeMsg'); m.textContent = t || ''; m.classList.toggle('is-bad', !!bad); };
  function paintTotals() {
    const sub = state.cart.reduce((a, l) => a + unitOf(l) * l.qty, 0), q = state.quote, rows = [];
    if (q) {
      rows.push(['Sous-total', money(q.subtotal)]);
      if (q.discount) rows.push([q.discountLabel, '−' + money(q.discount)]);
      if (q.gift) rows.push([`Bon cadeau ${q.gift.code}`, '−' + money(q.gift.amount)]);
    }
    const box = $('#cartSum');
    box.hidden = !rows.length;
    box.innerHTML = rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
    $('#cartTotalLabel').textContent = q && q.gift ? 'Reste à payer' : 'Total';
    $('#cartTotal').textContent = money(q ? q.due : sub);
  }
  function paintRewardRow() {
    const L = state.my && state.my.loyalty, row = $('#cartRewardRow'), n = L ? L.available : 0;
    row.hidden = !(state.me && n > 0);
    if (!row.hidden) $('#cartRewardInfo').textContent = `Vous avez ${n} plat${n > 1 ? 's' : ''} offert${n > 1 ? 's' : ''} : le moins cher de vos plats (tapas ou spécial) est gratuit.`;
    else $('#cartReward').checked = false;
  }
  async function refreshQuote(trigger, keepMsg) {
    const code = state.codeOn, reward = $('#cartReward').checked;
    if (!state.me || !state.cart.length || (!code && !reward)) { state.quote = null; paintTotals(); return; }
    const seq = ++quoteSeq;
    try {
      const d = await api('/api/quote', { method: 'POST', body: { lines: cartLines(), code, useReward: reward } });
      if (seq !== quoteSeq) return;
      state.quote = d.quote;
      if (!keepMsg) {
        const q = d.quote, parts = [];
        if (q.discount) parts.push(`${q.discountLabel} : −${money(q.discount)}`);
        if (q.gift) parts.push(`Bon cadeau : −${money(q.gift.amount)} (solde restant ${money(q.gift.balanceAfter)})`);
        setCodeMsg(parts.join(' · '));
      }
    } catch (er) {
      if (seq !== quoteSeq) return;
      if (er.status === 401) { state.me = null; paintAuth(); return; }
      if (trigger === 'reward') $('#cartReward').checked = false;
      else if (trigger === 'code') state.codeOn = '';
      else { state.codeOn = ''; $('#cartReward').checked = false; }
      setCodeMsg(er.message, true);
      return refreshQuote('auto', true);
    }
    paintTotals();
  }
  function applyCode() {
    const v = $('#cartCode').value.trim().toUpperCase().replace(/\s+/g, '');
    if (!v) { state.codeOn = ''; setCodeMsg(''); state.quote = null; refreshQuote('auto'); paintTotals(); return; }
    if (!ensureLogin('cart')) return;
    state.codeOn = v; setCodeMsg('Vérification…');
    refreshQuote('code');
  }
  $('#cartCodeBtn').addEventListener('click', applyCode);
  $('#cartCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCode(); } });
  $('#cartReward').addEventListener('change', () => { setCodeMsg(''); refreshQuote('reward'); });
  function resetOffers() { state.codeOn = ''; state.quote = null; $('#cartCode').value = ''; $('#cartReward').checked = false; setCodeMsg(''); }
  $('#cartList').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]'); if (!li) return;
    const l = state.cart[+li.dataset.i]; if (!l) return;
    const q = e.target.closest('[data-q]');
    if (q) { l.qty = Math.max(0, Math.min(20, l.qty + +q.dataset.q)); if (l.qty === 0) state.cart.splice(+li.dataset.i, 1); saveCart(); }
    else if (e.target.closest('[data-rm]')) { state.cart.splice(+li.dataset.i, 1); saveCart(); }
  });
  $('#cartBtn').addEventListener('click', () => { paintCart(); openDlg(drawCart); refreshMy(); });

  $('#cartSend').addEventListener('click', async () => {
    const err = $('#cartErr'); err.textContent = '';
    if (!state.cart.length) return;
    if (!ensureLogin('cart')) return;
    const btn = $('#cartSend'); busy(btn, true);
    try {
      const mode = (document.querySelector('input[name="cartMode"]:checked') || {}).value;
      const d = await api('/api/orders', { method: 'POST', body: {
        lines: cartLines(), mode, note: $('#cartNote').value.trim(), code: state.codeOn, useReward: $('#cartReward').checked,
      } });
      state.cart = []; resetOffers(); saveCart(); $('#cartNote').value = '';
      closeDlg(drawCart);
      const o = d.item, pay = o.due != null && o.due !== o.total ? ` (reste à payer : ${money(o.due)})` : '';
      toast(`Commande ${o.code} envoyée : ${money(o.total)}${pay}. L’équipe la valide bientôt.`, 'ok', { label: 'Suivre', fn: openAcct });
      refreshMy();
    } catch (er) {
      err.textContent = er.message;
      if (er.status === 401) { state.me = null; paintAuth(); }
    } finally { busy(btn, false); paintCart(); }
  });

  /* ---------- ajouter un plat (et options des Doritos) ---------- */
  const opt = { item: null, qty: 1 };
  function optTotal() {
    const sides = $$('input[name="side"]:checked', dlgOpt).length;
    return (opt.item.price + sides * MENU.sidePrice) * opt.qty;
  }
  function paintOpt() { $('#optQty').textContent = opt.qty; $('#optAdd').textContent = `Ajouter · ${money(optTotal())}`; }
  function openOptions(it) {
    opt.item = it; opt.qty = 1;
    $('#optT').textContent = it.name; $('#optSub').textContent = it.desc;
    $('#optSidePrice').textContent = `+${money(MENU.sidePrice)} pièce`;
    $('#optFlavors').innerHTML = it.flavors.map((f) => `<label><input type="radio" name="flavor" value="${esc(f)}"><span>${esc(f)}</span></label>`).join('');
    $('#optSides').innerHTML = it.sides.map((s) => `<label><input type="checkbox" name="side" value="${esc(s.id)}"><span>${esc(s.name)}</span></label>`).join('');
    $('#optErr').textContent = ''; paintOpt(); openDlg(dlgOpt);
  }
  dlgOpt.addEventListener('change', paintOpt);
  $('#optMinus').addEventListener('click', () => { opt.qty = Math.max(1, opt.qty - 1); paintOpt(); });
  $('#optPlus').addEventListener('click', () => { opt.qty = Math.min(20, opt.qty + 1); paintOpt(); });
  $('#optForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fl = $('input[name="flavor"]:checked', dlgOpt);
    if (!fl) { $('#optErr').textContent = 'Choisissez un goût de Doritos.'; return; }
    const sides = $$('input[name="side"]:checked', dlgOpt).map((i) => i.value);
    addToCart({ id: opt.item.id, qty: opt.qty, flavor: fl.value, sides });
    closeDlg(dlgOpt);
    toast(`Ajouté au panier : ${opt.item.name}`, 'ok', { label: 'Voir le panier', fn: () => { paintCart(); openDlg(drawCart); } });
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-add]'); if (!b || !MENU) return;
    const it = MENU.find(b.dataset.add);
    if (!it || !it.orderable) return;
    if (it.flavors) { openOptions(it); return; }
    addToCart({ id: it.id, qty: 1 });
    const label = $('span', b);
    if (label) { const old = label.textContent; label.textContent = 'Ajouté ✓'; b.classList.add('is-added'); setTimeout(() => { label.textContent = old; b.classList.remove('is-added'); }, 1300); }
    toast(`Ajouté au panier : ${it.name}`, 'ok', { label: 'Voir le panier', fn: () => { paintCart(); openDlg(drawCart); } });
  });

  /* ---------- mon compte ---------- */
  const ST = { pending: 'En attente', accepted: 'Acceptée', done: 'Servie', refused: 'Refusée' };
  function paintAcct() {
    const me = state.me; if (!me) return;
    $('#acctCard').innerHTML = `<div class="acct__av" aria-hidden="true">${esc((me.firstName[0] || '') + (me.lastName[0] || ''))}</div><div><h4>${esc(me.name)}</h4><span class="rank rank--${esc(me.rank)}">${esc(me.rankLabel)}</span><small>Âge RP : ${esc(me.age)} ans</small></div>`;
    $('#acctAdmin').hidden = !me.staff;
    paintLoyalty();
    paintReqs();
  }
  function paintLoyalty() {
    const box = $('#acctLoyal'), L = state.my && state.my.loyalty;
    if (!L || !L.enabled) { box.hidden = true; return; }
    const lines = [];
    let pct = 0;
    if (L.freeEvery) {
      pct = L.available > 0 ? 100 : Math.round(((L.orders % L.freeEvery) / L.freeEvery) * 100);
      lines.push(L.available > 0
        ? `🎁 Vous avez <b>${L.available} plat${L.available > 1 ? 's' : ''} offert${L.available > 1 ? 's' : ''}</b> : cochez-le dans votre panier.`
        : `Plus que <b>${L.nextIn} commande${L.nextIn > 1 ? 's' : ''}</b> avant votre prochain plat offert.`);
    }
    if (L.toHabitue) lines.push(`Encore <b>${L.toHabitue} commande${L.toHabitue > 1 ? 's' : ''}</b> pour devenir Habitué.`);
    box.hidden = false;
    box.innerHTML = `<div class="loyal__top"><b>Fidélité</b><span>${L.orders} commande${L.orders > 1 ? 's' : ''} validée${L.orders > 1 ? 's' : ''}</span></div>${L.freeEvery ? `<div class="loyal__bar" role="img" aria-label="Progression vers le prochain plat offert"><i style="width:${pct}%"></i></div>` : ''}${lines.map((t) => `<p>${t}</p>`).join('')}`;
  }
  const reasonOf = (x) => (x.reason ? (x.status === 'refused' ? 'Motif : ' : 'Message de l’équipe : ') + x.reason : '');
  function reqItems() {
    const my = state.my || {}, out = [];
    const nb = (o) => o.lines.reduce((a, l) => a + l.qty, 0);
    (my.orders || []).forEach((o) => out.push({ kind: 'Commande', at: o.createdAt, st: o.status, code: o.code, why: reasonOf(o),
      main: `${nb(o)} article${nb(o) > 1 ? 's' : ''} · ${money(o.total)}`,
      sub: o.lines.map((l) => `${l.qty} × ${l.name}${l.detail ? ' (' + l.detail + ')' : ''}`).join(', ') + ' — ' + (o.mode === 'emporter' ? 'à emporter' : 'sur place') }));
    (my.reservations || []).forEach((r) => out.push({ kind: 'Table', at: r.createdAt, st: r.status, code: r.code, why: reasonOf(r),
      main: `${fmtDate(r.date)} à ${r.time.replace(':', ' h ').replace(/ h 00$/, ' h')}`, sub: `${r.guests} personne${r.guests > 1 ? 's' : ''} · 21 Diger Street` }));
    (my.events || []).forEach((v) => out.push({ kind: 'Événement', at: v.createdAt, st: v.status, code: v.code, why: reasonOf(v),
      main: `${v.type} · ${fmtDate(v.date)}`, sub: `${v.guests} invités · Harlington Street, Maison 57` }));
    (my.creations || []).forEach((c) => out.push({ kind: 'Création VIP', at: c.createdAt, st: c.status, code: c.code, why: reasonOf(c),
      main: c.title, sub: c.status === 'accepted' && c.price != null ? `Prix annoncé : ${money(c.price)}` : c.note.slice(0, 120) + (c.note.length > 120 ? '…' : '') }));
    (my.applications || []).forEach((a) => out.push({ kind: 'Candidature', at: a.createdAt, st: a.status, code: a.code, why: reasonOf(a),
      main: `Poste : ${a.job === 'barman' ? 'barman' : 'cuisinier'}`, sub: a.hired ? 'Bienvenue dans l’équipe ! Votre rang est passé à Staff.' : a.status === 'pending' ? 'Candidature reçue, l’équipe l’étudie.' : '' }));
    return out.sort((a, b) => b.at - a.at).slice(0, 40);
  }
  function paintReqs() {
    const items = reqItems();
    $('#reqEmpty').hidden = items.length > 0;
    $('#reqList').innerHTML = items.map((r) => `<li><div class="req__top"><span class="req__kind">${esc(r.kind)} · ${esc(r.code)}</span><span class="status status--${esc(r.st)}">${esc(ST[r.st] || r.st)}</span></div><div class="req__main">${esc(r.main)}</div><div class="req__sub">${esc(r.sub)}</div>${r.why ? `<div class="req__why">${esc(r.why)}</div>` : ''}</li>`).join('');
  }
  async function refreshMy() {
    if (!state.me) return;
    try {
      const my = await api('/api/my'); state.my = my;
      if (state.me && my.rank && my.rank !== state.me.rank) {        // le rang a changé (Habitué automatique, équipe…)
        const was = state.me.rank;
        state.me.rank = my.rank; state.me.rankLabel = my.rankLabel; state.me.staff = my.rank === 'staff' || my.rank === 'admin';
        paintAuth();
        if (was === 'client' && my.rank === 'habitue') toast('Bravo, vous êtes maintenant Habitué chez El Camino !');
        else if (my.rank === 'staff') toast('Bienvenue dans l’équipe El Camino !');
        else toast(`Votre rang est maintenant : ${my.rankLabel}.`, 'info');
      }
      paintReqs(); paintLoyalty(); paintRewardRow();
    } catch (e) { if (e.status === 401) { state.me = null; paintAuth(); } }
  }
  async function openAcct() { paintAcct(); openDlg(drawAcct); await refreshMy(); }
  setInterval(() => { if (drawAcct.open) refreshMy(); }, 15000);
  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch { /* déjà déconnecté */ }
    state.me = null; state.pending = false; state.my = null; paintAuth();
    closeDlg(drawAcct); toast('Vous êtes déconnecté.', 'info');
  });

  /* ---------- réservation d'une table ---------- */
  document.addEventListener('ec:book', async (e) => {
    const d = e.detail, err = $('#bookErr'), btn = $('#bookForm button[type="submit"]');
    err.textContent = '';
    if (!ensureLogin()) { err.textContent = 'Connectez-vous avec Steam pour envoyer votre demande.'; return; }
    busy(btn, true);
    try {
      const r = await api('/api/reservations', { method: 'POST', body: { date: d.date, time: d.time, guests: d.guests, note: $('#bookNote').value.trim() } });
      $('#tkGuests').textContent = d.guests;
      $('#tkTime').textContent = d.hour;
      $('#tkCode').textContent = `¡Recibido! · ${r.item.code}`;
      $('#tkTitle').textContent = `Demande envoyée, ${state.me.firstName}.`;
      $('#tkText').textContent = `${d.human} — ${d.guests} personne${d.guests > 1 ? 's' : ''}. L’équipe vous répond dans « Mon compte ».`;
      window.EC.showTicket($('#ticket'), $('#formFields'), btn);
      $('#bookNote').value = '';
      refreshMy();
    } catch (er) {
      err.textContent = er.message;
      if (er.status === 401) { state.me = null; paintAuth(); }
    } finally { busy(btn, false); }
  });

  /* ---------- demande d'événement (Harlington Street) ---------- */
  const today = new Date(), maxDay = new Date(); maxDay.setDate(today.getDate() + 180);
  $$('#evDate, #vipDate').forEach((i) => { i.min = isoLocal(today); i.max = isoLocal(maxDay); });
  $('#eventForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#evErr'), btn = $('button[type="submit"]', e.target);
    err.textContent = '';
    const body = { type: $('#evType').value, date: $('#evDate').value, guests: $('#evGuests').value, note: $('#evNote').value.trim() };
    if (!body.type) { err.textContent = 'Choisissez un type d’événement.'; return; }
    if (!body.date) { err.textContent = 'Choisissez une date.'; return; }
    if (!ensureLogin()) { err.textContent = 'Connectez-vous avec Steam pour envoyer votre demande.'; return; }
    busy(btn, true);
    try {
      const r = await api('/api/events', { method: 'POST', body });
      $('#evtGuests').textContent = r.item.guests;
      $('#evtCode').textContent = `¡Recibido! · ${r.item.code}`;
      $('#evtText').textContent = `${r.item.type} — ${fmtDate(r.item.date)}. L’équipe vous répond dans « Mon compte ».`;
      window.EC.showTicket($('#evTicket'), $('#eventFields'), btn);
      refreshMy();
    } catch (er) {
      err.textContent = er.message;
      if (er.status === 401) { state.me = null; paintAuth(); }
    } finally { busy(btn, false); }
  });
  $('#evtReset').addEventListener('click', () => {
    $('#evTicket').hidden = true; $('#eventFields').hidden = false;
    $('#evNote').value = ''; $('#evType').value = '';
  });

  /* ---------- créations VIP ---------- */
  function paintVip() {
    const me = state.me, ok = !!me && ['vip', 'staff', 'admin'].includes(me.rank);
    $('#vipGuest').hidden = !!me;
    $('#vipLocked').hidden = !(me && !ok);
    $('#vipForm').hidden = !ok;
    $('#vipRank').textContent = me ? me.rankLabel : '';
  }
  $('#vipForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#vipErr'), btn = $('button[type="submit"]', e.target);
    err.textContent = ''; busy(btn, true);
    try {
      const body = { title: $('#vipTitle').value.trim(), note: $('#vipNote').value.trim() };
      if ($('#vipGuests').value) body.guests = $('#vipGuests').value;
      if ($('#vipDate').value) body.date = $('#vipDate').value;
      const r = await api('/api/creations', { method: 'POST', body });
      e.target.reset();
      toast(`Demande de création ${r.item.code} envoyée. Réponse dans « Mon compte ».`, 'ok', { label: 'Suivre', fn: openAcct });
      refreshMy();
    } catch (er) {
      err.textContent = er.message;
      if (er.status === 401) { state.me = null; paintAuth(); }
    } finally { busy(btn, false); }
  });

  /* ---------- classement ---------- */
  async function loadBoard() {
    let rows = [];
    try { rows = (await api('/api/leaderboard')).rows || []; } catch { /* serveur absent */ }
    const pod = $('#podium'), list = $('#boardList');
    $('#boardEmpty').hidden = rows.length > 0;
    pod.hidden = rows.length === 0;
    const badge = (r) => (r.rank && r.rank !== 'client' ? `<span class="rank rank--${esc(r.rank)}">${esc(r.rankLabel)}</span>` : '');
    const stats = (r) => `${r.orders} commande${r.orders > 1 ? 's' : ''} · ${r.dishes} plat${r.dishes > 1 ? 's' : ''}`;
    pod.innerHTML = rows.slice(0, 3).map((r) => `<div class="pod pod--${r.pos}"><div class="pod__medal">${r.pos}</div><h3>${esc(r.name)}</h3>${badge(r)}<p class="pod__stats">${stats(r)}</p><b class="pod__total">${money(r.total)}</b></div>`).join('');
    list.innerHTML = rows.slice(3).map((r, i) => `<li class="brow" style="--i:${i}"><span class="brow__pos">${r.pos}</span><span class="brow__name">${esc(r.name)} ${badge(r)}</span><span class="brow__stats">${stats(r)}</span><span class="brow__total">${money(r.total)}</span></li>`).join('');
  }

  /* ---------- galerie + agrandir ---------- */
  async function loadGallery() {
    let items = [];
    try { items = (await api('/api/media')).items || []; } catch { /* serveur absent */ }
    $('#galerie').hidden = items.length === 0;
    $('#galleryGrid').innerHTML = items.map((m, i) => {
      const cap = m.caption ? `<span class="gal__cap">${esc(m.caption)}</span>` : '';
      const inner = m.type === 'video'
        ? `<video src="${esc(m.url)}#t=0.1" muted playsinline preload="metadata"></video><span class="gal__play">▶ Vidéo</span>`
        : `<img src="${esc(m.url)}" alt="${esc(m.caption || 'Photo d’El Camino')}" loading="lazy">`;
      return `<button class="gal" type="button" style="--i:${i}" data-lightbox="${esc(m.url)}" data-type="${m.type}" data-cap="${esc(m.caption)}" aria-label="Agrandir : ${esc(m.caption || (m.type === 'video' ? 'vidéo' : 'photo'))}">${inner}${cap}</button>`;
    }).join('');
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lightbox]'); if (!b) return;
    const url = b.dataset.lightbox, video = b.dataset.type === 'video' || /\.(mp4|webm)$/i.test(url);
    $('#lbStage').innerHTML = video ? `<video src="${esc(url)}" controls autoplay playsinline></video>` : `<img src="${esc(url)}" alt="${esc(b.dataset.cap || '')}">`;
    $('#lbCap').textContent = b.dataset.cap || '';
    openDlg(lb);
  });

  /* ---------- copier le pseudo Discord ---------- */
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]'); if (!b) return;
    const txt = b.dataset.copy;
    try { await navigator.clipboard.writeText(txt); }
    catch {
      const t = document.createElement('textarea'); t.value = txt; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch { /* ignoré */ } t.remove();
    }
    const s = $('span', b); b.classList.add('is-done'); if (s) s.textContent = 'Copié ✓';
    toast(`Pseudo Discord copié : ${txt}`);
    setTimeout(() => { b.classList.remove('is-done'); if (s) s.textContent = 'Copier'; }, 1800);
  });

  /* ---------- candidatures (barman / cuisinier) ---------- */
  const dlgApply = $('#dlgApply'), JOBS = { barman: 'Barman', cuisinier: 'Cuisinier' };
  function paintRecruit() {
    const R = (window.SITE && window.SITE.recruit) || { barman: true, cuisinier: true };
    Object.keys(JOBS).forEach((j) => {
      const open = R[j] !== false, b = $(`[data-apply="${j}"]`), s = $(`[data-job-state="${j}"]`);
      if (b) { b.disabled = !open; b.textContent = open ? 'Postuler sur le site' : 'Poste pourvu'; }
      if (s) s.textContent = open ? 'Poste ouvert' : 'Poste pourvu pour le moment';
    });
  }
  function openApply(job) {
    $('#applyT').textContent = `Postuler : ${JOBS[job].toLowerCase()}`;
    $('input[name="job"]', dlgApply).value = job;
    $('#applyErr').textContent = '';
    openDlg(dlgApply);
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-apply]'); if (!b || b.disabled) return;
    const job = b.dataset.apply;
    if (!ensureLogin('apply:' + job)) return;
    openApply(job);
  });
  $('#applyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), btn = $('button[type="submit"]', e.target), err = $('#applyErr');
    err.textContent = ''; busy(btn, true);
    try {
      const d = await api('/api/applications', { method: 'POST', body: { job: f.get('job'), experience: f.get('experience'), motivation: f.get('motivation'), availability: f.get('availability'), discord: f.get('discord') } });
      e.target.reset(); closeDlg(dlgApply);
      toast(`Candidature ${d.item.code} envoyée. L’équipe vous répond dans « Mon compte ».`, 'ok', { label: 'Suivre', fn: openAcct });
      refreshMy();
    } catch (er) {
      err.textContent = er.message;
      if (er.status === 401) { state.me = null; paintAuth(); closeDlg(dlgApply); setTimeout(loginOrProfile, 400); }
    } finally { busy(btn, false); }
  });

  /* ---------- appli installable (écran d'accueil du téléphone) ---------- */
  let deferredInstall = null;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ua = navigator.userAgent, isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), isAndroid = /android/i.test(ua);
  $$('[data-install]').forEach((b) => { b.hidden = standalone; });
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
  addEventListener('appinstalled', () => { deferredInstall = null; $$('[data-install]').forEach((b) => { b.hidden = true; }); toast('El Camino est installé sur votre appareil !'); });
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-install]')) return;
    if (deferredInstall) {
      const p = deferredInstall;
      try { await p.prompt(); deferredInstall = null; await p.userChoice; return; }
      catch { /* le navigateur refuse la fenêtre d'installation : on montre les étapes à la main */ }
    }
    const steps = isIOS
      ? ['Ouvrez ce site dans <b>Safari</b>.', 'Touchez le bouton <b>Partager</b> (le carré avec une flèche vers le haut).', 'Choisissez <b>« Sur l’écran d’accueil »</b>, puis <b>Ajouter</b>.']
      : isAndroid
        ? ['Ouvrez ce site dans <b>Chrome</b>.', 'Touchez le menu <b>⋮</b> en haut à droite.', 'Choisissez <b>« Installer l’application »</b> (ou « Ajouter à l’écran d’accueil »).']
        : ['Dans la barre d’adresse, cliquez sur l’icône <b>Installer</b> (un écran avec une flèche).', 'Ou ouvrez le menu du navigateur puis <b>« Installer El Camino »</b>.'];
    $('#installSteps').innerHTML = steps.map((s) => `<li>${s}</li>`).join('');
    openDlg($('#dlgInstall'));
  });
  if ('serviceWorker' in navigator) addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => { /* pas de service worker : le site marche quand même */ }); });

  // la carte, le statut ou le recrutement ont changé côté équipe : on rafraîchit ce qui dépend du panier
  document.addEventListener('ec:site', () => { paintRecruit(); paintCart(); });
  paintRecruit();

  /* ---------- démarrage ---------- */
  state.cart = MENU ? loadCart() : [];
  paintCart();
  (async () => {
    await Promise.all([loadMe(), loadBoard(), loadGallery()]);
    if (state.me) refreshMy();
    if (authFlag === 'failed') toast('La connexion Steam a échoué. Réessayez.', 'err');
    else if (authFlag === 'banned') toast('Ce compte a été exclu du restaurant.', 'err');
    else if (authFlag === 'ok' && state.me) { toast(`Bienvenue, ${state.me.firstName} !`); resumeIntent(); }
    else if (authFlag === 'profile' && state.pending) openProfile();
    if (authFlag) {
      let y = 0; try { y = +sessionStorage.getItem('ec_back') || 0; sessionStorage.removeItem('ec_back'); } catch { /* ignoré */ }
      if (y > 0) setTimeout(() => scrollTo({ top: y, behavior: 'instant' }), 700);
    }
  })();
})();

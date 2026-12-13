/* =====================================================================
   EL CAMINO — animations, scroll, survols
   Une seule boucle requestAnimationFrame pilote tout ce qui dépend du scroll.
   ===================================================================== */
(() => {
  'use strict';

  /* ---------- utilitaires ---------- */
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const rnd = (a, b) => a + Math.random() * (b - a);
  const root = document.documentElement;
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;

  const S = {
    paused: reduceMQ.matches, vw: innerWidth, vh: innerHeight,
    y: scrollY, sy: scrollY, lastY: scrollY, vel: 0, dir: 1,
    mx: 0, my: 0, smx: 0, smy: 0, px: -200, py: -200,
  };

  /* ---------- pause des animations (accessibilité) ---------- */
  const mt = $('#motionToggle');
  function setPaused(v) {
    S.paused = v;
    root.classList.toggle('motion-off', v);
    mt.setAttribute('aria-pressed', String(v));
    const label = v ? 'Reprendre les animations' : 'Mettre en pause les animations';
    mt.setAttribute('aria-label', label);
    mt.querySelector('span').textContent = v ? 'Reprendre les animations' : 'Pause des animations';
  }
  mt.addEventListener('click', () => setPaused(!S.paused));
  if (S.paused) setPaused(true);

  /* ---------- entrée : vidéo plein écran → bouton → lecteur flottant ---------- */
  let isReady = false;
  function ready() {              // lance les animations d'arrivée du hero
    if (isReady) return;
    isReady = true;
    root.classList.add('is-ready');
    $('#heroTitle').classList.add('in');
  }

  const gate = $('#gate'), player = $('#player'), mv = $('#mvideo');
  const enterBtn = $('#enterBtn'), playBtn = $('#pcPlay'), muteBtn = $('#pcMute');
  let entered = false;

  function syncPlayer() {
    player.classList.toggle('is-paused', mv.paused);
    player.classList.toggle('is-muted', mv.muted);
    playBtn.setAttribute('aria-label', mv.paused ? 'Reprendre la vidéo' : 'Mettre la vidéo en pause');
    muteBtn.setAttribute('aria-label', mv.muted ? 'Activer le son' : 'Couper le son');
  }
  ['play', 'pause', 'volumechange'].forEach((e) => mv.addEventListener(e, syncPlayer));
  mv.addEventListener('error', () => player.classList.add('is-failed'));
  syncPlayer();

  // aperçu muet en boucle derrière le bouton (on saute le générique pour montrer l'orchestre)
  mv.addEventListener('loadedmetadata', () => { if (!entered && mv.duration > 60) mv.currentTime = 38; }, { once: true });
  if (!S.paused) mv.play().catch(() => {});
  enterBtn.focus({ preventScroll: true });

  // le logo se penche légèrement vers la souris
  const gtilt = $('#glogoTilt');
  gate.addEventListener('pointermove', (e) => {
    if (S.paused || e.pointerType === 'touch') return;
    gtilt.style.setProperty('--ry', ((e.clientX / innerWidth - 0.5) * 16).toFixed(2) + 'deg');
    gtilt.style.setProperty('--rx', ((0.5 - e.clientY / innerHeight) * 12).toFixed(2) + 'deg');
  });
  gate.addEventListener('pointerleave', () => { gtilt.style.setProperty('--rx', '0deg'); gtilt.style.setProperty('--ry', '0deg'); });

  function enter() {
    if (entered) return;
    entered = true;
    // le clic est le geste utilisateur qui autorise le son
    mv.muted = false; mv.volume = 1;
    const p = mv.play();
    if (p && p.catch) p.catch(() => { mv.muted = true; mv.play().catch(() => {}); });
    root.classList.remove('is-gated');
    gate.classList.add('is-out');
    player.classList.add('is-mini');
    setTimeout(ready, S.paused ? 0 : 450);
    setTimeout(() => { gate.remove(); const i = embers.indexOf(gateEmbers); if (i > -1) embers.splice(i, 1); }, 1300);
    syncPlayer();
  }
  enterBtn.addEventListener('click', enter);
  playBtn.addEventListener('click', () => { if (mv.paused) mv.play().catch(() => {}); else mv.pause(); });
  muteBtn.addEventListener('click', () => { mv.muted = !mv.muted; });

  /* ---------- texte découpé (mots / lettres) ---------- */
  function splitText(el, mode) {
    let idx = 0;
    const label = el.textContent.replace(/\s+/g, ' ').trim();
    const walk = (node) => {
      Array.from(node.childNodes).forEach((n) => {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/([ \t\n]+)/).forEach((tok) => {
            if (!tok) return;
            if (/^[ \t\n]+$/.test(tok)) { frag.appendChild(document.createTextNode(' ')); return; }
            const w = document.createElement('span');
            w.className = 'sw'; w.setAttribute('aria-hidden', 'true');
            if (mode === 'chars') {
              Array.from(tok).forEach((ch) => {
                const c = document.createElement('span');
                c.className = 'sc'; c.style.setProperty('--i', idx++); c.textContent = ch; w.appendChild(c);
              });
            } else {
              const c = document.createElement('span');
              c.className = 'swi'; c.style.setProperty('--i', idx++); c.textContent = tok; w.appendChild(c);
            }
            frag.appendChild(w);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1 && n.tagName !== 'BR') walk(n);
      });
    };
    el.setAttribute('aria-label', label);
    walk(el);
  }
  $$('[data-split]').forEach((el) => splitText(el, el.dataset.split));

  /* mots qui s'allument avec le scroll */
  function wrapWords(el) {
    const words = [];
    const walk = (node) => Array.from(node.childNodes).forEach((n) => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/([ \t\n]+)/).forEach((tok) => {
          if (!tok) return;
          if (/^[ \t\n]+$/.test(tok)) { frag.append(' '); return; }
          const s = document.createElement('span'); s.className = 'w'; s.textContent = tok;
          words.push(s); frag.append(s);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1) walk(n);
    });
    walk(el);
    return words;
  }
  const stmt = $('#statementText');
  const stmtWords = wrapWords(stmt);
  let stmtLast = -1;

  /* ---------- révélations (IntersectionObserver) ---------- */
  $$('[data-stagger]').forEach((p) => Array.from(p.children).forEach((c, i) => c.style.setProperty('--d', i * 90)));
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const el = e.target;
      el.classList.add('in');
      io.unobserve(el);
      // une fois révélé, on retire le délai pour que les survols restent instantanés
      setTimeout(() => el.style.setProperty('--d', '0'), 2200);
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
  const hero = { title: $('#heroTitle') };
  $$('.reveal, [data-split], .foot__mark').forEach((el) => { if (el !== hero.title) io.observe(el); });

  /* ---------- décors générés ---------- */
  // Guirlande de papel picado
  function buildGarland(svg, seed) {
    const cols = ['#ff2e88', '#ff8a1f', '#ffd23f', '#19c3b1', '#8e5bff', '#ff4d4d'];
    const FLAG = 'M0,0 H54 V62 L45,70 L36,62 L27,70 L18,62 L9,70 L0,62 Z M27,14 l7,7 -7,7 -7,-7 Z M13,38 a5,5 0 1 0 10,0 a5,5 0 1 0 -10,0 Z M31,38 a5,5 0 1 0 10,0 a5,5 0 1 0 -10,0 Z';
    let out = '<path d="M0 16 Q200 108 400 16 Q600 108 800 16 Q1000 108 1200 16 Q1400 108 1600 16" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1.5"/>';
    let n = 0;
    for (let s = 0; s < 4; s++) {
      for (let k = 0; k < 5; k++) {
        const t = (k + 0.5) / 5;
        const x = s * 400 + t * 400;
        const y = 16 + 2 * t * (1 - t) * 92;
        out += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><g class="flag" style="--fd:${(-n * 0.43).toFixed(2)}s;--a:${4 + (n % 3) * 2}deg"><path d="${FLAG}" transform="translate(-27 1)" fill="${cols[(n + seed) % cols.length]}" fill-rule="evenodd"/></g></g>`;
        n++;
      }
    }
    svg.innerHTML = out;
  }
  buildGarland($('#garlandHero'), 0);
  buildGarland($('#garlandBook'), 2);

  // Ampoules de la terrasse
  (function bulbs() {
    const g = $('#bulbs');
    const P0 = [40, 150], P1 = [480, 330], P2 = [925, 238];
    let out = '';
    for (let i = 1; i < 16; i++) {
      const t = i / 16, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
      const x = a * P0[0] + b * P1[0] + c * P2[0];
      const y = a * P0[1] + b * P1[1] + c * P2[1] + 6;
      out += `<g class="bulb" style="--bd:${(-(i * 0.37) % 2.6).toFixed(2)}s"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="26" fill="url(#gHalo)"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.5" fill="#ffe7ae"/></g>`;
    }
    g.innerHTML = out;
  })();

  // Étoiles
  (function stars() {
    const box = $('#nightStars');
    let out = '';
    for (let i = 0; i < 110; i++) {
      const s = Math.random() < 0.15 ? 3 : 2;
      out += `<i class="night__star" style="left:${rnd(0, 100).toFixed(1)}%;top:${rnd(0, 62).toFixed(1)}%;width:${s}px;height:${s}px;--tw:${rnd(0.35, 1).toFixed(2)};--sd:${rnd(0, 3).toFixed(2)}s"></i>`;
    }
    box.innerHTML = out;
  })();

  // Agave du chapitre mezcal
  const mz = { el: $('#tequila'), leaves: [], stats: $('#mzStats'), glow: $('#mzGlow'), lines: $$('#tequila .mezcal__line'), counted: false };
  (function agave() {
    const LEAF = 'M0,0 C-20,-60 -14,-150 0,-250 C14,-150 20,-60 0,0Z';
    const angles = [-86, -72, -58, -44, -30, -15, 0, 15, 30, 44, 58, 72, 86].sort((a, b) => Math.abs(b) - Math.abs(a));
    const g = $('#mzLeaves');
    angles.forEach((a) => {
      const s = 0.62 + 0.83 * Math.cos((Math.abs(a) / 86) * Math.PI / 2);
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', LEAF); p.setAttribute('class', 'leaf');
      p.dataset.a = a; p.dataset.s = s.toFixed(3);
      g.appendChild(p); mz.leaves.push(p);
    });
  })();

  /* ---------- la carte : générée depuis menu.js (source unique des plats et des prix) ---------- */
  const MENU = window.MENU;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => Number(n).toLocaleString('fr-FR') + ' $';
  const priceOf = (it) => (it.flavors ? 'dès ' : '') + money(it.price);
  const addBtn = (it, cls) => `<button class="add ${cls || ''}" type="button" data-add="${it.id}" aria-label="Ajouter au panier : ${esc(it.name)}"><svg width="14" height="14" aria-hidden="true"><use href="#ico-bag"/></svg><span>Ajouter</span></button>`;

  function dishRow(it, c, i) {
    const heat = it.heat ? `<span class="heat" data-n="${it.heat}"></span>` : '';
    const veg = it.veg ? '<span class="tagv" title="Végétarien">V</span>' : '';
    const isNew = it.isNew ? '<em class="new">Nouveau</em>' : '';
    const tag = it.soldOut ? '<span class="dish__tag dish__tag--out">Épuisé</span>' : it.tag && !it.isNew ? `<span class="dish__tag">${esc(it.tag)}</span>` : '';
    return `<li class="dish${it.soldOut ? ' is-out' : ''}" data-id="${it.id}" tabindex="0" style="--i:${i}"><img class="dish__thumb" src="${it.photo}" alt="${esc(it.name)}" width="88" height="88" loading="lazy" decoding="async"><div class="dish__txt"><h3>${isNew}${esc(it.name)}</h3><p>${esc(it.desc)}</p></div><div class="dish__meta">${tag}${veg}${heat}<span class="price">${priceOf(it)}</span>${c.orderable && !it.soldOut ? addBtn(it) : ''}</div></li>`;
  }
  function paintHeat(scope) {
    $$('.heat', scope).forEach((h) => {
      const n = +h.dataset.n || 1;
      h.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#ico-chili"/></svg>'.repeat(n);
      h.setAttribute('role', 'img'); h.setAttribute('aria-label', n > 1 ? 'Très piquant' : 'Légèrement piquant');
    });
  }
  {
    const tabsBox = $('#tabs'), listsBox = $('#menuLists'), photos = [];
    MENU.categories.forEach((c, i) => {
      tabsBox.insertAdjacentHTML('beforeend', `<button class="tab" role="tab" id="tab-${i}" aria-selected="${i === 0}" aria-controls="list-${i}" type="button"${i ? ' tabindex="-1"' : ''}>${esc(c.title)}</button>`);
      let rows = '', lastGroup = '', n = 0;
      c.items.forEach((it) => {
        if (it.group && it.group !== lastGroup) { lastGroup = it.group; rows += `<li class="dish-group" role="presentation">${esc(lastGroup)}</li>`; }
        rows += dishRow(it, c, n++);
        photos.push(`<img class="panel__photo" data-id="${it.id}" src="${it.photo}" alt="" loading="${i ? 'lazy' : 'eager'}" decoding="async">`);
      });
      listsBox.insertAdjacentHTML('beforeend', `<ul class="menu__list${i ? '' : ' is-on'}" id="list-${i}" role="tabpanel" aria-labelledby="tab-${i}" data-title="${esc(c.title)}" data-count="${esc(c.count)}"${i ? ' hidden' : ''}>${rows}</ul>`);
    });
    $('#panelPhotos').innerHTML = photos.join('');
    $('#picksTrack').innerHTML = MENU.picks.map((id) => {
      const it = MENU.find(id);
      return `<article class="pick tilt" data-id="${it.id}"><img class="pick__photo" src="${it.photo}" alt="${esc(it.name)}" decoding="async"><div class="pick__glare"></div><div class="pick__top"><span class="pick__tag">${esc(it.soldOut ? 'Épuisé' : it.tag || '')}</span><span class="pick__price">${priceOf(it)}</span></div><div class="pick__body"><h3>${esc(it.name)}</h3><p>${esc(it.desc)}</p>${it.orderable && !it.soldOut ? addBtn(it, 'add--pick') : ''}</div></article>`;
    }).join('');
  }

  // Piments
  paintHeat(document);

  // Mot-symbole du pied de page
  (function footMark() {
    const el = $('#footMark');
    const txt = el.textContent; el.textContent = '';
    Array.from(txt).forEach((ch, i) => {
      const s = document.createElement('span'); s.className = 'fc'; s.style.setProperty('--i', i);
      s.textContent = ch === ' ' ? ' ' : ch; el.appendChild(s);
    });
  })();

  /* ---------- braises (canvas) ---------- */
  function makeEmbers(canvas, o) {
    const ctx = canvas.getContext('2d');
    const sprites = o.colors.map((c) => {
      const s = document.createElement('canvas'); s.width = s.height = 64;
      const x = s.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, `rgba(${c},1)`); g.addColorStop(0.3, `rgba(${c},.5)`); g.addColorStop(1, `rgba(${c},0)`);
      x.fillStyle = g; x.fillRect(0, 0, 64, 64); return s;
    });
    let w = 0, h = 0, vis = false;
    const ps = Array.from({ length: o.count }, () => ({}));
    function reset(p, init) {
      p.x = rnd(0, w); p.s = rnd(o.size[0], o.size[1]); p.c = (Math.random() * sprites.length) | 0;
      p.ph = rnd(0, 6.28); p.f = rnd(1, 3.5); p.sw = rnd(8, 34);
      if (o.mode === 'rise') { p.y = init ? rnd(h * 0.3, h) : h + 20; p.vy = rnd(o.speed[0], o.speed[1]); p.vx = 0; }
      else { p.y = rnd(0, h); p.vy = rnd(-o.speed[1], o.speed[1]) * 0.6; p.vx = rnd(-o.speed[1], o.speed[1]); }
    }
    function resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.max(1, w * dpr); canvas.height = Math.max(1, h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ps.forEach((p) => reset(p, true));
    }
    resize();
    new IntersectionObserver((es) => { vis = es[0].isIntersecting; }, { rootMargin: '120px' }).observe(canvas);
    return {
      resize,
      tick(t, dt) {
        if (!vis || S.paused) return;
        ctx.clearRect(0, 0, w, h);
        ctx.globalCompositeOperation = 'lighter';
        for (const p of ps) {
          p.x += Math.sin(t * p.f * 0.6 + p.ph) * p.sw * dt;
          let a;
          if (o.mode === 'rise') {
            p.y -= p.vy * dt;
            if (p.y < -30) reset(p, false);
            a = clamp(p.y / (h * 0.45)) * 0.95;
          } else {
            p.y += p.vy * dt; p.x += p.vx * dt;
            if (p.x < -20) p.x = w + 20; else if (p.x > w + 20) p.x = -20;
            if (p.y < -20) p.y = h + 20; else if (p.y > h + 20) p.y = -20;
            a = 0.9;
          }
          ctx.globalAlpha = a * (0.55 + 0.45 * Math.sin(t * p.f + p.ph));
          ctx.drawImage(sprites[p.c], p.x - p.s, p.y - p.s, p.s * 2, p.s * 2);
        }
        ctx.globalAlpha = 1;
      },
    };
  }
  const embers = [
    makeEmbers($('#embersHero'), { count: 80, colors: ['255,196,96', '255,120,40', '255,70,130'], mode: 'rise', size: [5, 16], speed: [16, 58] }),
    makeEmbers($('#embersBook'), { count: 70, colors: ['255,196,96', '255,120,40', '255,70,130'], mode: 'rise', size: [5, 15], speed: [14, 48] }),
    makeEmbers($('#embersMz'), { count: 55, colors: ['120,255,240', '80,170,255'], mode: 'float', size: [4, 13], speed: [4, 14] }),
    makeEmbers($('#embersGate'), { count: 70, colors: ['255,206,120', '255,140,50', '255,90,70'], mode: 'rise', size: [4, 13], speed: [20, 64] }),
  ];
  const gateEmbers = embers[embers.length - 1];

  // retour de la connexion Steam : on ne repasse pas par la porte d'entrée (la vidéo reste muette, réglable dans le lecteur)
  if (/[?&]auth=/.test(location.search)) {
    entered = true;
    root.classList.remove('is-gated');
    gate.remove(); embers.splice(embers.indexOf(gateEmbers), 1);
    player.classList.add('is-mini');
    ready(); syncPlayer();
  }

  /* ---------- ouvert / fermé (en direct) ---------- */
  const SCHED = { 0: [11, 23], 1: null, 2: [18, 25], 3: [18, 25], 4: [18, 25], 5: [18, 26], 6: [18, 26] };
  const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const fh = (h) => `${h % 24} h`;
  function openStatus(now = new Date()) {
    const d = now.getDay(), h = now.getHours() + now.getMinutes() / 60;
    const today = SCHED[d], yest = SCHED[(d + 6) % 7];
    if (today && h >= today[0] && h < today[1]) return { open: true, until: today[1], day: d };
    if (yest && yest[1] > 24 && h < yest[1] - 24) return { open: true, until: yest[1], day: d };
    for (let i = 0; i < 8; i++) {
      const dd = (d + i) % 7, s = SCHED[dd];
      if (!s || (i === 0 && h >= s[0])) continue;
      return { open: false, at: s[0], when: i === 0 ? (s[0] >= 18 ? 'ce soir' : "aujourd'hui") : i === 1 ? 'demain' : DAYS[dd], day: d };
    }
    return { open: false, at: 18, when: 'bientôt', day: d };
  }
  function paintStatus() {
    const st = openStatus(), force = (window.SITE && window.SITE.status) || { mode: 'auto', note: '' };
    const note = force.note ? ` · ${force.note}` : '';
    let open = st.open, long = st.open ? `Ouvert · jusqu’à ${fh(st.until)}` : `Fermé · ouvre ${st.when} à ${fh(st.at)}`, short = st.open ? long : 'Fermé';
    if (force.mode === 'open') { open = true; if (!st.open) { long = 'Ouvert exceptionnellement'; short = 'Ouvert ce soir'; } long += note; }
    else if (force.mode === 'closed') { open = false; long = 'Fermé exceptionnellement' + note; short = 'Fermé'; }
    $$('[data-status-long]').forEach((e) => { e.textContent = long; });
    $$('[data-status-short]').forEach((e) => { e.textContent = short; });
    $$('[data-live]').forEach((e) => { e.dataset.state = open ? 'open' : 'closed'; });
    $$('#hours li').forEach((li) => li.classList.toggle('is-today', +li.dataset.d === st.day));
  }
  paintStatus(); setInterval(paintStatus, 60000);

  /* mise à jour en direct : statut, cocktail du jour, prix et plats épuisés (sans recharger la page) */
  function applySite(S) {
    window.SITE = S;
    MENU.categories = S.menu.categories; MENU.picks = S.menu.picks; MENU.sidePrice = S.menu.sidePrice;
    paintStatus();
    S.menu.categories.forEach((c) => c.items.forEach((it, i) => {
      const row = document.querySelector(`.dish[data-id="${it.id}"]`);
      if (row) {
        const tmp = document.createElement('div'); tmp.innerHTML = dishRow(it, c, i);
        const nl = tmp.firstElementChild;
        row.className = nl.className; row.innerHTML = nl.innerHTML; paintHeat(row);
        const ph = document.querySelector(`.panel__photo[data-id="${it.id}"]`); if (ph && ph.getAttribute('src') !== it.photo) ph.src = it.photo;
      }
      const pk = document.querySelector(`.pick[data-id="${it.id}"]`);
      if (pk) {
        $('.pick__price', pk).textContent = priceOf(it); $('.pick__tag', pk).textContent = it.soldOut ? 'Épuisé' : it.tag || '';
        $('h3', pk).textContent = it.name; $('.pick__body p', pk).textContent = it.desc;
        const b = $('.add', pk); if (b && it.soldOut) b.remove();
      }
    }));
    if (curItem) { const it = MENU.find(curItem); if (it) { panelTitle.textContent = it.name; panelCount.textContent = priceOf(it); } }
    document.dispatchEvent(new CustomEvent('ec:site', { detail: S }));
  }
  async function refreshSite() {
    if (document.hidden) return;
    try { const r = await fetch('/api/site', { cache: 'no-store' }); if (r.ok) applySite(await r.json()); } catch { /* hors ligne : on garde l'affichage */ }
  }
  setInterval(refreshSite, 90000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshSite(); });

  /* ---------- navigation ---------- */
  const lnav = $('#lnav'), lnavLinks = $$('#lnavLinks a'), ind = $('#lnavInd');
  const navSections = lnavLinks.map((a) => $(a.getAttribute('href')));
  let navCur = -2;
  function placeIndicator() {
    const a = lnavLinks[navCur];
    if (!a) { ind.classList.remove('is-on'); return; }
    ind.style.setProperty('--x', a.offsetLeft + 'px');
    ind.style.setProperty('--w', a.offsetWidth + 'px');
    ind.classList.add('is-on');
  }
  function updateNav() {
    lnav.classList.toggle('is-stuck', S.y > 44);
    let cur = -1;
    navSections.forEach((s, i) => {
      const r = s.getBoundingClientRect();
      if (r.top <= S.vh * 0.45 && r.bottom > S.vh * 0.45) cur = i;
    });
    if (cur !== navCur) {
      navCur = cur;
      lnavLinks.forEach((a, i) => a.classList.toggle('is-active', i === cur));
      placeIndicator();
    }
  }
  const burger = $('#burger');
  function setMenu(open) {
    root.classList.toggle('menu-open', open);
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
  }
  burger.addEventListener('click', () => setMenu(!root.classList.contains('menu-open')));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  $$('a[href^="#"]').forEach((a) => a.addEventListener('click', () => setMenu(false)));

  /* ---------- onglets de la carte ---------- */
  const tabs = $$('#tabs .tab'), lists = $$('.menu__list'), photoEls = $$('.panel__photo');
  const thumb = $('#tabsThumb'), panelTitle = $('#panelTitle'), panelCount = $('#panelCount'), menuNote = $('#menuNote');
  lists.forEach((l) => $$('.dish', l).forEach((d, i) => d.style.setProperty('--i', i)));
  function moveThumb() {
    const t = tabs.find((x) => x.getAttribute('aria-selected') === 'true');
    if (!t) return;
    thumb.style.setProperty('--x', t.offsetLeft + 'px');
    thumb.style.setProperty('--w', t.offsetWidth + 'px');
  }
  // le grand panneau montre la photo du plat survolé
  let curItem = null;
  function showItem(id) {
    if (curItem === id) return;
    const it = MENU.find(id); if (!it) return;
    curItem = id;
    photoEls.forEach((p) => p.classList.toggle('is-on', p.dataset.id === id));
    panelTitle.textContent = it.name;
    panelCount.textContent = priceOf(it);
  }
  $$('.dish').forEach((d) => {
    d.addEventListener('pointerenter', () => showItem(d.dataset.id));
    d.addEventListener('focusin', () => showItem(d.dataset.id));
  });
  function selectTab(i, focus) {
    tabs.forEach((t, j) => { t.setAttribute('aria-selected', String(i === j)); t.tabIndex = i === j ? 0 : -1; });
    lists.forEach((l, j) => { l.hidden = i !== j; l.classList.toggle('is-on', i === j); });
    const cat = MENU.categories[i];
    showItem(cat.items[0].id);
    menuNote.textContent = cat.orderable
      ? 'Commande en ligne : cliquez sur « Ajouter », sur place ou à emporter. Connexion Steam requise.'
      : 'À commander au bar, sur place.';
    moveThumb();
    if (focus) tabs[i].focus();
  }
  selectTab(0);
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => selectTab(i));
    t.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); selectTab((i + 1) % tabs.length, true); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); selectTab((i + tabs.length - 1) % tabs.length, true); }
    });
  });
  // rejoue l'entrée des lignes quand la carte arrive à l'écran
  new IntersectionObserver((es, o) => {
    if (!es[0].isIntersecting) return;
    const l = lists.find((x) => x.classList.contains('is-on'));
    l.classList.remove('is-on'); void l.offsetWidth; l.classList.add('is-on');
    o.disconnect();
  }, { threshold: 0.25 }).observe($('.menu__grid'));

  /* ---------- incontournables : défilement horizontal épinglé ---------- */
  const pk = { pin: $('#picksPin'), track: $('#picksTrack'), cards: $$('.pick'), dots: [], dist: 0, sp: 0, active: -1 };
  pk.pin.style.minHeight = '0';
  pk.cards.forEach((c, i) => {
    const d = document.createElement('button');
    d.type = 'button'; d.className = 'pdot'; d.innerHTML = '<b><i></i></b>';
    d.setAttribute('aria-label', 'Aller à : ' + $('h3', c).textContent);
    d.addEventListener('click', () => goPick(i));
    $('#picksDots').appendChild(d); pk.dots.push(d);
  });
  function goPick(i) {
    i = clamp(i, 0, pk.cards.length - 1);
    const r = pk.pin.getBoundingClientRect();
    const top = r.top + scrollY, total = r.height - S.vh;
    scrollTo({ top: top + (i / (pk.cards.length - 1)) * total + 2, behavior: S.paused ? 'auto' : 'smooth' });
  }
  $('#picksPrev').addEventListener('click', () => goPick(Math.max(0, pk.active - 1)));
  $('#picksNext').addEventListener('click', () => goPick(Math.min(pk.cards.length - 1, pk.active + 1)));

  /* ---------- ambiance : jour → nuit ---------- */
  const nt = {
    el: $('#ambiance'), stick: $('#nightStick'), sun: $('#nightSun'), moon: $('#nightMoon'), stars: $('#nightStars'),
    scene: $('#nightScene'), time: $('#nightTime'), stages: $$('.stage'), rail: $('#nightRail'), hour: -1, stage: -1,
  };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const PAL = [['#243a7a', '#d8643a', '#ffb347'], ['#130f3d', '#7a2368', '#ff5f4a'], ['#03020a', '#0a0b2a', '#17164a']].map((r) => r.map(hex));
  function skyAt(p) {
    const a = p < 0.5 ? 0 : 1, t = p < 0.5 ? p / 0.5 : (p - 0.5) / 0.5, tt = t * t * (3 - 2 * t);
    return PAL[a].map((c, i) => `rgb(${c.map((v, k) => Math.round(lerp(v, PAL[a + 1][i][k], tt))).join(',')})`);
  }

  /* ---------- marquee ---------- */
  const rows = $$('.marquee__row').map((el, i) => ({ el, w: 0, x: 0, dir: i % 2 ? 1 : -1 }));
  function buildMarquee() {
    rows.forEach((r) => {
      $$('.marquee__group', r.el).slice(1).forEach((n) => n.remove());
      const g = r.el.firstElementChild; r.w = g.offsetWidth || 1;
      let guard = 0;
      while (r.el.offsetWidth < S.vw + r.w * 1.2 && guard++ < 8) r.el.appendChild(g.cloneNode(true));
    });
  }

  /* ---------- réservation ---------- */
  const fmtDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric' });
  const fmtLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const bk = { date: null, time: null, guests: 2 };
  const dayBox = $('#dayChips'), timeBox = $('#timeChips'), guestsOut = $('#guests');
  const slotsFor = (d) => d.getDay() === 0 ? ['11h30', '12h', '12h30', '13h', '13h30', '19h', '19h30', '20h'] : ['18h30', '19h', '19h30', '20h', '20h30', '21h', '21h30', '22h'];
  const toMin = (s) => { const [h, m] = s.split('h'); return +h * 60 + (+m || 0); };
  function slotDisabled(d, s) {
    const now = new Date();
    if (d.toDateString() !== now.toDateString()) return false;
    return now.getHours() * 60 + now.getMinutes() + 20 > toMin(s);
  }
  function chip(label, i, pressed, disabled, onClick) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = label; b.style.setProperty('--i', i);
    b.setAttribute('aria-pressed', String(pressed)); b.disabled = disabled;
    b.addEventListener('click', onClick); return b;
  }
  function buildTimes() {
    timeBox.innerHTML = '';
    const slots = slotsFor(bk.date);
    if (bk.time && (!slots.includes(bk.time) || slotDisabled(bk.date, bk.time))) bk.time = null;
    if (!bk.time) bk.time = slots.find((s) => s === '20h' && !slotDisabled(bk.date, s)) || slots.find((s) => !slotDisabled(bk.date, s)) || null;
    slots.forEach((s, i) => {
      timeBox.appendChild(chip(s.replace('h', ' h').replace(' h30', ' h 30').replace(/ h$/, ' h'), i, s === bk.time, slotDisabled(bk.date, s), () => { bk.time = s; buildTimes(); }));
    });
  }
  function buildDays() {
    dayBox.innerHTML = '';
    const base = new Date(); base.setHours(0, 0, 0, 0);
    let chosen = false;
    for (let i = 0; i < 7; i++) {
      const d = new Date(base); d.setDate(base.getDate() + i);
      const closed = !SCHED[d.getDay()] || slotsFor(d).every((s) => slotDisabled(d, s));
      const label = i === 0 ? "Aujourd’hui" : i === 1 ? 'Demain' : cap(fmtDay.format(d));
      const pressed = !chosen && !closed;
      if (pressed) { chosen = true; bk.date = d; }
      dayBox.appendChild(chip(closed ? label + ' · fermé' : label, i, pressed, closed, () => { bk.date = d; $$('.chip', dayBox).forEach((c, j) => c.setAttribute('aria-pressed', String(j === i))); buildTimes(); }));
    }
    buildTimes();
  }
  buildDays();
  function setGuests(n) {
    bk.guests = clamp(n, 1, 12);
    guestsOut.textContent = bk.guests + (bk.guests > 1 ? ' personnes' : ' personne');
    guestsOut.classList.remove('bump'); void guestsOut.offsetWidth; guestsOut.classList.add('bump');
  }
  $('#minus').addEventListener('click', () => setGuests(bk.guests - 1));
  $('#plus').addEventListener('click', () => setGuests(bk.guests + 1));

  const form = $('#bookForm'), ticket = $('#ticket'), fields = $('#formFields');
  const wobble = (el) => el.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(0)' }], { duration: 420 });
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // l'envoi réel est fait par shop.js (compte Steam requis) : ici on valide le créneau et on prévient le reste de la page
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!bk.time) { wobble(timeBox); return; }
    const [h, m] = bk.time.split('h');
    document.dispatchEvent(new CustomEvent('ec:book', { detail: {
      date: iso(bk.date), time: `${h.padStart(2, '0')}:${(m || '00').padStart(2, '0')}`, guests: bk.guests,
      human: `${cap(fmtLong.format(bk.date))} à ${bk.time.replace('h', ' h')}`, hour: bk.time.replace('h', ' h'),
    } }));
  });
  $('#tkReset').addEventListener('click', () => { ticket.hidden = true; fields.hidden = false; });

  /* billet de confirmation (appelé par shop.js une fois la demande enregistrée) */
  function showTicket(ticketEl, fieldsEl, btn) {
    const r = btn.getBoundingClientRect();
    fieldsEl.hidden = true; ticketEl.hidden = false;
    burst(r.left + r.width / 2, r.top + r.height / 2);
  }

  /* ---------- onglets « table » / « événement » ---------- */
  const btabs = $$('#bookTabs .tab'), bthumb = $('#bookThumb'), bpanels = [$('#panelTable'), $('#panelEvent')];
  function moveBookThumb() {
    const t = btabs.find((x) => x.getAttribute('aria-selected') === 'true');
    if (!t) return;
    bthumb.style.setProperty('--x', t.offsetLeft + 'px');
    bthumb.style.setProperty('--w', t.offsetWidth + 'px');
  }
  function selectBook(i, focus) {
    btabs.forEach((t, j) => { t.setAttribute('aria-selected', String(i === j)); t.tabIndex = i === j ? 0 : -1; });
    bpanels.forEach((p, j) => { p.hidden = i !== j; });
    moveBookThumb();
    if (focus) btabs[i].focus();
  }
  btabs.forEach((t, i) => {
    t.addEventListener('click', () => selectBook(i));
    t.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); selectBook((i + 1) % btabs.length, true); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); selectBook((i + btabs.length - 1) % btabs.length, true); }
    });
  });
  $$('[data-book-tab]').forEach((a) => a.addEventListener('click', () => selectBook(a.dataset.bookTab === 'event' ? 1 : 0)));
  window.EC = { burst, wobble, showTicket, selectBook };

  /* confettis */
  const cv = $('#confetti'), cctx = cv.getContext('2d');
  let confetti = [], cRaf = 0, cLast = 0, cdpr = 1;
  function sizeConfetti() {
    cdpr = Math.min(devicePixelRatio || 1, 2);
    cv.width = innerWidth * cdpr; cv.height = innerHeight * cdpr; cctx.setTransform(cdpr, 0, 0, cdpr, 0, 0);
  }
  function confettiLoop(now) {
    const dt = Math.min(0.04, (now - cLast) / 1000); cLast = now;
    cctx.clearRect(0, 0, innerWidth, innerHeight);
    confetti = confetti.filter((p) => p.life < p.max && p.y < innerHeight + 40);
    confetti.forEach((p) => {
      p.life += dt; p.vy += 1300 * dt; p.vx *= 0.992; p.vy *= 0.992;
      p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt;
      cctx.save(); cctx.translate(p.x, p.y); cctx.rotate(p.r);
      cctx.globalAlpha = clamp((p.max - p.life) / 0.6);
      cctx.fillStyle = p.c;
      if (p.shape === 'c') { cctx.beginPath(); cctx.arc(0, 0, p.w / 2.2, 0, 6.3); cctx.fill(); }
      else cctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1.5);
      cctx.restore();
    });
    cRaf = confetti.length ? requestAnimationFrame(confettiLoop) : 0;
    if (!cRaf) cctx.clearRect(0, 0, innerWidth, innerHeight);
  }
  function burst(x, y) {
    if (S.paused) return;
    const cols = ['#ff2e88', '#ff8a1f', '#ffd23f', '#19c3b1', '#8e5bff', '#ff4d4d', '#ffffff'];
    for (let i = 0; i < 160; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.15, v = 420 + Math.random() * 760;
      confetti.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 6 + Math.random() * 8, h: 5 + Math.random() * 6, r: Math.random() * 6, vr: (Math.random() - 0.5) * 16, c: cols[i % cols.length], life: 0, max: 2.4 + Math.random() * 1.8, shape: Math.random() < 0.28 ? 'c' : 'r' });
    }
    if (!cRaf) { cLast = performance.now(); cRaf = requestAnimationFrame(confettiLoop); }
  }

  /* ---------- compteurs ---------- */
  function countUp(el) {
    const to = +el.dataset.count, suf = el.dataset.suffix || '', t0 = performance.now(), dur = 1900;
    const step = (now) => {
      const k = clamp((now - t0) / dur);
      el.textContent = Math.round(to * (1 - Math.pow(1 - k, 4))) + suf;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---------- survols : curseur, aimants, inclinaison, projecteur ---------- */
  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    S.px = e.clientX; S.py = e.clientY;
    S.mx = (e.clientX / S.vw - 0.5) * 2; S.my = (e.clientY / S.vh - 0.5) * 2;
  }, { passive: true });

  if (fine) {
    const mags = $$('.magnetic');
    addEventListener('pointermove', (e) => {
      mags.forEach((m) => {
        const r = m.getBoundingClientRect(), mx = r.left + r.width / 2, my = r.top + r.height / 2;
        const dx = e.clientX - mx, dy = e.clientY - my, rad = Math.max(r.width, r.height) * 0.85;
        if (!S.paused && Math.hypot(dx, dy) < rad) { m.style.transform = `translate(${(dx * 0.3).toFixed(1)}px, ${(dy * 0.4).toFixed(1)}px)`; m._m = true; }
        else if (m._m) { m.style.transform = ''; m._m = false; }
      });
    }, { passive: true });

    $$('.tilt').forEach((el) => {
      el.addEventListener('pointermove', (e) => {
        if (S.paused) return;
        const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        el.classList.add('is-tilting');
        el.style.setProperty('--ry', ((x - 0.5) * 13).toFixed(2) + 'deg');
        el.style.setProperty('--rx', ((0.5 - y) * 11).toFixed(2) + 'deg');
        el.style.setProperty('--gx', (x * 100).toFixed(1) + '%');
        el.style.setProperty('--gy', (y * 100).toFixed(1) + '%');
      });
      el.addEventListener('pointerleave', () => {
        el.classList.remove('is-tilting');
        el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg');
      });
    });
  }
  $$('.spot').forEach((el) => el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
    el.style.setProperty('--my', (e.clientY - r.top) + 'px');
  }));

  /* ---------- mise en page (mesures) ---------- */
  function layout() {
    S.vw = innerWidth; S.vh = innerHeight;
    const last = pk.cards[pk.cards.length - 1];
    const padL = parseFloat(getComputedStyle(pk.track).paddingLeft) || 0;
    pk.dist = Math.max(0, last.offsetLeft + last.offsetWidth + padL - S.vw);
    pk.pin.style.height = (pk.dist + S.vh) + 'px';
    pk.cards.forEach((c) => { c._cx = c.offsetLeft + c.offsetWidth / 2; });
    buildMarquee(); moveThumb(); moveBookThumb(); placeIndicator();
    embers.forEach((e) => e.resize()); sizeConfetti();
  }
  let rzT = 0;
  addEventListener('resize', () => { clearTimeout(rzT); rzT = setTimeout(layout, 120); });
  layout();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
  addEventListener('load', layout);

  /* ---------- boucle principale ---------- */
  const heroEl = { layers: $$('#top [data-layer]'), copy: $('#heroCopy') };
  const progress = $('#progress');
  const timeSpan = nt.time.firstElementChild;
  let last = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const t = now / 1000;
    S.y = scrollY;
    const dy = S.y - S.lastY; S.lastY = S.y;
    if (Math.abs(dy) > 0.1) S.dir = Math.sign(dy);
    S.vel = lerp(S.vel, Math.abs(dy), 0.2);
    S.sy = lerp(S.sy, S.y, 0.12);
    if (S.paused) { S.mx = 0; S.my = 0; }
    S.smx = lerp(S.smx, S.mx, 0.06); S.smy = lerp(S.smy, S.my, 0.06);

    const docH = root.scrollHeight - S.vh;
    progress.style.transform = `scaleX(${docH > 0 ? clamp(S.y / docH) : 0})`;

    updateNav();

    /* hero : parallaxe souris + scroll */
    if (S.sy < S.vh * 1.5) {
      const hs = Math.min(S.sy, S.vh * 1.3);
      heroEl.layers.forEach((l) => {
        const d = +l.dataset.depth || 0, sp = +l.dataset.speed || 0;
        l.style.transform = `translate3d(${(-S.smx * d * 34).toFixed(1)}px, ${(-S.smy * d * 20 + hs * sp).toFixed(1)}px, 0)`;
      });
      heroEl.copy.style.opacity = clamp(1 - hs / (S.vh * 0.62)).toFixed(3);
      heroEl.copy.style.transform = `translate3d(0, ${(hs * 0.28).toFixed(1)}px, 0)`;
    }

    /* manifeste : les mots s'allument */
    {
      const r = stmt.getBoundingClientRect();
      if (r.bottom > -100 && r.top < S.vh + 100) {
        const start = S.vh * 0.9, end = S.vh * 0.42;
        const p = clamp((start - r.top) / (r.height + start - end));
        const lit = p * (stmtWords.length + 4);
        const key = Math.round(lit * 10);
        if (key !== stmtLast) {
          stmtLast = key;
          stmtWords.forEach((w, i) => w.style.setProperty('--o', clamp(lit - i).toFixed(2)));
        }
      }
    }

    /* marquee : dérive + vitesse du scroll */
    rows.forEach((r) => {
      if (!S.paused) r.x += r.dir * (0.75 + S.vel * 0.3) * S.dir * dt * 60;
      r.x = ((r.x % r.w) - r.w) % r.w;
      r.el.style.transform = `translate3d(${r.x.toFixed(2)}px,0,0)`;
    });

    /* incontournables */
    {
      const r = pk.pin.getBoundingClientRect();
      if (r.bottom > -200 && r.top < S.vh + 200) {
        const total = Math.max(1, r.height - S.vh);
        const p = clamp(-r.top / total);
        pk.sp = lerp(pk.sp, p, 0.14);
        const x = -pk.sp * pk.dist;
        pk.track.style.transform = `translate3d(${x.toFixed(2)}px,0,0)`;
        pk.cards.forEach((c) => c.style.setProperty('--px', (((c._cx + x) - S.vw / 2) / S.vw).toFixed(3)));
        const pos = pk.sp * (pk.cards.length - 1), act = Math.round(pos);
        pk.dots.forEach((d, i) => {
          if (i === act) {
            d.classList.add('is-active');
            d.firstElementChild.firstElementChild.style.setProperty('--f', clamp(pos - (i - 0.5)).toFixed(3));
          } else {
            d.classList.remove('is-active');
            d.firstElementChild.firstElementChild.style.setProperty('--f', i < act ? 1 : 0);
          }
        });
        pk.active = act;
      }
    }

    /* mezcal : l'agave s'ouvre */
    {
      const r = mz.el.getBoundingClientRect();
      if (r.bottom > 0 && r.top < S.vh) {
        const p = clamp(-r.top / (r.height - S.vh));
        const open = smooth(0.02, 0.62, p);
        mz.leaves.forEach((l) => {
          const a = +l.dataset.a, s = +l.dataset.s;
          l.setAttribute('transform', `rotate(${(a * (0.1 + 0.9 * open)).toFixed(2)}) scale(${(s * (0.55 + 0.45 * open)).toFixed(3)})`);
        });
        mz.lines.forEach((ln, i) => ln.style.setProperty('--o', smooth(0.04 + i * 0.16, 0.2 + i * 0.16, p).toFixed(3)));
        mz.glow.style.setProperty('--glow', (0.6 + 0.7 * p).toFixed(3));
        mz.glow.style.setProperty('--go', (0.35 + 0.65 * open).toFixed(3));
        if (p > 0.6 && !mz.counted) {
          mz.counted = true; mz.stats.classList.add('in');
          $$('[data-count]', mz.stats).forEach(countUp);
        }
      }
    }

    /* ambiance : jour → nuit */
    {
      const r = nt.el.getBoundingClientRect();
      if (r.bottom > 0 && r.top < S.vh) {
        const p = clamp(-r.top / (r.height - S.vh));
        const [top, mid, bot] = skyAt(p);
        const st = nt.stick.style;
        st.setProperty('--sky-top', top); st.setProperty('--sky-mid', mid); st.setProperty('--sky-bot', bot);
        const sunT = smooth(0, 0.56, p);
        nt.sun.style.setProperty('--sx', lerp(72, 58, sunT).toFixed(1) + '%');
        nt.sun.style.setProperty('--sy', lerp(20, 80, sunT).toFixed(1) + '%');
        nt.sun.style.setProperty('--so', (1 - smooth(0.46, 0.6, p)).toFixed(3));
        const moonT = smooth(0.42, 0.92, p);
        nt.moon.style.setProperty('--mx', lerp(24, 38, moonT).toFixed(1) + '%');
        nt.moon.style.setProperty('--my', lerp(112, 24, moonT).toFixed(1) + '%');
        nt.moon.style.setProperty('--mo', smooth(0.5, 0.68, p).toFixed(3));
        nt.stars.style.setProperty('--stars', smooth(0.36, 0.76, p).toFixed(3));
        nt.scene.style.setProperty('--lights', smooth(0.2, 0.62, p).toFixed(3));
        nt.rail.style.setProperty('--p', p.toFixed(3));
        const hour = Math.floor(18 + p * 8.99);
        if (hour !== nt.hour) {
          nt.hour = hour;
          timeSpan.textContent = String(hour % 24).padStart(2, '0') + 'h';
          timeSpan.classList.remove('roll'); void timeSpan.offsetWidth; timeSpan.classList.add('roll');
        }
        const stage = p < 0.34 ? 0 : p < 0.67 ? 1 : 2;
        if (stage !== nt.stage) { nt.stage = stage; nt.stages.forEach((s, i) => s.classList.toggle('is-on', i === stage)); }
      }
    }

    /* braises */
    embers.forEach((e) => e.tick(t, dt));

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

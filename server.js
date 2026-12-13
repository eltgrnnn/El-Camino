'use strict';
/* El Camino — serveur du site (Node.js, aucune dépendance à installer).
   Lancer :  node server.js   (ou double-clic sur start.bat)   puis ouvrir http://localhost:3000
   - Connexion UNIQUEMENT via Steam (OpenID), puis création du profil RP (Nom, Prénom, Âge).
   - Demandes : réservations de table, événements, commandes de nourriture.
   - Espace admin : /admin/  (demandes, médias, joueurs, rangs, exclusions, classement). */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const MENU = require('./menu.js');

const ROOT = __dirname;
const VOL = process.env.RAILWAY_VOLUME_MOUNT_PATH || '';   // hébergeur Railway : le disque persistant est détecté tout seul
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : VOL ? path.join(VOL, 'data') : path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : VOL ? path.join(VOL, 'uploads') : path.join(ROOT, 'uploads');
const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DEV = process.env.ELCAMINO_DEV === '1';              // connexion de test (jamais en production)
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const MAX_UPLOAD = 200 * 1024 * 1024;
const SESSION_MS = 30 * 24 * 3600 * 1000;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ------------------------------------------------------------------ données */
const RANKS = { client: 'Client', habitue: 'Habitué', vip: 'VIP', staff: 'Staff', admin: 'Admin' };
const EVENT_TYPES = ['Anniversaire', 'Soirée privée & VIP', 'Réception & cocktail', 'Événement d’entreprise', 'Privatisation du restaurant', 'Service traiteur', 'Partenariat professionnel', 'Autre'];
const STATUS = { table: ['pending', 'accepted', 'refused'], order: ['pending', 'accepted', 'done', 'refused'] };

const SETTINGS_DEFAULT = {
  status: { mode: 'auto', note: '' },                     // auto | open | closed
  cocktail: { name: '', desc: '' },                       // vide = « selon l'humeur du barman »
  recruit: { barman: true, cuisinier: true },
  loyalty: { enabled: true, habitueAfter: 5, freeEvery: 10 },
  webhook: ''                                             // alertes Discord (adresse du webhook)
};
const mergeDefaults = (d, v) => {
  const o = {};
  for (const k of Object.keys(d)) o[k] = d[k] && typeof d[k] === 'object' ? mergeDefaults(d[k], v && typeof v[k] === 'object' ? v[k] : {}) : (v && v[k] !== undefined ? v[k] : d[k]);
  return o;
};
const emptyDb = () => ({ users: [], sessions: [], reservations: [], events: [], orders: [], creations: [], applications: [], promos: [], giftcards: [], media: [], menuEdits: { items: {}, custom: [] }, settings: {}, meta: {} });
function normalizeDb(d) {
  d = Object.assign(emptyDb(), d);
  d.settings = mergeDefaults(SETTINGS_DEFAULT, d.settings);
  d.menuEdits = Object.assign({ items: {}, custom: [] }, d.menuEdits);
  return d;
}
let db = emptyDb();
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))); } catch { /* première exécution */ }
db = normalizeDb(db);
function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
db.sessions = db.sessions.filter((s) => s.exp > Date.now());

const rid = () => crypto.randomBytes(6).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const codeOf = (p) => p + '-' + Array.from(crypto.randomBytes(5), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
const fullName = (u) => `${u.firstName} ${u.lastName}`;
const hasAdmin = () => db.users.some((u) => u.rank === 'admin');

/* code à usage unique pour devenir le premier administrateur */
if (!hasAdmin() && !db.meta.adminClaim) { db.meta.adminClaim = crypto.randomBytes(6).toString('hex').toUpperCase(); save(); }
if (hasAdmin() && db.meta.adminClaim) { delete db.meta.adminClaim; save(); }
if (db.meta.adminClaim) {
  fs.writeFileSync(path.join(DATA_DIR, 'CODE-ADMIN.txt'),
    `Code pour devenir administrateur (à usage unique) :\n\n${db.meta.adminClaim}\n\n` +
    '1. Ouvrez le site, connectez-vous avec Steam et créez votre profil RP.\n' +
    '2. Allez sur /admin/ et saisissez ce code.\n');
}

/* ------------------------------------------------------------------ utilitaires HTTP */
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => new HttpError(400, msg);

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}
function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new HttpError(413, 'Requête trop volumineuse')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(bad('JSON invalide')); } });
    req.on('error', reject);
  });
}
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split(/=(.*)/s).slice(0, 2)).filter((p) => p[0]));
const ipOf = (req) => (TRUST_PROXY && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress) || '?';
const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
function originOf(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = TRUST_PROXY && req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0] : 'http';
  return `${proto}://${req.headers.host}`;
}
function redirect(res, to, extra = {}) { res.writeHead(302, Object.assign({ location: to, 'cache-control': 'no-store' }, extra)); res.end(); }

const hits = new Map();
function limit(req, key, max, windowMs) {
  const k = key + '|' + ipOf(req), now = Date.now();
  const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) throw new HttpError(429, 'Trop de tentatives, réessayez dans un instant.');
  arr.push(now); hits.set(k, arr);
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some((t) => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();

/* ------------------------------------------------------------------ sessions */
function newSession(req, res, steamId, userId, next) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions.push({ h: sha(token), steamId, userId: userId || null, exp: Date.now() + SESSION_MS });
  save();
  const secure = originOf(req).startsWith('https') ? '; Secure' : '';
  return `ec_sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`;
}
function getSession(req) {
  const t = cookies(req).ec_sid;
  if (!t || !/^[a-f0-9]{64}$/.test(t)) return null;
  const h = sha(t);
  const s = db.sessions.find((x) => x.h === h && x.exp > Date.now());
  return s || null;
}
function getUser(sess) {
  if (!sess || !sess.userId) return null;
  const u = db.users.find((x) => x.id === sess.userId);
  if (!u || u.banned) return null;
  return u;
}
const isStaff = (u) => !!u && (u.rank === 'staff' || u.rank === 'admin');
const isAdmin = (u) => !!u && u.rank === 'admin';

const selfView = (u) => u && ({
  id: u.id, name: fullName(u), firstName: u.firstName, lastName: u.lastName, age: u.age,
  rank: u.rank, rankLabel: RANKS[u.rank], staff: isStaff(u), admin: isAdmin(u)
});

/* ------------------------------------------------------------------ Steam OpenID */
const STEAM = 'https://steamcommunity.com/openid/login';
const usedNonces = new Map();
const safeNext = (n) => (n === '/admin/' ? '/admin/' : '/');
const returnUrl = (req, next) => `${originOf(req)}/api/auth/steam/return?next=${encodeURIComponent(next)}`;

async function verifySteam(query, expectedReturn) {
  if (query.get('openid.mode') !== 'id_res') return null;
  if (query.get('openid.op_endpoint') !== STEAM) return null;
  if (query.get('openid.return_to') !== expectedReturn) return null;
  const m = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(query.get('openid.claimed_id') || '');
  if (!m || query.get('openid.identity') !== query.get('openid.claimed_id')) return null;
  const nonce = query.get('openid.response_nonce') || '';
  const ts = Date.parse(nonce.slice(0, 20));
  if (!ts || Math.abs(Date.now() - ts) > 5 * 60e3 || usedNonces.has(nonce)) return null;
  const body = new URLSearchParams();
  for (const [k, v] of query) if (k.startsWith('openid.')) body.set(k, v);
  body.set('openid.mode', 'check_authentication');
  const r = await fetch(STEAM, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10000) });
  const text = await r.text();
  if (!/is_valid\s*:\s*true/.test(text)) return null;
  usedNonces.set(nonce, Date.now());
  for (const [k, t] of usedNonces) if (Date.now() - t > 10 * 60e3) usedNonces.delete(k);
  return m[1];
}

function finishLogin(req, res, steamId, next) {
  const user = db.users.find((u) => u.steamId === steamId);
  if (user && user.banned) return redirect(res, '/?auth=banned');
  if (user) { user.lastLogin = Date.now(); if (process.env.ADMIN_STEAMID === steamId && user.rank !== 'admin') user.rank = 'admin'; }
  const cookie = newSession(req, res, steamId, user && user.id);
  return redirect(res, next + (next.includes('?') ? '&' : '?') + 'auth=' + (user ? 'ok' : 'profile'), { 'set-cookie': cookie });
}

/* ------------------------------------------------------------------ validation */
const NAME_RE = /^[\p{L}][\p{L} '’-]{1,23}$/u;
function cleanName(v, label) {
  const s = String(v || '').trim().replace(/\s+/g, ' ');
  if (!NAME_RE.test(s)) throw bad(`${label} : 2 à 24 lettres (espaces, tirets et apostrophes autorisés).`);
  return s.charAt(0).toLocaleUpperCase('fr') + s.slice(1);
}
function cleanAge(v) {
  const n = Math.floor(+v);
  if (!(n >= 18 && n <= 99)) throw bad('Âge RP : un nombre entre 18 et 99.');
  return n;
}
const cleanText = (v, max, label, min = 0) => {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  if (s.length < min) throw bad(`${label} : trop court.`);
  if (s.length > max) throw bad(`${label} : ${max} caractères maximum.`);
  return s;
};
function cleanDate(v) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw bad('Date invalide.');
  const d = new Date(s + 'T12:00:00');
  if (isNaN(d)) throw bad('Date invalide.');
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((d - today) / 864e5);
  if (diff < 0) throw bad('Cette date est déjà passée.');
  if (diff > 180) throw bad('Réservation possible jusqu’à 6 mois à l’avance.');
  return s;
}

/* ------------------------------------------------------------------ commandes */
const round2 = (n) => Math.round(n * 100) / 100;
const usd = (n) => `${round2(n).toLocaleString('fr-FR')} $`;
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ carte modifiable (menu.js + corrections de l'admin) */
const PHOTO_SET = new Set(MENU.categories.flatMap((c) => c.items.map((i) => i.photo)));
const COUNT_WORDS = { tapas: ['plat', 'plats'], bar: ['bouteille', 'bouteilles'], cocktails: ['cocktail', 'cocktails'], soft: ['boisson', 'boissons'], special: ['plat', 'plats'] };
const DISH_CATS = new Set(['tapas', 'special']);                  // catégories qui comptent comme « plats » pour le plat offert
const photoOk = (p) => PHOTO_SET.has(p) || db.media.some((m) => m.type === 'image' && '/uploads/' + m.file === p);

function effectiveMenu(forAdmin) {
  const ed = db.menuEdits, ck = db.settings.cocktail;
  const cats = MENU.categories.map((c) => {
    const base = c.items.map((it) => {
      const o = ed.items[it.id] || {};
      const x = Object.assign({}, it, { basePrice: it.price, edited: Object.keys(o).some((k) => k !== 'soldOut' && k !== 'hidden') });
      if (o.price != null) x.price = o.price;
      if (o.name) x.name = o.name;
      if (o.desc != null) x.desc = o.desc;
      if (o.photo && photoOk(o.photo)) x.photo = o.photo;
      x.soldOut = !!o.soldOut; x.hidden = !!o.hidden;
      if (it.id === 'jour' && ck.name) { x.name = 'Cocktail du jour · ' + ck.name; x.desc = ck.desc || 'Le cocktail du jour, préparé par le barman.'; x.tag = 'Du jour'; }
      return x;
    });
    const custom = ed.custom.filter((x) => x.cat === c.id).map((x) => Object.assign({ custom: true, edited: false }, x));
    let items = base.concat(custom);
    if (!forAdmin) items = items.filter((x) => !x.hidden);
    const order = [];
    items.forEach((i) => { const g = i.group || ''; if (!order.includes(g)) order.push(g); });
    items.sort((a, b) => order.indexOf(a.group || '') - order.indexOf(b.group || ''));
    const n = items.filter((i) => !i.hidden).length, w = COUNT_WORDS[c.id] || ['article', 'articles'];
    return Object.assign({}, c, { items, count: `${n} ${n > 1 ? w[1] : w[0]}` });
  }).filter((c) => forAdmin || c.items.length);
  const visible = new Set(cats.flatMap((c) => c.items.filter((i) => !i.hidden).map((i) => i.id)));
  return { currency: MENU.currency, sidePrice: MENU.sidePrice, picks: MENU.picks.filter((id) => visible.has(id)), categories: cats };
}
const cleanPrice = (v) => { const n = round2(+v); if (!(n >= 0 && n <= 100000)) throw bad('Prix invalide (0 à 100 000).'); return n; };

function publicSite() {
  const s = db.settings, L = s.loyalty;
  return { menu: effectiveMenu(false), status: s.status, cocktail: s.cocktail, recruit: s.recruit, loyalty: { enabled: L.enabled, habitueAfter: L.habitueAfter, freeEvery: L.freeEvery } };
}

/* ------------------------------------------------------------------ commandes : prix, réductions, bons */
function priceLines(lines) {
  if (!Array.isArray(lines) || !lines.length) throw bad('Votre panier est vide.');
  if (lines.length > 20) throw bad('Trop de lignes dans le panier.');
  const menu = effectiveMenu(true), byId = new Map();
  for (const c of menu.categories) for (const it of c.items) byId.set(it.id, Object.assign({ cat: c.id, orderable: !!c.orderable }, it));
  let total = 0; const out = [];
  for (const l of lines) {
    const it = byId.get(String(l && l.id));
    if (!it || !it.orderable || it.hidden) throw bad('Un des articles n’est plus disponible.');
    if (it.soldOut) throw bad(`« ${it.name} » est épuisé pour le moment.`);
    const qty = Math.floor(+l.qty);
    if (!(qty >= 1 && qty <= 20)) throw bad('Quantité invalide.');
    let unit = it.price, detail = '';
    if (it.flavors) {
      if (!it.flavors.includes(l.flavor)) throw bad(`Choisissez un goût pour : ${it.name}.`);
      const ids = Array.isArray(l.sides) ? [...new Set(l.sides.map(String))] : [];
      const names = ids.map((sid) => { const s = it.sides.find((x) => x.id === sid); if (!s) throw bad('Accompagnement inconnu.'); return s.name; });
      unit += names.length * menu.sidePrice;
      detail = l.flavor + (names.length ? ' + ' + names.join(', ') : '');
    }
    out.push({ id: it.id, name: it.name, detail, qty, unit, total: round2(unit * qty), dish: DISH_CATS.has(it.cat) });
    total += unit * qty;
  }
  return { lines: out, total: round2(total) };
}

const normCode = (v) => String(v || '').trim().toUpperCase().replace(/\s+/g, '');
const countedOrders = (uid) => db.orders.filter((o) => o.userId === uid && (o.status === 'accepted' || o.status === 'done')).length;
function loyaltyOf(u) {
  const L = db.settings.loyalty, n = countedOrders(u.id), every = L.enabled && L.freeEvery >= 2 ? L.freeEvery : 0;
  return {
    enabled: L.enabled, orders: n, freeEvery: every, habitueAfter: L.habitueAfter,
    available: every ? Math.max(0, Math.floor(n / every) - (u.rewardsUsed || 0)) : 0,
    nextIn: every ? every - (n % every) : null,
    toHabitue: L.enabled && u.rank === 'client' ? Math.max(0, L.habitueAfter - n) : null
  };
}
function loyaltyPromote(uid) {                                   // client -> habitué après N commandes acceptées
  const u = db.users.find((x) => x.id === uid), L = db.settings.loyalty;
  if (u && L.enabled && u.rank === 'client' && countedOrders(uid) >= L.habitueAfter) { u.rank = 'habitue'; return true; }
  return false;
}

function quote(user, b) {
  const priced = priceLines(b.lines), subtotal = priced.total, code = normCode(b.code);
  let discount = 0, label = '', promo = null, reward = false, giftCard = null;
  const promoCard = code ? db.promos.find((x) => x.code === code) : null;
  if (b.useReward) {
    if (promoCard) throw bad('Une seule réduction par commande : choisissez le code promo ou votre plat offert.');
    if (loyaltyOf(user).available < 1) throw bad('Vous n’avez pas de plat offert disponible.');
    const dishes = priced.lines.filter((l) => l.dish);               // le plat offert est un plat (tapas ou spécial), pas une boisson
    if (!dishes.length) throw bad('Le plat offert s’applique à un plat (tapas ou spécial) : ajoutez-en un à votre commande.');
    reward = true; discount = Math.min(...dishes.map((l) => l.unit)); label = 'Plat offert (fidélité)';
  }
  if (code) {
    if (promoCard) {
      const p = promoCard;
      if (!p.active) throw bad('Ce code promo n’est plus actif.');
      if (p.expires && new Date(p.expires + 'T23:59:59') < new Date()) throw bad('Ce code promo a expiré.');
      if (p.minTotal && subtotal < p.minTotal) throw bad(`Ce code demande une commande d’au moins ${usd(p.minTotal)}.`);
      const uses = db.orders.filter((o) => o.promo && o.promo.code === p.code && o.status !== 'refused');
      if (p.maxUses && uses.length >= p.maxUses) throw bad('Ce code a atteint son nombre maximum d’utilisations.');
      if (p.perUser && uses.filter((o) => o.userId === user.id).length >= p.perUser) throw bad('Vous avez déjà utilisé ce code.');
      discount = p.type === 'percent' ? subtotal * p.value / 100 : p.value;
      label = p.type === 'percent' ? `Code ${p.code} (−${p.value} %)` : `Code ${p.code}`;
      promo = { code: p.code, type: p.type, value: p.value };
    } else {
      const g = db.giftcards.find((x) => x.code === code);
      if (!g) throw bad('Code inconnu.');
      if (!g.active) throw bad('Ce bon cadeau n’est plus valable.');
      if (g.balance <= 0) throw bad('Ce bon cadeau est épuisé.');
      giftCard = g;
    }
  }
  discount = Math.min(round2(discount), subtotal);
  const total = round2(subtotal - discount);
  let gift = null, due = total;
  if (giftCard) {
    const amount = round2(Math.min(giftCard.balance, total));
    gift = { code: giftCard.code, amount, balanceAfter: round2(giftCard.balance - amount) };
    due = round2(total - amount);
  }
  return { lines: priced.lines, subtotal, discount, discountLabel: label, promo, reward, gift, total, due };
}
function refundOrder(o) {                                        // commande refusée : on rend plat offert et bon cadeau
  if (o.refunded) return;
  if (o.reward) { const u = db.users.find((x) => x.id === o.userId); if (u) u.rewardsUsed = Math.max(0, (u.rewardsUsed || 0) - 1); }
  if (o.gift) {
    const g = db.giftcards.find((x) => x.code === o.gift.code);
    if (g) { g.balance = round2(g.balance + o.gift.amount); g.uses = g.uses.filter((x) => x.orderId !== o.id); }
  }
  if (o.reward || o.gift) o.refunded = true;
}

/* ------------------------------------------------------------------ alertes Discord (webhook) */
const WEBHOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d{5,25}\/[\w-]{20,120}$/;
const webhookUrl = () => { const u = process.env.DISCORD_WEBHOOK_URL || db.settings.webhook || ''; return WEBHOOK_RE.test(u) ? u : ''; };
const hookQueue = []; let hookBusy = false;
async function sendHook(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  return r;
}
async function pumpHooks() {
  hookBusy = true;
  while (hookQueue.length) {
    const job = hookQueue.shift();
    try {
      const r = await sendHook(job.url, job.body);
      if (r.status === 429 && job.tries++ < 2) { const d = await r.json().catch(() => ({})); hookQueue.unshift(job); await sleep(Math.min(5000, (d.retry_after || 1) * 1000)); }
      else if (!r.ok) console.error('Discord :', r.status);
    } catch (e) { console.error('Discord :', e.message); }
    await sleep(700);
  }
  hookBusy = false;
}
function notify(embed) {
  const url = webhookUrl(); if (!url || hookQueue.length > 50) return;
  hookQueue.push({ url, tries: 0, body: { username: 'El Camino', allowed_mentions: { parse: [] }, embeds: [embed] } });
  if (!hookBusy) pumpHooks();
}
const ADMIN_TAB = { order: 'orders', table: 'reservations', event: 'events', creation: 'creations', application: 'applications' };
function notifyNew(kind, x, req) {
  const e = { url: `${originOf(req)}/admin/#${ADMIN_TAB[kind]}`, timestamp: new Date().toISOString(), footer: { text: 'Cliquez sur le titre pour ouvrir l’espace admin' } };
  const who = { name: 'Joueur', value: clip(x.userName, 100), inline: true };
  if (kind === 'order') {
    const extra = (x.discount ? ` · réduction −${usd(x.discount)}` : '') + (x.gift ? ` · bon cadeau −${usd(x.gift.amount)}` : '');
    Object.assign(e, { title: `🛎️ Nouvelle commande ${x.code}`, color: 0xd63a1e,
      description: clip(x.lines.map((l) => `• ${l.qty} × ${l.name}${l.detail ? ' (' + l.detail + ')' : ''}`).join('\n'), 1800),
      fields: [who, { name: 'Service', value: x.mode === 'emporter' ? 'À emporter' : 'Sur place', inline: true }, { name: 'Total', value: clip(usd(x.total) + extra, 300), inline: true }].concat(x.note ? [{ name: 'Note', value: clip(x.note, 300) }] : []) });
  } else if (kind === 'table') {
    Object.assign(e, { title: `🍽️ Réservation de table ${x.code}`, color: 0xf2b02a, fields: [who, { name: 'Quand', value: `${x.date} à ${x.time}`, inline: true }, { name: 'Personnes', value: String(x.guests), inline: true }].concat(x.note ? [{ name: 'Message', value: clip(x.note, 300) }] : []) });
  } else if (kind === 'event') {
    Object.assign(e, { title: `🎉 Demande d’événement ${x.code}`, color: 0x7b4bd6, description: clip(x.note, 900), fields: [who, { name: 'Type', value: clip(x.type, 100), inline: true }, { name: 'Date', value: x.date, inline: true }, { name: 'Invités', value: String(x.guests), inline: true }] });
  } else if (kind === 'creation') {
    Object.assign(e, { title: `⭐ Création VIP ${x.code}`, color: 0xffc94a, description: clip(`**${x.title}**\n${x.note}`, 900), fields: [who].concat(x.guests ? [{ name: 'Personnes', value: String(x.guests), inline: true }] : []) });
  } else if (kind === 'application') {
    Object.assign(e, { title: `📝 Candidature ${x.job === 'barman' ? 'barman' : 'cuisinier'} ${x.code}`, color: 0x2f8f5b,
      description: clip(`**Expérience :** ${x.experience}\n**Motivation :** ${x.motivation}`, 1500),
      fields: [who, { name: 'Âge RP', value: String(x.userAge), inline: true }, { name: 'Disponibilités', value: clip(x.availability, 200), inline: true }].concat(x.discord ? [{ name: 'Discord', value: clip(x.discord, 60), inline: true }] : []) });
  }
  notify(e);
}

/* ------------------------------------------------------------------ sauvegardes automatiques de la base */
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
let lastBackupSig = '';
function backupNow(tag) {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const data = JSON.stringify(db), sig = sha(data);
    if (!tag && sig === lastBackupSig) return null;               // rien n'a changé depuis la dernière copie
    lastBackupSig = sig;
    const d = new Date(), pad = (n) => String(n).padStart(2, '0');
    const name = `db-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}h${pad(d.getMinutes())}m${pad(d.getSeconds())}${tag ? '-' + tag : ''}.json`;
    fs.writeFileSync(path.join(BACKUP_DIR, name), data);
    const all = fs.readdirSync(BACKUP_DIR).filter((f) => /^db-[\w.\-]+\.json$/.test(f)).sort();
    all.slice(0, Math.max(0, all.length - 60)).forEach((f) => fs.rmSync(path.join(BACKUP_DIR, f), { force: true }));   // on garde les 60 plus récentes
    return name;
  } catch (e) { console.error('Sauvegarde :', e.message); return null; }
}
const listBackups = () => {
  try { return fs.readdirSync(BACKUP_DIR).filter((f) => /^db-[\w.\-]+\.json$/.test(f)).sort().reverse().map((f) => { const s = fs.statSync(path.join(BACKUP_DIR, f)); return { name: f, size: s.size, at: s.mtimeMs }; }); } catch { return []; }
};

function leaderboard(limitN, withIds) {
  const m = new Map();
  for (const o of db.orders) {
    if (o.status !== 'accepted' && o.status !== 'done') continue;
    const e = m.get(o.userId) || { userId: o.userId, orders: 0, total: 0, dishes: 0 };
    e.orders++; e.total += o.total; e.dishes += o.lines.reduce((a, l) => a + l.qty, 0);
    m.set(o.userId, e);
  }
  const rows = [...m.values()].map((e) => {
    const u = db.users.find((x) => x.id === e.userId);
    if (!u || u.banned) return null;
    const r = { name: fullName(u), rank: u.rank, rankLabel: RANKS[u.rank], orders: e.orders, dishes: e.dishes, total: e.total };
    if (withIds) { r.userId = u.id; r.steamId = u.steamId; }
    return r;
  }).filter(Boolean).sort((a, b) => b.orders - a.orders || b.total - a.total);
  rows.forEach((r, i) => { r.pos = i + 1; });
  return limitN ? rows.slice(0, limitN) : rows;
}

/* ------------------------------------------------------------------ médias */
const UPLOAD_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4', 'video/webm': '.webm' };
function sniffOk(ct, b) {
  const s = (a, z) => b.slice(a, z).toString('latin1');
  switch (ct) {
    case 'image/jpeg': return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/png': return b[0] === 0x89 && s(1, 4) === 'PNG';
    case 'image/gif': return s(0, 4) === 'GIF8';
    case 'image/webp': return s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP';
    case 'video/mp4': return s(4, 8) === 'ftyp';
    case 'video/webm': return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    default: return false;
  }
}
async function handleUpload(req, res, u, user) {
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = UPLOAD_TYPES[ct];
  if (!ext) throw new HttpError(415, 'Format non pris en charge (JPG, PNG, WebP, GIF, MP4 ou WebM).');
  if ((+req.headers['content-length'] || 0) > MAX_UPLOAD) throw new HttpError(413, 'Fichier trop lourd (200 Mo maximum).');
  const file = rid() + rid() + ext, dest = path.join(UPLOAD_DIR, file);
  try {
    await new Promise((resolve, reject) => {
      let n = 0; const ws = fs.createWriteStream(dest);
      req.on('data', (c) => { n += c.length; if (n > MAX_UPLOAD) { ws.destroy(); req.destroy(); reject(new HttpError(413, 'Fichier trop lourd (200 Mo maximum).')); } });
      req.on('error', reject); ws.on('error', reject); ws.on('finish', resolve);
      req.pipe(ws);
    });
    const fd = fs.openSync(dest, 'r'); const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
    if (!sniffOk(ct, head)) throw bad('Le contenu du fichier ne correspond pas à son format.');
  } catch (e) { fs.rm(dest, () => {}); throw e; }
  const item = {
    id: rid(), file, type: ct.startsWith('video') ? 'video' : 'image', caption: cleanText(u.searchParams.get('caption') || '', 120, 'Légende'),
    name: cleanText(u.searchParams.get('name') || '', 120, 'Nom'), createdAt: Date.now(), by: fullName(user)
  };
  db.media.unshift(item); save();
  return item;
}
const mediaView = (m) => ({ id: m.id, url: '/uploads/' + m.file, type: m.type, caption: m.caption, createdAt: m.createdAt });

/* ------------------------------------------------------------------ API */
async function api(req, res, u) {
  const method = req.method, p = u.pathname;
  const write = method !== 'GET' && method !== 'HEAD';
  if (write && req.headers['x-requested-with'] !== 'elcamino') throw new HttpError(403, 'Requête refusée.');
  const sess = getSession(req);
  const user = getUser(sess);
  let m;
  const need = () => { if (!user) throw new HttpError(401, 'Connectez-vous avec Steam pour continuer.'); return user; };
  const needStaff = () => { if (!isStaff(need())) throw new HttpError(403, 'Accès réservé à l’équipe.'); };
  const needAdmin = () => { if (!isAdmin(need())) throw new HttpError(403, 'Accès réservé aux administrateurs.'); };

  /* ----- authentification Steam ----- */
  if (method === 'GET' && p === '/api/auth/steam') {
    limit(req, 'steam', 30, 10 * 60e3);
    const next = safeNext(u.searchParams.get('next'));
    const q = new URLSearchParams({
      'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'checkid_setup',
      'openid.return_to': returnUrl(req, next), 'openid.realm': originOf(req),
      'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select', 'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
    });
    return redirect(res, `${STEAM}?${q}`);
  }
  if (method === 'GET' && p === '/api/auth/steam/return') {
    limit(req, 'steam-return', 30, 10 * 60e3);
    const next = safeNext(u.searchParams.get('next'));
    let steamId = null;
    try { steamId = await verifySteam(u.searchParams, returnUrl(req, next)); } catch (e) { console.error('Steam :', e.message); }
    if (!steamId) return redirect(res, next + '?auth=failed');
    return finishLogin(req, res, steamId, next);
  }
  if (method === 'GET' && p === '/api/auth/dev') {                // uniquement avec ELCAMINO_DEV=1, en local
    if (!DEV || !isLoopback(req)) throw new HttpError(404, 'Introuvable');
    const sid = String(u.searchParams.get('steamid') || '');
    if (!/^\d{17}$/.test(sid)) throw bad('steamid invalide');
    return finishLogin(req, res, sid, safeNext(u.searchParams.get('next')));
  }
  if (method === 'POST' && p === '/api/logout') {
    if (sess) { db.sessions = db.sessions.filter((s) => s !== sess); save(); }
    res.setHeader('set-cookie', 'ec_sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return json(res, 200, { ok: true });
  }
  if (method === 'GET' && p === '/api/me') {
    return json(res, 200, { user: selfView(user), pending: !!(sess && !sess.userId), dev: DEV && isLoopback(req), canClaim: !hasAdmin(), ranks: RANKS, eventTypes: EVENT_TYPES });
  }
  if (method === 'POST' && p === '/api/profile') {                // création de l'utilisateur après Steam
    if (!sess || sess.userId) throw new HttpError(401, 'Connectez-vous d’abord avec Steam.');
    limit(req, 'profile', 20, 3600e3);
    const b = await readJson(req);
    const lastName = cleanName(b.lastName, 'Nom RP'), firstName = cleanName(b.firstName, 'Prénom RP'), age = cleanAge(b.age);
    if (db.users.some((x) => x.steamId === sess.steamId)) throw new HttpError(409, 'Ce compte Steam existe déjà.');
    if (db.users.some((x) => x.firstName.toLowerCase() === firstName.toLowerCase() && x.lastName.toLowerCase() === lastName.toLowerCase())) throw new HttpError(409, 'Ce nom RP est déjà pris.');
    const nu = { id: rid(), steamId: sess.steamId, firstName, lastName, age, rank: process.env.ADMIN_STEAMID === sess.steamId ? 'admin' : 'client', banned: false, createdAt: Date.now(), lastLogin: Date.now() };
    db.users.push(nu); sess.userId = nu.id; save();
    return json(res, 201, { user: selfView(nu) });
  }

  /* ----- public ----- */
  if (method === 'GET' && p === '/api/leaderboard') return json(res, 200, { rows: leaderboard(10, false) });
  if (method === 'GET' && p === '/api/media') return json(res, 200, { items: db.media.map(mediaView) });
  if (method === 'GET' && p === '/api/site') return json(res, 200, publicSite());
  if (method === 'GET' && p === '/api/status') return json(res, 200, { status: db.settings.status, cocktail: db.settings.cocktail });

  /* ----- demandes des joueurs ----- */
  if (method === 'POST' && p === '/api/reservations') {
    need(); limit(req, 'reserve', 12, 3600e3);
    const b = await readJson(req);
    const time = String(b.time || '');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('Heure invalide.');
    const guests = Math.floor(+b.guests);
    if (!(guests >= 1 && guests <= 12)) throw bad('Entre 1 et 12 personnes (au-delà, faites une demande d’événement).');
    if (db.reservations.filter((r) => r.userId === user.id && r.status === 'pending').length >= 4) throw new HttpError(429, 'Vous avez déjà 4 demandes en attente.');
    const r = { id: rid(), code: codeOf('T'), userId: user.id, userName: fullName(user), steamId: user.steamId, date: cleanDate(b.date), time, guests, note: cleanText(b.note, 300, 'Message'), status: 'pending', createdAt: Date.now() };
    db.reservations.unshift(r); save(); notifyNew('table', r, req);
    return json(res, 201, { item: r });
  }
  if (method === 'POST' && p === '/api/events') {
    need(); limit(req, 'event', 8, 3600e3);
    const b = await readJson(req);
    if (!EVENT_TYPES.includes(b.type)) throw bad('Choisissez un type d’événement.');
    const guests = Math.floor(+b.guests);
    if (!(guests >= 5 && guests <= 300)) throw bad('Nombre d’invités : entre 5 et 300.');
    if (db.events.filter((r) => r.userId === user.id && r.status === 'pending').length >= 3) throw new HttpError(429, 'Vous avez déjà 3 demandes d’événement en attente.');
    const e = { id: rid(), code: codeOf('E'), userId: user.id, userName: fullName(user), steamId: user.steamId, type: b.type, date: cleanDate(b.date), guests, note: cleanText(b.note, 1000, 'Description', 10), status: 'pending', createdAt: Date.now() };
    db.events.unshift(e); save(); notifyNew('event', e, req);
    return json(res, 201, { item: e });
  }
  if (method === 'POST' && p === '/api/orders') {
    need(); limit(req, 'order', 15, 3600e3);
    const b = await readJson(req);
    if (db.settings.status.mode === 'closed') throw new HttpError(409, 'Le restaurant est fermé pour le moment : les commandes reprendront à l’ouverture.');
    const q = quote(user, b);
    if (!['surplace', 'emporter'].includes(b.mode)) throw bad('Choisissez « sur place » ou « à emporter ».');
    if (db.orders.filter((o) => o.userId === user.id && o.status === 'pending').length >= 3) throw new HttpError(429, 'Vous avez déjà 3 commandes en attente de validation.');
    const o = {
      id: rid(), code: codeOf('C'), userId: user.id, userName: fullName(user), steamId: user.steamId,
      lines: q.lines, subtotal: q.subtotal, discount: q.discount, discountLabel: q.discountLabel, promo: q.promo, reward: q.reward,
      gift: q.gift ? { code: q.gift.code, amount: q.gift.amount } : null, total: q.total, due: q.due,
      mode: b.mode, note: cleanText(b.note, 300, 'Note'), status: 'pending', createdAt: Date.now()
    };
    if (q.reward) user.rewardsUsed = (user.rewardsUsed || 0) + 1;
    if (q.gift) { const g = db.giftcards.find((x) => x.code === q.gift.code); g.balance = round2(g.balance - q.gift.amount); g.uses.push({ orderId: o.id, code: o.code, amount: q.gift.amount, by: fullName(user), at: Date.now() }); }
    db.orders.unshift(o); save(); notifyNew('order', o, req);
    return json(res, 201, { item: o });
  }
  if (method === 'POST' && p === '/api/creations') {            // plats hors carte : réservé aux VIP (et à l'équipe)
    need();
    if (!['vip', 'staff', 'admin'].includes(user.rank)) throw new HttpError(403, 'Cette fonction est réservée aux membres VIP.');
    limit(req, 'creation', 10, 3600e3);
    const b = await readJson(req);
    if (db.creations.filter((r) => r.userId === user.id && r.status === 'pending').length >= 3) throw new HttpError(429, 'Vous avez déjà 3 demandes de création en attente.');
    const guests = b.guests === undefined || b.guests === '' ? 0 : Math.floor(+b.guests);
    if (guests && !(guests >= 1 && guests <= 100)) throw bad('Nombre de personnes : entre 1 et 100.');
    const c = { id: rid(), code: codeOf('V'), userId: user.id, userName: fullName(user), steamId: user.steamId, title: cleanText(b.title, 80, 'Nom du plat', 3), note: cleanText(b.note, 800, 'Description', 10), guests, date: b.date ? cleanDate(b.date) : '', status: 'pending', createdAt: Date.now() };
    db.creations.unshift(c); save(); notifyNew('creation', c, req);
    return json(res, 201, { item: c });
  }
  if (method === 'POST' && p === '/api/applications') {         // candidature barman / cuisinier
    need(); limit(req, 'apply', 6, 3600e3);
    const b = await readJson(req);
    if (!['barman', 'cuisinier'].includes(b.job)) throw bad('Choisissez un poste : barman ou cuisinier.');
    if (!db.settings.recruit[b.job]) throw bad('Ce poste est pourvu pour le moment.');
    if (isStaff(user)) throw bad('Vous faites déjà partie de l’équipe.');
    const mine = db.applications.filter((a) => a.userId === user.id && a.status === 'pending');
    if (mine.some((a) => a.job === b.job)) throw new HttpError(429, 'Vous avez déjà une candidature en attente pour ce poste.');
    if (mine.length >= 2) throw new HttpError(429, 'Vous avez déjà 2 candidatures en attente.');
    const a = {
      id: rid(), code: codeOf('A'), userId: user.id, userName: fullName(user), steamId: user.steamId, userAge: user.age, job: b.job,
      experience: cleanText(b.experience, 800, 'Expérience', 20), motivation: cleanText(b.motivation, 800, 'Motivation', 20),
      availability: cleanText(b.availability, 200, 'Disponibilités', 3), discord: cleanText(b.discord, 40, 'Discord'),
      status: 'pending', createdAt: Date.now()
    };
    db.applications.unshift(a); save(); notifyNew('application', a, req);
    return json(res, 201, { item: a });
  }
  if (method === 'POST' && p === '/api/quote') {                 // prix exact (réductions comprises) avant d'envoyer la commande
    need(); limit(req, 'quote', 90, 10 * 60e3);
    const b = await readJson(req);
    const q = quote(user, b);
    return json(res, 200, { quote: q });
  }
  if (method === 'GET' && p === '/api/my') {
    need();
    const mine = (arr) => arr.filter((x) => x.userId === user.id).slice(0, 30);
    return json(res, 200, { orders: mine(db.orders), reservations: mine(db.reservations), events: mine(db.events), creations: mine(db.creations), applications: mine(db.applications), loyalty: loyaltyOf(user), rank: user.rank, rankLabel: RANKS[user.rank] });
  }

  /* ----- administration ----- */
  if (method === 'POST' && p === '/api/admin/claim') {
    need(); limit(req, 'claim', 8, 3600e3);
    const b = await readJson(req);
    const code = String(b.code || '').trim().toUpperCase();
    if (!db.meta.adminClaim) throw new HttpError(403, 'Un administrateur existe déjà.');
    const a = Buffer.from(code), z = Buffer.from(db.meta.adminClaim);
    if (a.length !== z.length || !crypto.timingSafeEqual(a, z)) throw new HttpError(403, 'Code incorrect.');
    user.rank = 'admin'; delete db.meta.adminClaim; save();
    fs.rm(path.join(DATA_DIR, 'CODE-ADMIN.txt'), () => {});
    return json(res, 200, { user: selfView(user) });
  }
  if (p.startsWith('/api/admin/')) {
    needStaff();
    if (method === 'GET' && p === '/api/admin/summary') {
      const pend = (a) => a.filter((x) => x.status === 'pending').length;
      return json(res, 200, { orders: pend(db.orders), reservations: pend(db.reservations), events: pend(db.events), creations: pend(db.creations), applications: pend(db.applications), users: db.users.length, media: db.media.length, status: db.settings.status.mode });
    }
    if (method === 'GET' && (m = /^\/api\/admin\/(orders|reservations|events|creations|applications)$/.exec(p))) return json(res, 200, { items: db[m[1]] });
    if (method === 'POST' && (m = /^\/api\/admin\/(orders|reservations|events|creations|applications)\/([a-f0-9]+)$/.exec(p))) {
      const item = db[m[1]].find((x) => x.id === m[2]);
      if (!item) throw new HttpError(404, 'Demande introuvable.');
      const b = await readJson(req);
      const allowed = m[1] === 'orders' ? STATUS.order : STATUS.table;
      if (!allowed.includes(b.status)) throw bad('Statut invalide.');
      if (m[1] === 'orders' && item.status === 'refused' && b.status !== 'refused' && (item.reward || item.gift)) throw bad('Cette commande a été remboursée (plat offert ou bon cadeau rendu) : le joueur doit repasser commande.');
      item.status = b.status; item.handledBy = fullName(user); item.handledAt = Date.now();
      item.reason = cleanText(b.reason, 300, 'Message');            // motif du refus, ou petit mot pour le joueur
      if (m[1] === 'creations' && b.price !== undefined && b.price !== '') {
        const pr = +b.price; if (!(pr >= 0 && pr <= 100000)) throw bad('Prix invalide.');
        item.price = pr;
      }
      let promoted = false;
      if (m[1] === 'orders') {
        if (b.status === 'refused') refundOrder(item);
        else if (b.status === 'accepted' || b.status === 'done') promoted = loyaltyPromote(item.userId);
      }
      if (m[1] === 'applications' && b.hire) {                      // accepter + donner le rang Staff (administrateurs seulement)
        needAdmin();
        if (b.status !== 'accepted') throw bad('Acceptez d’abord la candidature.');
        const cand = db.users.find((x) => x.id === item.userId);
        if (!cand) throw bad('Le compte du candidat n’existe plus.');
        if (cand.rank !== 'admin') cand.rank = 'staff';
        item.hired = true;
      }
      save();
      return json(res, 200, { item, promoted });
    }

    /* — carte : le personnel peut déclarer « épuisé », les administrateurs modifient tout — */
    if (method === 'GET' && p === '/api/admin/menu') {
      const photos = [...PHOTO_SET].concat(db.media.filter((x) => x.type === 'image').map((x) => '/uploads/' + x.file));
      return json(res, 200, { menu: effectiveMenu(true), photos, canEdit: isAdmin(user) });
    }
    if (method === 'POST' && (m = /^\/api\/admin\/menu\/item\/([\w-]+)$/.exec(p))) {
      const b = await readJson(req), id = m[1];
      const custom = db.menuEdits.custom.find((x) => x.id === id), base = MENU.find(id);
      if (!custom && !base) throw new HttpError(404, 'Plat introuvable.');
      const fields = Object.keys(b).filter((k) => k !== 'soldOut');
      if (fields.length) needAdmin();                                // seul « épuisé » est ouvert au personnel
      const target = custom || (db.menuEdits.items[id] = db.menuEdits.items[id] || {});
      if (b.soldOut !== undefined) target.soldOut = !!b.soldOut;
      if (b.hidden !== undefined) target.hidden = !!b.hidden;
      if (b.name !== undefined) target.name = cleanText(b.name, 60, 'Nom', 2);
      if (b.desc !== undefined) target.desc = cleanText(b.desc, 160, 'Description');
      if (b.price !== undefined) target.price = cleanPrice(b.price);
      if (b.photo !== undefined) { if (!photoOk(b.photo)) throw bad('Photo inconnue.'); target.photo = b.photo; }
      if (custom && b.tag !== undefined) custom.tag = cleanText(b.tag, 24, 'Étiquette');
      if (!custom) {                                                 // on ne garde que ce qui diffère de menu.js
        for (const k of Object.keys(target)) if ((k === 'soldOut' || k === 'hidden') ? !target[k] : target[k] === base[k]) delete target[k];
        if (!Object.keys(target).length) delete db.menuEdits.items[id];
      }
      save();
      const flat = effectiveMenu(true).categories.flatMap((c) => c.items).find((x) => x.id === id);
      return json(res, 200, { item: flat });
    }
    if (method === 'POST' && p === '/api/admin/menu/custom') {
      needAdmin();
      const b = await readJson(req);
      if (!MENU.categories.some((c) => c.id === b.cat)) throw bad('Catégorie inconnue.');
      if (db.menuEdits.custom.length >= 60) throw bad('Trop de plats ajoutés (60 maximum).');
      if (!photoOk(b.photo)) throw bad('Choisissez une photo dans la liste.');
      const it = { id: 'c' + rid(), cat: b.cat, name: cleanText(b.name, 60, 'Nom', 2), desc: cleanText(b.desc, 160, 'Description'), price: cleanPrice(b.price), photo: b.photo, tag: cleanText(b.tag, 24, 'Étiquette'), veg: !!b.veg, soldOut: false, hidden: false };
      db.menuEdits.custom.push(it); save();
      return json(res, 201, { item: it });
    }
    if (method === 'DELETE' && (m = /^\/api\/admin\/menu\/custom\/(\w+)$/.exec(p))) {
      needAdmin();
      const i = db.menuEdits.custom.findIndex((x) => x.id === m[1]);
      if (i < 0) throw new HttpError(404, 'Plat introuvable.');
      db.menuEdits.custom.splice(i, 1); save();
      return json(res, 200, { ok: true });
    }
    if (method === 'DELETE' && (m = /^\/api\/admin\/menu\/item\/([\w-]+)$/.exec(p))) {   // remettre un plat tel que dans menu.js
      needAdmin(); delete db.menuEdits.items[m[1]]; save();
      return json(res, 200, { ok: true });
    }

    /* — réglages : statut du restaurant et cocktail du jour (personnel) ; reste réservé aux administrateurs — */
    if (method === 'GET' && p === '/api/admin/settings') {
      const s = db.settings, admin = isAdmin(user);
      return json(res, 200, { status: s.status, cocktail: s.cocktail, recruit: s.recruit, loyalty: s.loyalty, canEdit: admin,
        webhook: admin ? { fromEnv: !!process.env.DISCORD_WEBHOOK_URL, configured: !!webhookUrl(), hint: webhookUrl() ? webhookUrl().replace(/\/[\w-]{8,}$/, '/…') : '' } : undefined });
    }
    if (method === 'POST' && p === '/api/admin/settings') {
      const b = await readJson(req), s = db.settings;
      if (b.status !== undefined) {
        const st = b.status || {};
        if (!['auto', 'open', 'closed'].includes(st.mode)) throw bad('Statut invalide.');
        s.status = { mode: st.mode, note: cleanText(st.note, 80, 'Message') };
      }
      if (b.cocktail !== undefined) {
        const ck = b.cocktail || {};
        s.cocktail = { name: cleanText(ck.name, 40, 'Nom du cocktail'), desc: cleanText(ck.desc, 140, 'Description') };
      }
      if (b.recruit !== undefined) { needAdmin(); s.recruit = { barman: !!(b.recruit || {}).barman, cuisinier: !!(b.recruit || {}).cuisinier }; }
      if (b.loyalty !== undefined) {
        needAdmin();
        const L = b.loyalty || {}, a = Math.floor(+L.habitueAfter), f = Math.floor(+L.freeEvery);
        if (!(a >= 1 && a <= 500)) throw bad('« Habitué après » : un nombre entre 1 et 500.');
        if (!(f === 0 || (f >= 2 && f <= 500))) throw bad('« Plat offert toutes les » : 0 (désactivé) ou un nombre entre 2 et 500.');
        s.loyalty = { enabled: !!L.enabled, habitueAfter: a, freeEvery: f };
      }
      if (b.webhook !== undefined) {
        needAdmin();
        const w = String(b.webhook || '').trim();
        if (w && !WEBHOOK_RE.test(w)) throw bad('Adresse de webhook Discord invalide (elle commence par https://discord.com/api/webhooks/).');
        s.webhook = w;
      }
      save();
      return json(res, 200, { ok: true, status: s.status, cocktail: s.cocktail, recruit: s.recruit, loyalty: s.loyalty });
    }
    if (method === 'POST' && p === '/api/admin/webhook/test') {
      needAdmin(); limit(req, 'hooktest', 6, 10 * 60e3);
      const url = webhookUrl();
      if (!url) throw bad('Aucun webhook Discord configuré.');
      let r; try { r = await sendHook(url, { username: 'El Camino', allowed_mentions: { parse: [] }, embeds: [{ title: '✅ Alertes El Camino branchées', description: 'Les nouvelles commandes, réservations, événements, créations VIP et candidatures arriveront ici.', color: 0x2f8f5b, url: `${originOf(req)}/admin/` }] }); }
      catch (e) { throw bad('Discord n’a pas répondu : ' + e.message); }
      if (!r.ok) throw bad(`Discord a refusé le message (code ${r.status}). Vérifiez l’adresse du webhook.`);
      return json(res, 200, { ok: true });
    }

    /* — sauvegardes de la base (administrateurs) — */
    if (p === '/api/admin/backups' && method === 'GET') { needAdmin(); return json(res, 200, { items: listBackups() }); }
    if (p === '/api/admin/backups' && method === 'POST') {
      needAdmin(); limit(req, 'backup', 12, 3600e3);
      const name = backupNow('manuelle');
      return json(res, 201, { name, items: listBackups() });
    }
    if (method === 'GET' && (m = /^\/api\/admin\/backups\/(db-[\w.\-]+\.json)$/.exec(p))) {
      needAdmin();
      const f = path.join(BACKUP_DIR, path.basename(m[1]));
      if (!fs.existsSync(f)) throw new HttpError(404, 'Sauvegarde introuvable.');
      const copy = JSON.parse(fs.readFileSync(f, 'utf8')); copy.sessions = [];      // jamais de sessions dans un fichier téléchargé
      const buf = Buffer.from(JSON.stringify(copy, null, 1));
      res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="${path.basename(m[1])}"`, 'content-length': buf.length, 'cache-control': 'no-store' });
      return res.end(buf);
    }

    /* — fidélité : codes promo et bons cadeaux (administrateurs) — */
    if (method === 'GET' && p === '/api/admin/promos') {
      needAdmin();
      const used = (code) => db.orders.filter((o) => o.promo && o.promo.code === code && o.status !== 'refused').length;
      return json(res, 200, { promos: db.promos.map((x) => Object.assign({}, x, { used: used(x.code) })), giftcards: db.giftcards });
    }
    if (method === 'POST' && p === '/api/admin/promos') {
      needAdmin();
      const b = await readJson(req);
      if (!['percent', 'amount'].includes(b.type)) throw bad('Type de réduction invalide.');
      const value = round2(+b.value);
      if (!(value > 0) || (b.type === 'percent' && value > 100) || value > 100000) throw bad(b.type === 'percent' ? 'Pourcentage : entre 1 et 100.' : 'Montant invalide.');
      const code = normCode(b.code) || ('EC' + crypto.randomBytes(3).toString('hex').toUpperCase());
      if (!/^[A-Z0-9\-]{3,24}$/.test(code)) throw bad('Le code doit faire 3 à 24 caractères (lettres, chiffres, tirets).');
      if (db.promos.some((x) => x.code === code) || db.giftcards.some((x) => x.code === code)) throw bad('Ce code existe déjà.');
      if (db.promos.length >= 200) throw bad('Trop de codes promo.');
      const int = (v, mx) => { const n = Math.floor(+v); return n >= 1 && n <= mx ? n : 0; };
      let expires = '';
      if (b.expires) { expires = String(b.expires); if (!/^\d{4}-\d{2}-\d{2}$/.test(expires) || isNaN(new Date(expires + 'T12:00:00'))) throw bad('Date d’expiration invalide.'); }
      const pr = { id: rid(), code, type: b.type, value, active: true, maxUses: int(b.maxUses, 100000), perUser: int(b.perUser, 1000), minTotal: b.minTotal ? cleanPrice(b.minTotal) : 0, expires, note: cleanText(b.note, 80, 'Note'), createdAt: Date.now(), createdBy: fullName(user) };
      db.promos.unshift(pr); save();
      return json(res, 201, { item: pr });
    }
    if ((m = /^\/api\/admin\/promos\/([A-Z0-9\-]{3,24})$/.exec(p))) {
      needAdmin();
      const pr = db.promos.find((x) => x.code === m[1]);
      if (!pr) throw new HttpError(404, 'Code introuvable.');
      if (method === 'POST') { const b = await readJson(req); if (b.active !== undefined) pr.active = !!b.active; save(); return json(res, 200, { item: pr }); }
      if (method === 'DELETE') { db.promos = db.promos.filter((x) => x !== pr); save(); return json(res, 200, { ok: true }); }
    }
    if (method === 'POST' && p === '/api/admin/giftcards') {
      needAdmin();
      const b = await readJson(req), amount = round2(+b.amount);
      if (!(amount > 0 && amount <= 1000000)) throw bad('Montant invalide.');
      if (db.giftcards.length >= 500) throw bad('Trop de bons cadeaux.');
      const AL = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', pick = (n) => Array.from(crypto.randomBytes(n), (x) => AL[x % AL.length]).join('');
      let code; do { code = `CAMINO-${pick(4)}-${pick(4)}`; } while (db.giftcards.some((x) => x.code === code));
      const g = { id: rid(), code, amount, balance: amount, active: true, note: cleanText(b.note, 80, 'Note'), uses: [], createdAt: Date.now(), createdBy: fullName(user) };
      db.giftcards.unshift(g); save();
      return json(res, 201, { item: g });
    }
    if ((m = /^\/api\/admin\/giftcards\/([A-Z0-9\-]{6,24})$/.exec(p))) {
      needAdmin();
      const g = db.giftcards.find((x) => x.code === m[1]);
      if (!g) throw new HttpError(404, 'Bon cadeau introuvable.');
      if (method === 'POST') { const b = await readJson(req); if (b.active !== undefined) g.active = !!b.active; save(); return json(res, 200, { item: g }); }
      if (method === 'DELETE') { db.giftcards = db.giftcards.filter((x) => x !== g); save(); return json(res, 200, { ok: true }); }
    }
    if (method === 'GET' && p === '/api/admin/leaderboard') return json(res, 200, { rows: leaderboard(0, true) });
    if (method === 'GET' && p === '/api/admin/media') return json(res, 200, { items: db.media.map((x) => Object.assign(mediaView(x), { by: x.by, name: x.name })) });
    if (method === 'POST' && p === '/api/admin/media') { const it = await handleUpload(req, res, u, user); return json(res, 201, { item: mediaView(it) }); }
    if ((m = /^\/api\/admin\/media\/([a-f0-9]+)$/.exec(p))) {
      const i = db.media.findIndex((x) => x.id === m[1]);
      if (i < 0) throw new HttpError(404, 'Média introuvable.');
      if (method === 'PATCH') { const b = await readJson(req); db.media[i].caption = cleanText(b.caption, 120, 'Légende'); save(); return json(res, 200, { item: mediaView(db.media[i]) }); }
      if (method === 'DELETE') { const [rm] = db.media.splice(i, 1); save(); fs.rm(path.join(UPLOAD_DIR, path.basename(rm.file)), () => {}); return json(res, 200, { ok: true }); }
    }

    /* — joueurs : réservé aux administrateurs — */
    if (p === '/api/admin/users' && method === 'GET') {
      needAdmin();
      return json(res, 200, { ranks: RANKS, items: db.users.map((x) => Object.assign({}, x, { name: fullName(x), orders: db.orders.filter((o) => o.userId === x.id && (o.status === 'accepted' || o.status === 'done')).length })) });
    }
    if ((m = /^\/api\/admin\/users\/([a-f0-9]+)$/.exec(p))) {
      needAdmin();
      const target = db.users.find((x) => x.id === m[1]);
      if (!target) throw new HttpError(404, 'Joueur introuvable.');
      const lastAdmin = target.rank === 'admin' && db.users.filter((x) => x.rank === 'admin').length <= 1;
      if (method === 'POST') {
        const b = await readJson(req);
        if (b.rank !== undefined) {
          if (!RANKS[b.rank]) throw bad('Rang inconnu.');
          if (target.rank === 'admin' && b.rank !== 'admin' && (lastAdmin || target.id === user.id)) throw bad('Impossible de retirer le rang du dernier administrateur (ou de vous-même).');
          target.rank = b.rank;
        }
        if (b.banned !== undefined) {
          if (target.id === user.id || lastAdmin) throw bad('Vous ne pouvez pas vous exclure vous-même.');
          target.banned = !!b.banned;
          if (target.banned) db.sessions = db.sessions.filter((s) => s.userId !== target.id);
        }
        if (b.firstName !== undefined) target.firstName = cleanName(b.firstName, 'Prénom RP');
        if (b.lastName !== undefined) target.lastName = cleanName(b.lastName, 'Nom RP');
        if (b.age !== undefined) target.age = cleanAge(b.age);
        save();
        return json(res, 200, { item: Object.assign({}, target, { name: fullName(target) }) });
      }
      if (method === 'DELETE') {
        if (target.id === user.id || lastAdmin) throw bad('Vous ne pouvez pas supprimer ce compte.');
        db.users = db.users.filter((x) => x !== target);
        db.sessions = db.sessions.filter((s) => s.userId !== target.id);
        save();
        return json(res, 200, { ok: true });
      }
    }
  }
  throw new HttpError(404, 'Introuvable');
}

/* ------------------------------------------------------------------ fichiers statiques */
const MIME = { '.webmanifest': 'application/manifest+json', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ico': 'image/x-icon' };
const ROOT_FILES = new Set(['index.html', 'styles.css', 'main.js', 'menu.js', 'shop.js', 'manifest.webmanifest', 'sw.js']);

/* données dynamiques de la page d'accueil (carte à jour, statut, cocktail du jour…) : chargées avant main.js */
function siteDataJs(res) {
  const data = JSON.stringify(publicSite()).replace(/</g, '\\u003c').split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
  const js = `window.SITE=${data};(function(){var M=window.MENU,S=window.SITE;if(M&&S&&S.menu){M.categories=S.menu.categories;M.picks=S.menu.picks;M.sidePrice=S.menu.sidePrice;}})();`;
  res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
  res.end(js);
}
const PUBLIC_DIRS = ['assets/', 'uploads/', 'admin/'];

function serveStatic(req, res, u) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Méthode non autorisée');
  let rel;
  try { rel = decodeURIComponent(u.pathname); } catch { throw bad('URL invalide'); }
  if (rel.includes('\0') || rel.includes('\\')) throw bad('URL invalide');
  if (rel === '/admin') return redirect(res, '/admin/');
  rel = path.posix.normalize(rel).replace(/^\/+/, '');
  if (rel === '' ) rel = 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  if (!(ROOT_FILES.has(rel) || PUBLIC_DIRS.some((d) => rel.startsWith(d)))) throw new HttpError(404, 'Introuvable');
  const isUpload = rel.startsWith('uploads/');
  const base = isUpload ? UPLOAD_DIR : ROOT;
  const file = path.join(base, isUpload ? rel.slice('uploads/'.length) : rel);
  if (!file.startsWith(base + path.sep)) throw new HttpError(404, 'Introuvable');
  let st;
  try { st = fs.statSync(file); } catch { throw new HttpError(404, 'Introuvable'); }
  if (!st.isFile()) throw new HttpError(404, 'Introuvable');
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext]; if (!type) throw new HttpError(404, 'Introuvable');
  if (rel === 'index.html') {                                  // met l'adresse du site dans les balises d'aperçu (Discord, etc.)
    const origin = originOf(req), safe = /^https?:\/\/[\w.\-:\[\]]+$/.test(origin) ? origin : '';
    const html = Buffer.from(fs.readFileSync(file, 'utf8').split('__ORIGIN__').join(safe), 'utf8');
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'content-length': html.length });
    return req.method === 'HEAD' ? res.end() : res.end(html);
  }
  const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': /\.(html|js|css)$/.test(ext) ? 'no-cache' : 'public, max-age=3600', 'last-modified': st.mtime.toUTCString() };
  let start = 0, end = st.size - 1, status = 200;
  const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (rg && (rg[1] || rg[2])) {
    if (rg[1]) { start = +rg[1]; if (rg[2]) end = Math.min(+rg[2], end); } else { start = Math.max(0, st.size - +rg[2]); }
    if (start > end || start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    status = 206; headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['content-length'] = end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

/* ------------------------------------------------------------------ serveur */
const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  try {
    const u = new URL(req.url, 'http://local');
    if (u.pathname.startsWith('/api/')) await api(req, res, u);
    else if (u.pathname === '/site-data.js') siteDataJs(res);
    else serveStatic(req, res, u);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (res.headersSent) return res.end();
    if (req.url.startsWith('/api/')) json(res, status, { error: status === 500 ? 'Erreur du serveur.' : e.message });
    else { res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }); res.end(status === 404 ? 'Page introuvable' : e.message); }
  }
});
server.requestTimeout = 0;           // les envois de vidéos peuvent être longs
server.listen(PORT, HOST, () => {
  console.log(`\n  El Camino — site en ligne : http://localhost:${PORT}`);
  console.log(`  Espace admin              : http://localhost:${PORT}/admin/`);
  console.log(`  Données (comptes, médias) : ${DATA_DIR}`);
  if (db.meta.adminClaim) console.log(`\n  Aucun administrateur pour l'instant. Code à saisir sur /admin/ après connexion Steam :\n  >>> ${db.meta.adminClaim}  (copié aussi dans data/CODE-ADMIN.txt)`);
  if (DEV) console.log('\n  MODE TEST activé (ELCAMINO_DEV=1) : connexion de test en local. Ne pas utiliser en production.');
  console.log(webhookUrl() ? '  Alertes Discord           : activées' : '  Alertes Discord           : non configurées (espace admin > Réglages)');
  console.log('');
  const first = backupNow('demarrage');
  if (first) console.log(`  Sauvegarde automatique    : ${path.join(BACKUP_DIR, first)}\n`);
});
setInterval(() => backupNow(), 3 * 3600e3).unref();              // une copie toutes les 3 h si la base a changé
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { backupNow('arret'); process.exit(0); });

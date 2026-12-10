'use strict';

// Visitor statistics, counted on the server. No cookies, no third-party
// script, and no IP address is ever stored: a visitor is recognised for one
// day only, by a keyed hash of (day + IP + browser), and those hashes are
// thrown away after two days. What is kept per day is plain counts.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'stats.json');
const KEEP_DAYS = 400;
const MAX_VISITORS_PER_DAY = 50000;
const MAX_KEYS = 400; // distinct pages / vehicles tracked per day

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|curl|wget|python|node-fetch|axios|go-http|java\/|headless|lighthouse|pingdom|uptime|monitor|render/i;
const MOBILE_RE = /mobi|android|iphone|ipod|ipad|tablet|silk|kindle/i;

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });
const today = (d = new Date()) => dayFmt.format(d);

let data = load();
let dirty = false;
const visitorSets = new Map(); // day -> Set of hashes (rebuilt from file)

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (d && typeof d === 'object' && d.days) return d;
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('[stats] could not read stats.json', err.message);
  }
  return { secret: crypto.randomBytes(32).toString('hex'), days: {} };
}

function flush() {
  if (!dirty) return;
  dirty = false;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, FILE);
  } catch (err) {
    dirty = true;
    console.error('[stats] save failed', err.message);
  }
}

const timer = setInterval(flush, 60 * 1000);
timer.unref();
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    flush();
    process.exit(0);
  });
}
process.once('beforeExit', flush);

function prune() {
  const keys = Object.keys(data.days).sort();
  const cutoff = today(new Date(Date.now() - KEEP_DAYS * 864e5));
  const recent = today(new Date(Date.now() - 2 * 864e5));
  for (const k of keys) {
    if (k < cutoff) delete data.days[k];
    else if (k < recent && data.days[k]._v) delete data.days[k]._v; // forget visitor hashes
  }
  for (const k of visitorSets.keys()) if (!data.days[k] || !data.days[k]._v) visitorSets.delete(k);
}

function day(key = today()) {
  let d = data.days[key];
  if (!d) {
    d = data.days[key] = { views: 0, visitors: 0, pages: {}, vehicles: {}, refs: {}, devices: {}, clicks: {}, leads: 0, _v: [] };
    prune();
  }
  return d;
}

function bump(obj, key, n = 1) {
  if (!(key in obj) && Object.keys(obj).length >= MAX_KEYS) key = 'other';
  obj[key] = (obj[key] || 0) + n;
}

const isBot = (ua) => !ua || BOT_RE.test(ua);

function source(referer, ownHost) {
  if (!referer) return 'direct';
  let host;
  try {
    host = new URL(referer).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 'other';
  }
  if (!host || host === ownHost || host.endsWith('.onrender.com') || host === 'localhost') return null; // internal
  if (/(^|\.)google\./.test(host)) return 'google';
  if (/(^|\.)(facebook|fb)\.com$|^l\.facebook|^lm\.facebook/.test(host)) return 'facebook';
  if (/instagram\.com$/.test(host)) return 'instagram';
  if (/machine\.co\.il$/.test(host)) return 'machine';
  if (/yad2\.co\.il$/.test(host)) return 'yad2';
  if (/bing\.com$|duckduckgo\.com$|yahoo\./.test(host)) return 'search';
  if (/whatsapp|wa\.me$/.test(host)) return 'whatsapp';
  return 'other';
}

function visitorHash(key, ip, ua) {
  return crypto.createHmac('sha256', data.secret).update(`${key}|${ip}|${ua}`).digest('base64url').slice(0, 16);
}

function pageView({ path: p, ip, ua, referer, ownHost, vehicleId }) {
  if (isBot(ua)) return;
  const key = today();
  const d = day(key);
  d.views += 1;
  bump(d.pages, p);
  if (vehicleId) bump(d.vehicles, vehicleId);

  let set = visitorSets.get(key);
  if (!set) visitorSets.set(key, (set = new Set(d._v || [])));
  const h = visitorHash(key, ip, ua);
  if (!set.has(h) && set.size < MAX_VISITORS_PER_DAY) {
    set.add(h);
    d._v = d._v || [];
    d._v.push(h);
    d.visitors += 1;
    bump(d.devices, MOBILE_RE.test(ua) ? 'mobile' : 'desktop');
  }
  const src = source(referer, ownHost);
  if (src) bump(d.refs, src);
  dirty = true;
}

const CLICKS = ['call', 'whatsapp', 'waze'];
function click(kind, ua) {
  if (!CLICKS.includes(kind) || isBot(ua)) return false;
  bump(day().clicks, kind);
  dirty = true;
  return true;
}

function lead() {
  day().leads += 1;
  dirty = true;
}

// Totals and per-day series for the last `n` days (today included).
function summary(n = 30) {
  const keys = [];
  for (let i = n - 1; i >= 0; i--) keys.push(today(new Date(Date.now() - i * 864e5)));
  const total = { views: 0, visitors: 0, leads: 0, pages: {}, vehicles: {}, refs: {}, devices: {}, clicks: {} };
  const series = keys.map((k) => {
    const d = data.days[k] || {};
    total.views += d.views || 0;
    total.visitors += d.visitors || 0;
    total.leads += d.leads || 0;
    for (const f of ['pages', 'vehicles', 'refs', 'devices', 'clicks']) {
      for (const [key, v] of Object.entries(d[f] || {})) total[f][key] = (total[f][key] || 0) + v;
    }
    return { day: k, views: d.views || 0, visitors: d.visitors || 0 };
  });
  const firstDay = Object.keys(data.days).sort()[0] || null;
  return { days: n, total, series, firstDay };
}

module.exports = { pageView, click, lead, summary, isBot, flush, CLICKS };

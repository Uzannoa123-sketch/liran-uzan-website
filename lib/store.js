'use strict';
// Small JSON-file store. Each collection lives in data/<name>.json and is
// written atomically (write to temp file, then rename) so a crash mid-write
// never leaves a half-written file behind.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
const SEED_DIR = path.join(__dirname, '..', 'seed');
fs.mkdirSync(DATA_DIR, { recursive: true });

// First start: copy the imported inventory (seed/) into live storage.
// After that the admin owns the data and the seed is never read again.
function seedIfEmpty() {
  const target = path.join(DATA_DIR, 'vehicles.json');
  const seedFile = path.join(SEED_DIR, 'vehicles.json');
  if (fs.existsSync(target) || !fs.existsSync(seedFile)) return;
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const imgDir = path.join(SEED_DIR, 'images');
  if (fs.existsSync(imgDir)) {
    for (const f of fs.readdirSync(imgDir)) fs.copyFileSync(path.join(imgDir, f), path.join(UPLOAD_DIR, f));
  }
  fs.copyFileSync(seedFile, target);
  console.log('[store] loaded initial inventory from seed/');
}
seedIfEmpty();

const cache = new Map();

function file(name) {
  return path.join(DATA_DIR, `${name}.json`);
}

function read(name, fallback) {
  if (cache.has(name)) return cache.get(name);
  let value = fallback;
  try {
    value = JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  cache.set(name, value);
  return value;
}

function write(name, value) {
  const target = file(name);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, target);
  cache.set(name, value);
}

function id() {
  return crypto.randomBytes(6).toString('hex');
}

// ---------- vehicles ----------

// Moves vehicles out of categories that were merged into another one
// (see categoryAliases in lib/site.js). Runs once, the first time the
// vehicle list is read after such a change.
let migrated = false;
function migrateCategories(list) {
  const { categoryAliases } = require('./site');
  let changed = false;
  const out = list.map((v) => {
    const to = categoryAliases[v.category];
    const base = v.source && v.source.fields;
    const baseTo = base && categoryAliases[base.category];
    if (!to && !baseTo) return v;
    changed = true;
    return {
      ...v,
      ...(to ? { category: to } : {}),
      ...(baseTo ? { source: { ...v.source, fields: { ...base, category: baseTo } } } : {}),
    };
  });
  return changed ? out : null;
}

function vehicles() {
  const list = read('vehicles', []);
  if (!migrated) {
    migrated = true;
    const out = migrateCategories(list);
    if (out) {
      write('vehicles', out);
      console.log('[store] moved vehicles from merged categories');
      return out;
    }
  }
  return list;
}

function saveVehicles(list) {
  write('vehicles', list);
}

function getVehicle(vid) {
  return vehicles().find((v) => v.id === vid);
}

function getVehicleBySlug(slug) {
  return vehicles().find((v) => v.slug === slug);
}

function slugify(text, taken) {
  const base =
    String(text)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'item';
  let slug = base;
  let n = 2;
  while (taken.has(slug)) slug = `${base}-${n++}`;
  return slug;
}

function upsertVehicle(data) {
  const list = vehicles().slice();
  const now = new Date().toISOString();
  if (data.id) {
    const i = list.findIndex((v) => v.id === data.id);
    if (i === -1) return null;
    list[i] = { ...list[i], ...data, updatedAt: now };
    saveVehicles(list);
    return list[i];
  }
  const taken = new Set(list.map((v) => v.slug));
  const vehicle = {
    id: id(),
    slug: slugify(`${data.make || ''} ${data.model || ''} ${data.year || ''}`, taken),
    images: [],
    status: 'available',
    createdAt: now,
    updatedAt: now,
    ...data,
  };
  list.unshift(vehicle);
  saveVehicles(list);
  return vehicle;
}

// Insert a complete record (used by the machine.co.il sync).
function addVehicle(vehicle) {
  const list = vehicles().slice();
  if (list.some((v) => v.id === vehicle.id)) return null;
  const taken = new Set(list.map((v) => v.slug));
  let slug = vehicle.slug;
  for (let n = 2; taken.has(slug); n++) slug = `${vehicle.slug}-${n}`;
  const record = { ...vehicle, slug };
  list.unshift(record);
  saveVehicles(list);
  return record;
}

function deleteVehicle(vid) {
  const list = vehicles();
  const vehicle = list.find((v) => v.id === vid);
  saveVehicles(list.filter((v) => v.id !== vid));
  return vehicle;
}

// ---------- leads ----------

function leads() {
  return read('leads', []);
}

function addLead(lead) {
  const list = leads().slice();
  const entry = { id: id(), createdAt: new Date().toISOString(), handled: false, ...lead };
  list.unshift(entry);
  write('leads', list.slice(0, 2000));
  return entry;
}

function updateLead(lid, patch) {
  const list = leads().map((l) => (l.id === lid ? { ...l, ...patch } : l));
  write('leads', list);
}

function deleteLead(lid) {
  write('leads', leads().filter((l) => l.id !== lid));
}

// ---------- testimonials ----------

function testimonials() {
  return read('testimonials', []);
}

function saveTestimonial(t) {
  const list = testimonials().slice();
  if (t.id) {
    const i = list.findIndex((x) => x.id === t.id);
    if (i !== -1) list[i] = { ...list[i], ...t };
  } else {
    list.push({ id: id(), createdAt: new Date().toISOString(), ...t });
  }
  write('testimonials', list);
}

function deleteTestimonial(tid) {
  write('testimonials', testimonials().filter((t) => t.id !== tid));
}

// ---------- appointments ----------

function appointments() {
  return read('appointments', []);
}

function getAppointment(aid) {
  return appointments().find((a) => a.id === aid);
}

// Create (no id) or merge into an existing appointment. Returns the saved record.
function saveAppointment(a) {
  const list = appointments().slice();
  const now = new Date().toISOString();
  if (a.id) {
    const i = list.findIndex((x) => x.id === a.id);
    if (i === -1) return null;
    list[i] = { ...list[i], ...a, updatedAt: now };
    write('appointments', list);
    return list[i];
  }
  const entry = { status: 'pending', confirmSentAt: null, reminderSentAt: null, ...a, id: id(), createdAt: now, updatedAt: now };
  list.push(entry);
  write('appointments', list);
  return entry;
}

function deleteAppointment(aid) {
  write('appointments', appointments().filter((a) => a.id !== aid));
}

// ---------- settings ----------

const DEFAULT_SETTINGS = {
  heroImage: '',
  aboutImage: '',
};

function settings() {
  return { ...DEFAULT_SETTINGS, ...read('settings', {}) };
}

function saveSettings(patch) {
  write('settings', { ...settings(), ...patch });
}

module.exports = {
  vehicles,
  getVehicle,
  getVehicleBySlug,
  upsertVehicle,
  addVehicle,
  deleteVehicle,
  leads,
  addLead,
  updateLead,
  deleteLead,
  appointments,
  getAppointment,
  saveAppointment,
  deleteAppointment,
  testimonials,
  saveTestimonial,
  deleteTestimonial,
  settings,
  saveSettings,
};

'use strict';

const path = require('path');
const express = require('express');
const multer = require('multer');

const store = require('./lib/store');
const auth = require('./lib/auth');
const { processImage, removeImage, UPLOAD_DIR } = require('./lib/images');
const { business, categories, categoryBySlug, categoryAliases, subtypeName, statuses, specFields } = require('./lib/site');
const pages = require('./views/pages');
const sync = require('./lib/sync');
const mailer = require('./lib/mailer');
const admin = require('./views/admin');
const adminAppts = require('./views/admin-appointments');
const appts = require('./lib/appointments');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// Once the site has its own domain (SITE_URL), permanently redirect the old
// Render address there, so visitors and Google end up on one address.
const canonicalOrigin = (() => {
  try {
    return business.siteUrl ? new URL(business.siteUrl).origin : '';
  } catch {
    return '';
  }
})();
app.use((req, res, next) => {
  if (!canonicalOrigin || req.path === '/healthz') return next();
  const host = (req.hostname || '').toLowerCase();
  const canonicalHost = new URL(canonicalOrigin).hostname;
  const isAlias = host.endsWith('.onrender.com') || host === `www.${canonicalHost}` || `www.${host}` === canonicalHost;
  if (isAlias && host !== canonicalHost) return res.redirect(301, canonicalOrigin + req.originalUrl);
  next();
});

app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(express.json({ limit: '50kb' }));

const staticOpts = { maxAge: '7d' };
app.use(express.static(path.join(__dirname, 'public'), staticOpts));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', immutable: true }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 30 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});

const send = (res, markup, status = 200) => res.status(status).type('html').send(String(markup));

// ------------------------------------------------------------------ helpers

function publicVehicles() {
  return store.vehicles().filter((v) => !v.hidden && v.status !== 'hidden');
}

function categoryCounts(list) {
  const counts = {};
  for (const v of list) if (v.status !== 'sold') counts[v.category] = (counts[v.category] || 0) + 1;
  return counts;
}

const uniqSorted = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'he'));

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[׳'"`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickFilters(q) {
  const f = {};
  for (const k of ['category', 'make', 'model', 'yearFrom', 'yearTo', 'q', 'sort']) {
    if (typeof q[k] === 'string' && q[k].trim()) f[k] = q[k].trim().slice(0, 80);
  }
  if (q.sold === '1') f.sold = '1';
  if (f.category && !categoryBySlug[f.category]) delete f.category;
  if (typeof q.subtype === 'string' && f.category && subtypeName(f.category, q.subtype)) f.subtype = q.subtype;
  return f;
}

function applyFilters(list, f) {
  let out = list.filter((v) => (f.sold ? true : v.status !== 'sold'));
  if (f.category) out = out.filter((v) => v.category === f.category);
  if (f.subtype) out = out.filter((v) => v.subtype === f.subtype);
  if (f.make) out = out.filter((v) => norm(v.make) === norm(f.make));
  if (f.model) out = out.filter((v) => norm(v.model) === norm(f.model));
  if (f.yearFrom) out = out.filter((v) => Number(v.year) >= Number(f.yearFrom));
  if (f.yearTo) out = out.filter((v) => Number(v.year) <= Number(f.yearTo));
  if (f.q) {
    const terms = norm(f.q).split(' ');
    out = out.filter((v) => {
      const hay = norm(
        [v.title, v.make, v.makeHe, v.model, v.year, v.description, categoryBySlug[v.category] && categoryBySlug[v.category].name, subtypeName(v.category, v.subtype), ...Object.values(v.specs || {})].join(' ')
      );
      return terms.every((t) => hay.includes(t));
    });
  }
  const num = (x, dflt) => (x === '' || x === undefined || x === null || isNaN(Number(x)) ? dflt : Number(x));
  const sorters = {
    'year-desc': (a, b) => num(b.year, 0) - num(a.year, 0),
    'year-asc': (a, b) => num(a.year, 9999) - num(b.year, 9999),
    'price-asc': (a, b) => num(a.price, Infinity) - num(b.price, Infinity),
    'price-desc': (a, b) => num(b.price, -1) - num(a.price, -1),
    'hours-asc': (a, b) => num(a.hours, Infinity) - num(b.hours, Infinity),
  };
  if (sorters[f.sort]) out = out.slice().sort(sorters[f.sort]);
  // Sold vehicles always go last.
  return out.slice().sort((a, b) => (a.status === 'sold') - (b.status === 'sold'));
}

// ------------------------------------------------------------------ public routes

app.get('/', (req, res) => {
  const vehicles = publicVehicles();
  send(res, pages.home({ vehicles, testimonials: store.testimonials(), settings: store.settings(), counts: categoryCounts(vehicles) }));
});

app.get('/about', (req, res) => send(res, pages.about({ settings: store.settings() })));

app.get('/categories', (req, res) => {
  const vehicles = publicVehicles();
  const covers = {};
  // A cover picked in the admin wins; otherwise the newest vehicle in stock with a photo.
  const picked = store.settings().categoryCovers || {};
  for (const [slug, vid] of Object.entries(picked)) {
    const v = vehicles.find((x) => x.id === vid);
    if (v && v.images && v.images[0]) covers[slug] = v.images[0];
  }
  for (const v of vehicles) if (!covers[v.category] && v.status !== 'sold' && v.images && v.images[0]) covers[v.category] = v.images[0];
  send(res, pages.categoriesPage({ counts: categoryCounts(vehicles), covers }));
});

app.get('/catalog', (req, res, next) => {
  // Links to a merged category move permanently to its new home.
  if (typeof req.query.category === 'string' && categoryAliases[req.query.category]) {
    const q = new URLSearchParams(req.query);
    q.set('category', categoryAliases[req.query.category]);
    return res.redirect(301, `/catalog?${q}`);
  }
  const all = publicVehicles();
  const filters = pickFilters(req.query);
  const scope = all.filter((v) => (filters.sold ? true : v.status !== 'sold'));
  const inCat = filters.category ? scope.filter((v) => v.category === filters.category) : scope;
  const options = {
    makes: uniqSorted(inCat.map((v) => v.make)),
    models: filters.make ? uniqSorted(inCat.filter((v) => norm(v.make) === norm(filters.make)).map((v) => v.model)) : [],
    years: uniqSorted(scope.map((v) => v.year)).sort((a, b) => b - a),
  };
  const results = applyFilters(all, filters);
  send(res, pages.catalog({ results, filters, options, total: scope.length }));
});

app.get('/catalog/:slug', (req, res, next) => {
  const v = store.getVehicleBySlug(req.params.slug);
  if (!v || v.hidden || v.status === 'hidden') return next();
  const related = publicVehicles()
    .filter((r) => r.id !== v.id && r.category === v.category && r.status !== 'sold')
    .slice(0, 3);
  send(res, pages.vehicle({ v, related }));
});

app.get('/trade', (req, res) => send(res, pages.trade()));
app.get('/testimonials', (req, res) => send(res, pages.testimonialsPage({ testimonials: store.testimonials() })));
app.get('/contact', (req, res) => send(res, pages.contact()));
app.get('/thanks', (req, res) => send(res, pages.thanks()));

// Lead submissions: JSON (from site.js) or a regular form post.
const leadHits = new Map();
app.post('/api/leads', (req, res) => {
  const wantsJson = (req.headers.accept || '').includes('application/json');
  const b = req.body || {};
  const fail = (status, error, fields) =>
    wantsJson ? res.status(status).json({ ok: false, error, fields }) : res.status(status).type('text').send(error);

  if (b.website) return wantsJson ? res.json({ ok: true }) : res.redirect(303, '/thanks'); // honeypot

  const ip = req.ip;
  const now = Date.now();
  const hits = (leadHits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (hits.length >= 8) return fail(429, 'נשלחו יותר מדי פניות. נסו שוב בעוד כמה דקות, או התקשרו.');
  leadHits.set(ip, [...hits, now]);

  const clean = (s, n = 300) => String(s || '').trim().slice(0, n);
  const lead = {
    type: ['contact', 'quote', 'buy', 'sell', 'trade'].includes(b.type) ? b.type : 'contact',
    name: clean(b.name, 80),
    phone: clean(b.phone, 30),
    message: clean(b.message, 2000),
    machine: clean(b.machine, 120),
    machineYear: clean(b.machineYear, 10),
    machineHours: clean(b.machineHours, 12),
    vehicleId: clean(b.vehicleId, 20),
  };
  const fields = {};
  if (lead.name.length < 2) fields.name = 'כתבו את השם שלכם.';
  const digits = lead.phone.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 13) fields.phone = 'מספר הטלפון צריך לכלול 9–10 ספרות, למשל 050-1234567.';
  if (Object.keys(fields).length) return fail(400, 'יש לתקן את השדות המסומנים.', fields);

  const vehicle = lead.vehicleId ? store.getVehicle(lead.vehicleId) : null;
  if (!vehicle) lead.vehicleId = '';
  const saved = store.addLead(lead);
  mailer.notifyLead(saved, vehicle);
  console.log(`[lead] ${lead.type} from ${lead.name}`);
  return wantsJson ? res.json({ ok: true }) : res.redirect(303, '/thanks');
});

app.get('/healthz', (req, res) => res.type('text').send('ok'));

app.get('/robots.txt', (req, res) => {
  res.type('text').send(`User-agent: *\nDisallow: /admin\n${business.siteUrl ? `Sitemap: ${business.siteUrl}/sitemap.xml\n` : ''}`);
});

app.get('/sitemap.xml', (req, res) => {
  const base = business.siteUrl || `${req.protocol}://${req.get('host')}`;
  const urls = ['/', '/catalog', '/categories', '/trade', '/about', '/testimonials', '/contact']
    .concat(categories.map((c) => `/catalog?category=${c.slug}`))
    .concat(publicVehicles().map((v) => `/catalog/${encodeURIComponent(v.slug)}`));
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls
      .map((u) => `<url><loc>${base}${u.replace(/&/g, '&amp;')}</loc></url>`)
      .join('')}</urlset>`
  );
});

// ------------------------------------------------------------------ admin

const adminRouter = express.Router();
const openLeads = () => store.leads().filter((l) => !l.handled).length;
const flashFrom = (req) =>
  ({ saved: 'השינויים נשמרו', created: 'הכלי נוסף', deleted: 'נמחק', status: 'המצב עודכן', uploaded: 'התמונה הועלתה', mail: 'מייל הבדיקה נשלח. בדקו את תיבת הדואר (וגם את תיקיית הספאם).', sync: 'הסנכרון עם משין התחיל. רעננו את העמוד בעוד דקה כדי לראות את התוצאה.', apptSaved: 'הפגישה נשמרה', apptCreated: 'הפגישה נוספה', apptDeleted: 'הפגישה נמחקה', apptStatus: 'מצב הפגישה עודכן', apptSent: 'סומן כנשלח', tplSaved: 'נוסחי ההודעות נשמרו' })[req.query.ok];

adminRouter.get('/login', (req, res) => {
  if (auth.isAuthed(req)) return res.redirect('/admin');
  send(res, admin.login({ next: req.query.next, configured: Boolean(process.env.ADMIN_PASSWORD) }));
});

adminRouter.post('/login', (req, res) => {
  const next = typeof req.body.next === 'string' && req.body.next.startsWith('/admin') ? req.body.next : '/admin';
  if (auth.tooManyAttempts(req.ip)) {
    return send(res, admin.login({ error: 'יותר מדי ניסיונות. נסו שוב בעוד רבע שעה.', next, configured: true }), 429);
  }
  if (auth.login(req, res, req.body.password)) return res.redirect(303, next);
  auth.recordFailure(req.ip);
  send(res, admin.login({ error: 'הסיסמה שגויה. נסו שוב.', next, configured: Boolean(process.env.ADMIN_PASSWORD) }), 401);
});

adminRouter.use(auth.requireAdmin);
adminRouter.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.locals.csrf = auth.csrfToken(req);
  next();
});

// multipart bodies are parsed by multer before the CSRF check runs
const withUpload = (field) => (req, res, next) =>
  upload.array(field, 30)(req, res, (err) => {
    if (err) return res.status(400).send(err.code === 'LIMIT_FILE_SIZE' ? 'אחת התמונות גדולה מ-15MB.' : 'העלאת הקבצים נכשלה.');
    next();
  });

adminRouter.post('/logout', auth.checkCsrf, (req, res) => {
  auth.logout(req, res);
  res.redirect(303, '/admin/login');
});

adminRouter.get('/', (req, res) =>
  send(res, admin.dashboard({ vehicles: store.vehicles(), leads: store.leads(), csrf: res.locals.csrf, flash: flashFrom(req) }))
);

adminRouter.get('/vehicles', (req, res) =>
  send(
    res,
    admin.vehiclesList({
      vehicles: store.vehicles(),
      filter: statuses[req.query.status] ? req.query.status : '',
      sync: { last: store.settings().lastSync, running: sync.isRunning(), enabled: Number(process.env.MACHINE_SYNC_HOURS ?? 1) > 0, hours: Number(process.env.MACHINE_SYNC_HOURS ?? 1) },
      csrf: res.locals.csrf,
      flash: flashFrom(req),
      newLeads: openLeads(),
    })
  )
);

adminRouter.get('/vehicles/new', (req, res) =>
  send(res, admin.vehicleForm({ v: {}, csrf: res.locals.csrf, newLeads: openLeads() }))
);

function vehicleFromBody(b) {
  const digits = (s, max) => String(s || '').replace(/[^\d]/g, '').slice(0, max);
  const specs = {};
  for (const f of specFields) {
    const val = String(b[`spec_${f.key}`] || '').trim().slice(0, 200);
    if (val) specs[f.key] = val;
  }
  const extraSpecs = String(b.extraSpecs || '')
    .split('\n')
    .map((line) => {
      const i = line.indexOf(':');
      return i > 0 ? { label: line.slice(0, i).trim().slice(0, 60), value: line.slice(i + 1).trim().slice(0, 200) } : null;
    })
    .filter((s) => s && s.label && s.value)
    .slice(0, 30);
  return {
    category: categoryBySlug[b.category] ? b.category : '',
    subtype: subtypeName(b.category, b.subtype) ? b.subtype : '',
    status: statuses[b.status] ? b.status : 'available',
    make: String(b.make || '').trim().slice(0, 60),
    model: String(b.model || '').trim().slice(0, 80),
    year: digits(b.year, 4),
    hours: digits(b.hours, 7),
    price: digits(b.price, 9),
    priceNote: String(b.priceNote || '').trim().slice(0, 80),
    title: String(b.title || '').trim().slice(0, 120),
    description: String(b.description || '').trim().slice(0, 6000),
    specs,
    extraSpecs,
  };
}

function validateVehicle(v) {
  const errors = {};
  if (!v.category) errors.category = 'בחרו קטגוריה.';
  if (!v.make) errors.make = 'כתבו את שם היצרן.';
  const y = Number(v.year);
  if (v.year && (y < 1950 || y > new Date().getFullYear() + 1)) errors.year = 'שנת הייצור לא תקינה.';
  return errors;
}

async function addPhotos(files) {
  const added = [];
  for (const f of files || []) {
    try {
      added.push(await processImage(f.buffer));
    } catch (err) {
      console.error('[image] failed to process', f.originalname, err.message);
    }
  }
  return added;
}

adminRouter.post('/vehicles/new', withUpload('photos'), auth.checkCsrf, async (req, res) => {
  const data = vehicleFromBody(req.body);
  const errors = validateVehicle(data);
  if (Object.keys(errors).length) {
    return send(res, admin.vehicleForm({ v: data, errors, csrf: res.locals.csrf, newLeads: openLeads() }), 400);
  }
  data.images = await addPhotos(req.files);
  const v = store.upsertVehicle(data);
  res.redirect(303, `/admin/vehicles/${v.id}?ok=created`);
});

adminRouter.get('/vehicles/:id', (req, res, next) => {
  const v = store.getVehicle(req.params.id);
  if (!v) return next();
  send(res, admin.vehicleForm({ v, csrf: res.locals.csrf, flash: flashFrom(req), newLeads: openLeads() }));
});

adminRouter.post('/vehicles/:id', withUpload('photos'), auth.checkCsrf, async (req, res, next) => {
  const existing = store.getVehicle(req.params.id);
  if (!existing) return next();
  const data = vehicleFromBody(req.body);
  const errors = validateVehicle(data);
  if (Object.keys(errors).length) {
    return send(res, admin.vehicleForm({ v: { ...existing, ...data }, errors, csrf: res.locals.csrf, newLeads: openLeads() }), 400);
  }
  let images = (existing.images || []).slice();
  const action = String(req.body.imageAction || '');
  if (action) {
    const [op, key] = action.split(':');
    const i = images.findIndex((img) => img.key === key);
    if (i > -1) {
      if (op === 'delete') {
        removeImage(images[i]);
        images.splice(i, 1);
      } else if (op === 'up' && i > 0) {
        [images[i - 1], images[i]] = [images[i], images[i - 1]];
      } else if (op === 'down' && i < images.length - 1) {
        [images[i + 1], images[i]] = [images[i], images[i + 1]];
      }
    }
  }
  const newPhotos = await addPhotos(req.files);
  images = images.concat(newPhotos);
  // Photos managed by hand from now on: the machine.co.il sync leaves them alone.
  const imagesEditedInAdmin = Boolean(existing.imagesEditedInAdmin || action || newPhotos.length);
  const syncHidden = data.status === existing.status ? Boolean(existing.syncHidden) : false;
  store.upsertVehicle({ ...data, id: existing.id, images, syncHidden, imagesEditedInAdmin });
  res.redirect(303, `/admin/vehicles/${existing.id}?ok=saved${action ? '#photos' : ''}`);
});

adminRouter.post('/vehicles/:id/status', auth.checkCsrf, (req, res, next) => {
  const v = store.getVehicle(req.params.id);
  if (!v) return next();
  if (statuses[req.body.status]) store.upsertVehicle({ id: v.id, status: req.body.status, syncHidden: false });
  res.redirect(303, '/admin/vehicles?ok=status');
});

adminRouter.post('/vehicles/:id/delete', auth.checkCsrf, (req, res) => {
  const v = store.deleteVehicle(req.params.id);
  if (v) {
    (v.images || []).forEach(removeImage);
    sync.forget(v);
  }
  res.redirect(303, '/admin/vehicles?ok=deleted');
});

adminRouter.post('/sync', auth.checkCsrf, (req, res) => {
  sync.runSync('manual');
  res.redirect(303, '/admin/vehicles?ok=sync');
});

adminRouter.get('/leads', (req, res) =>
  send(res, admin.leadsPage({ leads: store.leads(), vehicles: store.vehicles(), csrf: res.locals.csrf, flash: flashFrom(req), show: req.query.show }))
);

adminRouter.post('/leads/:id/handled', auth.checkCsrf, (req, res) => {
  store.updateLead(req.params.id, { handled: req.body.handled === '1' });
  res.redirect(303, req.get('referer') && req.get('referer').includes('/admin') ? req.get('referer') : '/admin/leads');
});

adminRouter.post('/leads/:id/delete', auth.checkCsrf, (req, res) => {
  store.deleteLead(req.params.id);
  res.redirect(303, '/admin/leads?ok=deleted');
});


// ---- appointments

const backTo = (req, fallback) => {
  const b = req.body && req.body.back;
  return typeof b === 'string' && b.startsWith('/admin/appointments') ? b : fallback;
};
const weekUrl = (date) => `/admin/appointments?week=${appts.startOfWeek(date)}`;

adminRouter.get('/appointments', (req, res) => {
  const week = appts.isYmd(req.query.week) ? appts.startOfWeek(req.query.week) : appts.startOfWeek(appts.todayYmd());
  send(
    res,
    adminAppts.appointmentsPage({ week, appts: store.appointments(), settings: store.settings(), csrf: res.locals.csrf, flash: flashFrom(req), newLeads: openLeads() })
  );
});

// Rejects a second live meeting at the same date and time.
function clashes(data, exceptId) {
  return store.appointments().some((x) => x.id !== exceptId && appts.isLive(x) && x.date === data.date && x.time === data.time);
}

adminRouter.get('/appointments/new', (req, res) => {
  const q = req.query;
  const a = {
    name: String(q.name || '').slice(0, 80),
    phone: String(q.phone || '').slice(0, 30),
    tractor: String(q.tractor || '').slice(0, 120),
    date: appts.isYmd(q.date) ? q.date : appts.todayYmd(),
    time: /^\d\d:\d\d$/.test(q.time || '') ? q.time : '',
  };
  send(res, adminAppts.appointmentForm({ a, csrf: res.locals.csrf, newLeads: openLeads(), settings: store.settings() }));
});

adminRouter.post('/appointments/new', auth.checkCsrf, (req, res) => {
  const { data, errors } = appts.fromBody(req.body);
  if (!Object.keys(errors).length && clashes(data)) errors.time = 'כבר יש פגישה בשעה הזו. בחרו שעה אחרת.';
  if (Object.keys(errors).length) {
    return send(res, adminAppts.appointmentForm({ a: data, errors, csrf: res.locals.csrf, newLeads: openLeads(), settings: store.settings() }), 400);
  }
  const a = store.saveAppointment({ ...data, status: 'pending' });
  res.redirect(303, `/admin/appointments/${a.id}?ok=apptCreated&msg=confirm#message`);
});

adminRouter.get('/appointments/:id', (req, res, next) => {
  const a = store.getAppointment(req.params.id);
  if (!a) return next();
  send(res, adminAppts.appointmentForm({ a, msgKind: req.query.msg, csrf: res.locals.csrf, flash: flashFrom(req), newLeads: openLeads(), settings: store.settings() }));
});

adminRouter.post('/appointments/templates', auth.checkCsrf, (req, res) => {
  if (req.body.reset) {
    store.saveSettings({ apptTemplates: {} });
  } else {
    const t = {};
    for (const k of Object.keys(appts.KINDS)) {
      const text = String(req.body[k] || '').replace(/\r\n/g, '\n').trim().slice(0, 2000);
      if (text && text !== appts.DEFAULT_TEMPLATES[k]) t[k] = text;
    }
    store.saveSettings({ apptTemplates: t });
  }
  res.redirect(303, '/admin/appointments?ok=tplSaved#templates');
});

adminRouter.post('/appointments/:id', auth.checkCsrf, (req, res, next) => {
  const existing = store.getAppointment(req.params.id);
  if (!existing) return next();
  const { data, errors } = appts.fromBody(req.body, existing);
  const moved = data.date !== existing.date || data.time !== existing.time;
  if (!Object.keys(errors).length && moved && clashes(data, existing.id)) errors.time = 'כבר יש פגישה בשעה הזו. בחרו שעה אחרת.';
  if (Object.keys(errors).length) {
    return send(res, adminAppts.appointmentForm({ a: { ...existing, ...data }, errors, csrf: res.locals.csrf, newLeads: openLeads(), settings: store.settings() }), 400);
  }
  const patch = { ...data, id: existing.id };
  if (moved && appts.isLive(existing)) {
    // A moved meeting needs a new confirmation and a new reminder.
    Object.assign(patch, { confirmSentAt: null, reminderSentAt: null, moved: Boolean(existing.confirmSentAt) || Boolean(existing.moved), status: 'pending' });
  }
  store.saveAppointment(patch);
  res.redirect(303, `${weekUrl(data.date)}&ok=apptSaved`);
});

adminRouter.post('/appointments/:id/status', auth.checkCsrf, (req, res, next) => {
  const a = store.getAppointment(req.params.id);
  if (!a) return next();
  const status = req.body.status;
  if (!appts.STATUSES[status]) return res.redirect(303, `/admin/appointments/${a.id}`);
  store.saveAppointment({ id: a.id, status });
  res.redirect(303, `/admin/appointments/${a.id}?ok=apptStatus${status === 'cancelled' ? '&msg=cancel' : ''}#message`);
});

adminRouter.post('/appointments/:id/sent', auth.checkCsrf, (req, res, next) => {
  const a = store.getAppointment(req.params.id);
  if (!a) return next();
  const kind = req.body.kind;
  const now = new Date().toISOString();
  const patch = { id: a.id };
  if (kind === 'reset') Object.assign(patch, { confirmSentAt: null, reminderSentAt: null });
  else if (kind === 'confirm' || kind === 'change') Object.assign(patch, { confirmSentAt: now, moved: false });
  else if (kind === 'reminder') patch.reminderSentAt = now;
  else if (kind !== 'cancel') return res.redirect(303, backTo(req, `/admin/appointments/${a.id}`));
  store.saveAppointment({ ...patch, lastMessage: { kind, at: now } });
  const back = backTo(req, `/admin/appointments/${a.id}`);
  res.redirect(303, back.replace(/(#.*)?$/, (h) => `${back.includes('?') ? '&' : '?'}ok=apptSent${h || ''}`));
});

adminRouter.post('/appointments/:id/delete', auth.checkCsrf, (req, res) => {
  const a = store.getAppointment(req.params.id);
  store.deleteAppointment(req.params.id);
  res.redirect(303, `${a ? weekUrl(a.date) : '/admin/appointments'}${a ? '&' : '?'}ok=apptDeleted`);
});

adminRouter.get('/testimonials', (req, res) =>
  send(res, admin.testimonialsPage({ testimonials: store.testimonials(), csrf: res.locals.csrf, flash: flashFrom(req), newLeads: openLeads() }))
);

function testimonialFromBody(b) {
  return {
    name: String(b.name || '').trim().slice(0, 80),
    role: String(b.role || '').trim().slice(0, 120),
    text: String(b.text || '').trim().slice(0, 1500),
  };
}

adminRouter.post('/testimonials', auth.checkCsrf, (req, res) => {
  const t = testimonialFromBody(req.body);
  if (t.name && t.text) store.saveTestimonial(t);
  res.redirect(303, '/admin/testimonials?ok=saved');
});

adminRouter.post('/testimonials/:id', auth.checkCsrf, (req, res) => {
  const t = testimonialFromBody(req.body);
  if (t.name && t.text) store.saveTestimonial({ ...t, id: req.params.id });
  res.redirect(303, '/admin/testimonials?ok=saved');
});

adminRouter.post('/testimonials/:id/delete', auth.checkCsrf, (req, res) => {
  store.deleteTestimonial(req.params.id);
  res.redirect(303, '/admin/testimonials?ok=deleted');
});

adminRouter.get('/settings', (req, res) =>
  send(
    res,
    admin.settingsPage({
      settings: store.settings(),
      mail: { configured: mailer.isConfigured(), to: mailer.maskedRecipients(), error: req.query.mailerr },
      vehicles: store.vehicles(),
      csrf: res.locals.csrf,
      flash: flashFrom(req),
      newLeads: openLeads(),
    })
  )
);

adminRouter.post('/settings/category-covers', auth.checkCsrf, (req, res) => {
  const ids = new Set(store.vehicles().map((v) => v.id));
  const covers = {};
  for (const c of categories) {
    const vid = req.body[`cover_${c.slug}`];
    if (typeof vid === 'string' && ids.has(vid)) covers[c.slug] = vid;
  }
  store.saveSettings({ categoryCovers: covers });
  res.redirect(303, '/admin/settings?ok=saved#covers');
});

adminRouter.post('/settings/test-email', auth.checkCsrf, async (req, res) => {
  try {
    const r = await mailer.sendTest();
    if (!r.sent) return res.redirect(303, '/admin/settings?mailerr=' + encodeURIComponent('ההתראות במייל עוד לא הוגדרו.'));
    res.redirect(303, '/admin/settings?ok=mail#email');
  } catch (err) {
    res.redirect(303, '/admin/settings?mailerr=' + encodeURIComponent(err.message.slice(0, 200)) + '#email');
  }
});

const SETTING_IMAGES = ['heroImage', 'aboutImage'];

adminRouter.post('/settings/:key', withUpload('photo'), auth.checkCsrf, async (req, res, next) => {
  const key = req.params.key;
  if (!SETTING_IMAGES.includes(key)) return next();
  const [img] = await addPhotos(req.files);
  if (img) {
    removeImage(store.settings()[key]);
    store.saveSettings({ [key]: img });
  }
  res.redirect(303, `/admin/settings?ok=${img ? 'uploaded' : 'saved'}`);
});

adminRouter.post('/settings/:key/delete', auth.checkCsrf, (req, res, next) => {
  const key = req.params.key;
  if (!SETTING_IMAGES.includes(key)) return next();
  removeImage(store.settings()[key]);
  store.saveSettings({ [key]: '' });
  res.redirect(303, '/admin/settings?ok=deleted');
});

app.use('/admin', adminRouter);

// ------------------------------------------------------------------ errors

app.use((req, res) => send(res, pages.notFound(), 404));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).type('text').send('אירעה שגיאה בשרת. נסו שוב בעוד רגע.');
});

const PORT = Number(process.env.PORT) || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Site running on http://localhost:${PORT}`);
    sync.schedule();
    if (!process.env.ADMIN_PASSWORD) console.warn('ADMIN_PASSWORD is not set – the admin area is locked.');
  });
}

module.exports = app;

'use strict';
// Appointment logic: dates (Israel wall-clock time), validation, the WhatsApp
// messages sent to customers, and the "needs a message now" queue.

const { business } = require('./site');

const TZ = 'Asia/Jerusalem';
const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const MONTH_NAMES = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
// Sunday to Friday. Saturday is not shown in the calendar.
const WORK_DAYS = 6;
// The meeting slots used in the paper board (45 minutes each).
const SLOTS = ['10:15', '11:00', '11:45', '12:30', '13:15', '14:00', '14:45', '15:30', '16:15'];
const DEFAULT_DURATION = 45;
// A reminder shows up in the queue this many hours before the meeting.
const REMINDER_HOURS = 24;

const STATUSES = { pending: 'ממתין לאישור', confirmed: 'אושר', cancelled: 'בוטל', done: 'התקיימה' };
const KINDS = { confirm: 'אישור פגישה', reminder: 'תזכורת', change: 'שינוי מועד', cancel: 'ביטול' };

const DEFAULT_TEMPLATES = {
  confirm: `היי {שם}! 😊

נקבעה לך פגישה אצל *לירן אוזן – טרקטורים ומעמיסים חקלאיים* 🚜

📅 *יום {יום}, {תאריך}*
🕒 *בשעה {שעה}*
{שורת_טרקטור}

📍 *הכתובת:* {כתובת}

🧭 *ניווט ב-Waze:*
{וייז}

לכל שאלה או שינוי במועד הפגישה, אפשר לפנות ישירות:
📞 {איש_קשר}

נתראה! 🙌`,
  reminder: `היי {שם}! 😊

תזכורת קטנה לפגישה שלנו {מתי}:

📅 *יום {יום}, {תאריך}*
🕒 *בשעה {שעה}*
{שורת_טרקטור}

📍 *הכתובת:* {כתובת}

🧭 *ניווט ב-Waze:*
{וייז}

אם צריך לשנות את המועד, אפשר לפנות ישירות:
📞 {איש_קשר}

נתראה! 🙌`,
  change: `היי {שם}! 😊

המועד של הפגישה שלנו עודכן:

📅 *יום {יום}, {תאריך}*
🕒 *בשעה {שעה}*
{שורת_טרקטור}

📍 *הכתובת:* {כתובת}

🧭 *ניווט ב-Waze:*
{וייז}

אשמח לאישור בהודעה חוזרת.
לכל שאלה: 📞 {איש_קשר}

נתראה! 🙌`,
  cancel: `היי {שם},

הפגישה שלנו שנקבעה ליום {יום}, {תאריך}, בשעה {שעה}, בוטלה.

אשמח לתאם מועד חדש. אפשר לפנות ישירות:
📞 {איש_קשר}

תודה! 🙏`,
};

const PLACEHOLDERS = ['{שם}', '{יום}', '{תאריך}', '{שעה}', '{מתי}', '{שורת_טרקטור}', '{טרקטור}', '{נושא}', '{כתובת}', '{וייז}', '{איש_קשר}'];

// ---------- dates (all values are Israel wall-clock time) ----------

const nowFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function nowParts() {
  return Object.fromEntries(nowFmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
}

const pad = (n) => String(n).padStart(2, '0');

function todayYmd() {
  const p = nowParts();
  return `${p.year}-${p.month}-${p.day}`;
}

function isYmd(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

function dayOfWeek(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function startOfWeek(ymd) {
  return addDays(ymd, -dayOfWeek(ymd));
}

// Wall-clock milliseconds, comparable between meetings and "now".
function wallMs(date, time) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm);
}

function nowWallMs() {
  const p = nowParts();
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
}

const dayName = (ymd) => DAY_NAMES[dayOfWeek(ymd)];
const shortDate = (ymd) => {
  const [, m, d] = ymd.split('-').map(Number);
  return `${d}.${m}`;
};

function weekTitle(weekStart) {
  const end = addDays(weekStart, WORK_DAYS - 1);
  const [, m1, d1] = weekStart.split('-').map(Number);
  const [y2, m2, d2] = end.split('-').map(Number);
  return m1 === m2 ? `${d1}–${d2} ב${MONTH_NAMES[m2 - 1]} ${y2}` : `${d1} ב${MONTH_NAMES[m1 - 1]} – ${d2} ב${MONTH_NAMES[m2 - 1]} ${y2}`;
}

function whenWord(a) {
  const today = todayYmd();
  if (a.date === today) return 'היום';
  if (a.date === addDays(today, 1)) return 'מחר';
  return `ביום ${dayName(a.date)}`;
}

// ---------- phone numbers ----------

function waNumber(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('972')) return d;
  if (d.startsWith('0')) return `972${d.slice(1)}`;
  if (/^5\d{8}$/.test(d)) return `972${d}`;
  return d;
}

// ---------- messages ----------

function templates(settings) {
  return { ...DEFAULT_TEMPLATES, ...((settings && settings.apptTemplates) || {}) };
}

function fill(template, a) {
  const map = {
    שם: String(a.name || '').split(/\s+/)[0],
    יום: dayName(a.date),
    תאריך: shortDate(a.date),
    שעה: a.time,
    מתי: whenWord(a),
    טרקטור: a.tractor || '',
    נושא: a.topic || '',
    שורת_טרקטור: a.tractor ? `🚜 *בנושא:* ${a.tractor}` : '',
    כתובת: business.meetingAddress,
    וייז: business.wazeUrl,
    איש_קשר: business.meetingContact,
  };
  return String(template)
    .replace(/\{([^}]+)\}/g, (m, k) => (k in map ? map[k] : m))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function message(kind, a, settings) {
  const t = templates(settings);
  return fill(t[kind] || t.confirm, a);
}

// ---------- validation ----------

function fromBody(b, existing = {}) {
  const errors = {};
  const str = (k, max) => String(b[k] === undefined ? existing[k] || '' : b[k]).trim().slice(0, max);
  const data = {
    name: str('name', 80),
    phone: str('phone', 30),
    date: str('date', 10),
    time: str('time', 5),
    duration: Math.min(480, Math.max(5, Math.round(Number(b.duration)) || existing.duration || DEFAULT_DURATION)),
    topic: str('topic', 120),
    tractor: str('tractor', 120),
    notes: str('notes', 1000),
  };
  if (!data.name) errors.name = 'כתבו את שם הלקוח.';
  if (waNumber(data.phone).length < 9) errors.phone = 'כתבו מספר טלפון תקין, כדי שאפשר יהיה לשלוח הודעה.';
  if (!isYmd(data.date)) errors.date = 'בחרו תאריך.';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time)) errors.time = 'בחרו שעה.';
  return { data, errors };
}

// ---------- the queue ----------

const isLive = (a) => a.status !== 'cancelled' && a.status !== 'done';

// Meetings that still need a message: a confirmation that was never sent,
// or a reminder when the meeting is within REMINDER_HOURS.
function queue(list) {
  const now = nowWallMs();
  const out = [];
  for (const a of list) {
    if (!isLive(a)) continue;
    const start = wallMs(a.date, a.time);
    if (start <= now) continue;
    if (!a.confirmSentAt) out.push({ a, kind: a.moved ? 'change' : 'confirm' });
    else if (!a.reminderSentAt && start - now <= REMINDER_HOURS * 3600e3) out.push({ a, kind: 'reminder' });
  }
  return out.sort((x, y) => wallMs(x.a.date, x.a.time) - wallMs(y.a.date, y.a.time));
}


// ---------- what the browser gets ----------

// Static values for the page.
function config() {
  return {
    dayNames: DAY_NAMES,
    monthNames: MONTH_NAMES,
    workDays: WORK_DAYS,
    slots: SLOTS,
    duration: DEFAULT_DURATION,
    statuses: STATUSES,
    kinds: KINDS,
    placeholders: PLACEHOLDERS,
    reminderHours: REMINDER_HOURS,
    defaults: DEFAULT_TEMPLATES,
  };
}

// The current data: every meeting with its four ready messages, the queue, and the templates.
function payload(list, settings) {
  return {
    today: todayYmd(),
    templates: templates(settings),
    queue: queue(list).map(({ a, kind }) => ({ id: a.id, kind })),
    appts: list.map((a) => ({
      ...a,
      wa: waNumber(a.phone),
      msgs: Object.fromEntries(Object.keys(KINDS).map((k) => [k, message(k, a, settings)])),
    })),
  };
}

module.exports = {
  config,
  payload,
  DAY_NAMES,
  WORK_DAYS,
  SLOTS,
  DEFAULT_DURATION,
  REMINDER_HOURS,
  STATUSES,
  KINDS,
  DEFAULT_TEMPLATES,
  PLACEHOLDERS,
  todayYmd,
  isYmd,
  addDays,
  startOfWeek,
  wallMs,
  dayName,
  shortDate,
  weekTitle,
  waNumber,
  templates,
  message,
  fromBody,
  isLive,
  queue,
};

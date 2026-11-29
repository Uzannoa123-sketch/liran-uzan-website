'use strict';
// Admin: appointment calendar (weekly board, messages to customers, templates).

const { html, raw } = require('../lib/html');
const { icon } = require('./icons');
const A = require('../lib/appointments');
const { layout } = require('./admin');

const fmtSent = new Intl.DateTimeFormat('he-IL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem' });
const sentAt = (iso) => (iso ? fmtSent.format(new Date(iso)) : '');

function tag(status) {
  return html`<span class="tag tag--${status}">${A.STATUSES[status] || status}</span>`;
}

function card(a) {
  return html`<a class="appt appt--${a.status}" href="/admin/appointments/${a.id}">
    <span class="appt__time">${a.time}</span>
    <span class="appt__name">${a.name}</span>
    ${a.tractor ? html`<span class="appt__sub">${a.tractor}</span>` : ''}
    ${!a.topic ? '' : html`<span class="appt__sub">${a.topic}</span>`}
    <span class="appt__tags">
      ${tag(a.status)}
      ${a.confirmSentAt ? html`<span class="tag tag--sent">נשלח אישור</span>` : ''}
      ${a.reminderSentAt ? html`<span class="tag tag--sent">נשלחה תזכורת</span>` : ''}
    </span>
  </a>`;
}

function queuePanel(items, csrf, settings, back) {
  return html`<section class="panel" id="queue" aria-labelledby="queue-title">
    <h2 id="queue-title">לטיפול עכשיו ${items.length ? html`<span class="pill">${items.length}</span>` : ''}</h2>
    ${items.length
      ? html`<p class="muted small">לחצו "פתיחה בוואטסאפ", שלחו את ההודעה, וחזרו ללחוץ "סימון כנשלח". כך הלקוח יוצא מהרשימה.</p>
        <ul class="qlist">
          ${items.map(({ a, kind }) => {
            const text = A.message(kind, a, settings);
            return html`<li class="qrow">
              <span class="tag tag--kind tag--kind-${kind}">${A.KINDS[kind]}</span>
              <span class="qrow__who"><strong>${a.name}</strong><span class="muted small">יום ${A.dayName(a.date)}, ${A.shortDate(a.date)} · ${a.time}${a.tractor ? ` · ${a.tractor}` : ''}</span></span>
              <span class="qrow__actions">
                <a class="btn btn--primary btn--small" href="${A.waLink(a, text)}" target="_blank" rel="noopener">${icon('whatsapp', { size: 18 })}פתיחה בוואטסאפ</a>
                <form method="post" action="/admin/appointments/${a.id}/sent" class="inline-form">
                  <input type="hidden" name="_csrf" value="${csrf}">
                  <input type="hidden" name="kind" value="${kind}">
                  <input type="hidden" name="back" value="${back}">
                  <button class="btn btn--outline btn--small" type="submit">סימון כנשלח</button>
                </form>
                <a class="btn btn--text btn--small" href="/admin/appointments/${a.id}?msg=${kind}">פרטים</a>
              </span>
            </li>`;
          })}
        </ul>`
      : html`<p class="muted">הכול מטופל. אין אישורים או תזכורות שמחכים לשליחה.</p>`}
  </section>`;
}

function templatesPanel(settings, csrf) {
  const t = A.templates(settings);
  return html`<details class="panel tpl" id="templates">
    <summary><h2>נוסחי ההודעות ללקוחות</h2></summary>
    <p class="muted small">אפשר לשנות כל נוסח. בתוך הנוסח מחליפים אוטומטית את: ${A.PLACEHOLDERS.map((p, i) => html`${i ? ', ' : ''}<code dir="ltr">${p}</code>`)}. כוכביות סביב מילה (*כך*) מדגישות אותה בוואטסאפ.</p>
    <form method="post" action="/admin/appointments/templates" class="tpl-form">
      <input type="hidden" name="_csrf" value="${csrf}">
      ${Object.entries(A.KINDS).map(
        ([k, label]) => html`<div class="field">
          <label for="tpl-${k}">${label}</label>
          <textarea id="tpl-${k}" name="${k}" rows="12">${t[k]}</textarea>
        </div>`
      )}
      <div class="form-actions">
        <button class="btn btn--primary" type="submit">שמירת הנוסחים</button>
        <button class="btn btn--text" type="submit" name="reset" value="1" data-confirm="לחזור לנוסחים המקוריים?">חזרה לנוסחים המקוריים</button>
      </div>
    </form>
  </details>`;
}

function appointmentsPage({ week, appts, settings, csrf, flash, newLeads }) {
  const today = A.todayYmd();
  const days = Array.from({ length: A.WORK_DAYS }, (_, i) => A.addDays(week, i));
  const inWeek = appts.filter((a) => days.includes(a.date));
  const live = inWeek.filter(A.isLive);
  const waiting = live.filter((a) => a.status === 'pending').length;
  const back = `/admin/appointments?week=${week}`;
  const body = html`
  <div class="admin-head">
    <h1>פגישות</h1>
    <a class="btn btn--primary" href="/admin/appointments/new?date=${days.includes(today) ? today : week}">+ פגישה חדשה</a>
  </div>
  ${queuePanel(A.queue(appts), csrf, settings, back)}
  <div class="weekbar">
    <div class="weekbar__nav">
      <a class="btn btn--outline btn--small" href="/admin/appointments?week=${A.addDays(week, -7)}" aria-label="השבוע הקודם">${icon('chevronStart', { size: 18 })}הקודם</a>
      <a class="btn btn--outline btn--small" href="/admin/appointments">השבוע</a>
      <a class="btn btn--outline btn--small" href="/admin/appointments?week=${A.addDays(week, 7)}" aria-label="השבוע הבא">הבא${icon('chevronEnd', { size: 18 })}</a>
    </div>
    <h2 class="weekbar__title">${A.weekTitle(week)}</h2>
    <p class="muted small weekbar__stats">${live.length} פגישות${waiting ? ` · ${waiting} ממתינות לאישור` : ''}</p>
  </div>
  <div class="cal">
    ${days.map((d) => {
      const list = appts.filter((a) => a.date === d).sort((x, y) => x.time.localeCompare(y.time));
      return html`<section class="cal-day ${d === today ? 'is-today' : ''} ${d < today ? 'is-past' : ''}" aria-label="יום ${A.dayName(d)} ${A.shortDate(d)}">
        <header class="cal-day__head"><strong>יום ${A.dayName(d)}</strong><span class="muted">${A.shortDate(d)}</span></header>
        <div class="cal-day__body">
          ${list.map(card)}
          <a class="cal-add" href="/admin/appointments/new?date=${d}">+ הוספה</a>
        </div>
      </section>`;
    })}
  </div>
  ${templatesPanel(settings, csrf)}`;
  return layout({ title: 'פגישות', active: 'appointments', body, csrf, flash, newLeads });
}

function appointmentForm({ a, errors = {}, csrf, flash, newLeads, msgKind, settings }) {
  const isNew = !a.id;
  const val = (k) => (a[k] === undefined || a[k] === null ? '' : a[k]);
  const err = (k) => (errors[k] ? html`<p class="field__error" id="err-${k}">${errors[k]}</p>` : '');
  const bad = (k) => (errors[k] ? raw(`aria-invalid="true" aria-describedby="err-${k}"`) : '');
  const kind = A.KINDS[msgKind] ? msgKind : a.confirmSentAt ? 'reminder' : a.moved ? 'change' : 'confirm';
  const text = isNew ? '' : A.message(kind, a, settings);
  const status = a.status || 'pending';

  const form = html`<form class="vform" method="post" action="${isNew ? '/admin/appointments/new' : `/admin/appointments/${a.id}`}">
    <input type="hidden" name="_csrf" value="${csrf}">
    <section class="panel">
      <h2>פרטי הפגישה</h2>
      <div class="grid-2">
        <div class="field">
          <label for="name">שם הלקוח <span class="req">*</span></label>
          <input id="name" name="name" value="${val('name')}" required ${bad('name')}>
          ${err('name')}
        </div>
        <div class="field">
          <label for="phone">טלפון (וואטסאפ) <span class="req">*</span></label>
          <input id="phone" name="phone" type="tel" dir="ltr" class="ltr-input" value="${val('phone')}" placeholder="050-0000000" required ${bad('phone')}>
          ${err('phone')}
        </div>
        <div class="field">
          <label for="date">תאריך <span class="req">*</span></label>
          <input id="date" name="date" type="date" value="${val('date')}" required ${bad('date')}>
          ${err('date')}
        </div>
        <div class="field">
          <label for="time">שעה <span class="req">*</span></label>
          <input id="time" name="time" type="time" step="900" list="slots" value="${val('time')}" required ${bad('time')}>
          ${err('time')}
          <datalist id="slots">${A.SLOTS.map((s) => html`<option value="${s}">`)}</datalist>
        </div>
        <div class="field">
          <label for="tractor">טרקטור שהתעניין בו</label>
          <input id="tractor" name="tractor" value="${val('tractor')}" placeholder="למשל: ניו הולנד T5.110">
        </div>
        <div class="field">
          <label for="topic">נושא הפגישה</label>
          <input id="topic" name="topic" value="${val('topic')}" placeholder="למשל: הצעת מחיר, טרייד אין">
        </div>
        <div class="field">
          <label for="duration">משך (דקות)</label>
          <input id="duration" name="duration" type="number" min="5" max="480" step="5" value="${a.duration || A.DEFAULT_DURATION}">
        </div>
        <div class="field grid-span">
          <label for="notes">הערות פנימיות</label>
          <textarea id="notes" name="notes" rows="3">${val('notes')}</textarea>
        </div>
      </div>
      ${!isNew ? html`<p class="muted small">אם תשנו תאריך או שעה, הפגישה תחזור לסטטוס "ממתין לאישור" ותופיע שוב ב"לטיפול עכשיו", עם הודעת שינוי מועד.</p>` : ''}
    </section>
    <div class="form-actions">
      <button class="btn btn--primary" type="submit">${isNew ? 'הוספת הפגישה' : 'שמירת השינויים'}</button>
      <a class="btn btn--text" href="/admin/appointments${a.date ? `?week=${A.startOfWeek(a.date)}` : ''}">ביטול</a>
    </div>
  </form>`;

  const messagePanel = isNew
    ? ''
    : html`<section class="panel" id="message" aria-labelledby="msg-title">
      <h2 id="msg-title">הודעה ללקוח</h2>
      <nav class="tabs" aria-label="סוג ההודעה">
        ${Object.entries(A.KINDS).map(([k, label]) => html`<a href="/admin/appointments/${a.id}?msg=${k}#message" ${kind === k ? raw('aria-current="page"') : ''}>${label}</a>`)}
      </nav>
      <div class="field">
        <label for="msg-text">אפשר לערוך את ההודעה לפני השליחה</label>
        <textarea id="msg-text" rows="14" data-wa-text data-wa-phone="${A.waNumber(a.phone)}" data-wa-link="#wa-open">${text}</textarea>
      </div>
      <div class="form-actions">
        <a id="wa-open" class="btn btn--primary" href="${A.waLink(a, text)}" target="_blank" rel="noopener">${icon('whatsapp', { size: 18 })}פתיחה בוואטסאפ</a>
        <button class="btn btn--outline" type="button" data-copy="#msg-text">העתקת ההודעה</button>
        <form method="post" action="/admin/appointments/${a.id}/sent" class="inline-form">
          <input type="hidden" name="_csrf" value="${csrf}">
          <input type="hidden" name="kind" value="${kind}">
          <input type="hidden" name="back" value="/admin/appointments/${a.id}?msg=${kind}#message">
          <button class="btn btn--outline" type="submit">סימון כנשלח</button>
        </form>
      </div>
      <p class="muted small">ההודעה נשלחת מהוואטסאפ שלכם, לא מהאתר. אחרי השליחה לחצו "סימון כנשלח".</p>
      <p class="small">${a.confirmSentAt ? `אישור נשלח ב-${sentAt(a.confirmSentAt)}.` : 'עוד לא נשלח אישור.'} ${a.reminderSentAt ? `תזכורת נשלחה ב-${sentAt(a.reminderSentAt)}.` : ''}</p>
      ${a.confirmSentAt || a.reminderSentAt
        ? html`<form method="post" action="/admin/appointments/${a.id}/sent" class="inline-form">
            <input type="hidden" name="_csrf" value="${csrf}">
            <input type="hidden" name="kind" value="reset">
            <input type="hidden" name="back" value="/admin/appointments/${a.id}#message">
            <button class="btn btn--text btn--small" type="submit">איפוס סימוני שליחה</button>
          </form>`
        : ''}
    </section>`;

  const statusPanel = isNew
    ? ''
    : html`<section class="panel" aria-labelledby="st-title">
      <h2 id="st-title">מצב הפגישה</h2>
      <p>${tag(status)}</p>
      <form method="post" action="/admin/appointments/${a.id}/status" class="status-form">
        <input type="hidden" name="_csrf" value="${csrf}">
        ${status !== 'confirmed' && A.isLive(a) ? html`<button class="btn btn--outline btn--small" name="status" value="confirmed" type="submit">הלקוח אישר הגעה</button>` : ''}
        ${A.isLive(a) ? html`<button class="btn btn--outline btn--small" name="status" value="done" type="submit">הפגישה התקיימה</button>` : ''}
        ${A.isLive(a) ? html`<button class="btn btn--outline btn--small" name="status" value="cancelled" type="submit" data-confirm="לבטל את הפגישה? אחרי הביטול אפשר לשלוח ללקוח הודעת ביטול.">ביטול פגישה</button>` : ''}
        ${!A.isLive(a) ? html`<button class="btn btn--outline btn--small" name="status" value="pending" type="submit">החזרה ל"ממתין לאישור"</button>` : ''}
      </form>
    </section>`;

  const danger = isNew
    ? ''
    : html`<form method="post" action="/admin/appointments/${a.id}/delete" class="danger-zone">
      <input type="hidden" name="_csrf" value="${csrf}">
      <h2>מחיקת הפגישה</h2>
      <p class="muted">הפגישה תימחק לצמיתות. כדי לשמור תיעוד, עדיף לסמן אותה כמבוטלת.</p>
      <button class="btn btn--danger" type="submit" data-confirm="למחוק את הפגישה עם ${a.name} לצמיתות?">${icon('trash', { size: 18 })}מחיקת הפגישה</button>
    </form>`;

  const body = html`
  <div class="admin-head"><h1>${isNew ? 'פגישה חדשה' : `פגישה: ${a.name}`}</h1>
    ${!isNew ? html`<a class="btn btn--outline" href="/admin/appointments?week=${A.startOfWeek(a.date)}">חזרה ללוח</a>` : ''}
  </div>
  ${Object.keys(errors).length ? html`<p class="form-error" role="alert" tabindex="-1" data-error-summary>${errors._form || 'יש לתקן את השדות המסומנים.'}</p>` : ''}
  ${statusPanel}
  ${form}
  ${messagePanel}
  ${danger}`;
  return layout({ title: isNew ? 'פגישה חדשה' : 'עריכת פגישה', active: 'appointments', body, csrf, flash, newLeads });
}

module.exports = { appointmentsPage, appointmentForm };

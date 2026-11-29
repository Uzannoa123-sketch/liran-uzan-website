(() => {
  'use strict';
  // Appointment calendar: one page. The week board and the "needs a message"
  // queue are on the page; a meeting opens in a side sheet without leaving it.

  const root = document.getElementById('appts-app');
  const boot = JSON.parse(document.getElementById('appts-data').textContent);
  const cfg = boot.cfg;
  let data = boot.data;
  const csrf = root.dataset.csrf;

  let week; // first day (Sunday) of the week on screen
  let sheet = null; // { mode: 'appt', id, draft, errors, kind, text } | { mode: 'templates', draft }
  let toastTimer = null;

  const main = h('div', { class: 'appts__main' });
  const layer = h('div', { class: 'appts__layer' });
  const toastBox = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite', hidden: true });
  root.replaceChildren(main, layer, toastBox);

  // ---------- helpers ----------

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }

  function svg(markup) {
    const t = document.createElement('template');
    t.innerHTML = markup;
    return t.content.firstElementChild;
  }

  const pad = (n) => String(n).padStart(2, '0');
  const utc = (ymd) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  };
  const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  function addDays(ymd, n) {
    const d = utc(ymd);
    d.setUTCDate(d.getUTCDate() + n);
    return fmt(d);
  }
  function startOfWeek(ymd) {
    return addDays(ymd, -utc(ymd).getUTCDay());
  }
  const dayName = (ymd) => cfg.dayNames[utc(ymd).getUTCDay()];
  const shortDate = (ymd) => `${Number(ymd.slice(8))}.${Number(ymd.slice(5, 7))}`;
  function weekTitle(w) {
    const end = addDays(w, cfg.workDays - 1);
    const [m1, d1] = [Number(w.slice(5, 7)), Number(w.slice(8))];
    const [y2, m2, d2] = [Number(end.slice(0, 4)), Number(end.slice(5, 7)), Number(end.slice(8))];
    return m1 === m2 ? `${d1}–${d2} ב${cfg.monthNames[m2 - 1]} ${y2}` : `${d1} ב${cfg.monthNames[m1 - 1]} – ${d2} ב${cfg.monthNames[m2 - 1]} ${y2}`;
  }
  const sentFmt = new Intl.DateTimeFormat('he-IL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem' });
  const byId = (id) => data.appts.find((a) => a.id === id);
  const isLive = (a) => a.status !== 'cancelled' && a.status !== 'done';
  const waHref = (a, text) => `https://wa.me/${a.wa}?text=${encodeURIComponent(text)}`;
  const waIcon = () => svg(cfg.waIcon);

  function toast(text, undo) {
    clearTimeout(toastTimer);
    toastBox.replaceChildren(
      h('span', null, text),
      ...(undo ? [h('button', { type: 'button', class: 'toast__undo', onclick: async () => {
            toastBox.hidden = true;
            try {
              await undo();
            } catch (e) {
              toast(e.message);
            }
          } }, 'ביטול')] : [])
    );
    toastBox.hidden = false;
    toastTimer = setTimeout(() => (toastBox.hidden = true), undo ? 9000 : 4000);
  }

  async function api(path, body) {
    let res;
    try {
      res = await fetch(`/admin/api/appointments${path}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(body || {}),
      });
    } catch {
      throw { message: 'אין חיבור לשרת. בדקו את האינטרנט ונסו שוב.' };
    }
    let json = null;
    try {
      json = await res.json();
    } catch {
      /* not JSON: the session ended or the page is stale */
    }
    if (!json) throw { message: 'הדף פג תוקף. רעננו את העמוד ונסו שוב.' };
    if (!res.ok) throw { message: (json.errors && json.errors._form) || 'השמירה נכשלה.', errors: json.errors };
    data = json.data;
    return json;
  }

  // ---------- main view: queue + week board ----------

  function renderMain() {
    const queue = data.queue.map((q) => ({ a: byId(q.id), kind: q.kind })).filter((q) => q.a);
    const days = Array.from({ length: cfg.workDays }, (_, i) => addDays(week, i));
    const live = data.appts.filter((a) => days.includes(a.date) && isLive(a));
    const waiting = live.filter((a) => a.status === 'pending').length;

    main.replaceChildren(
      h('div', { class: 'admin-head' },
        h('h1', null, 'פגישות'),
        h('div', { class: 'row-actions' },
          h('button', { type: 'button', class: 'btn btn--outline btn--small', onclick: openTemplates }, 'נוסחי ההודעות'),
          h('button', { type: 'button', class: 'btn btn--primary', onclick: () => openNew(days.includes(data.today) ? data.today : week) }, '+ פגישה חדשה'))),

      h('section', { class: 'panel queue', 'aria-labelledby': 'queue-title' },
        h('h2', { id: 'queue-title' }, 'לטיפול עכשיו', queue.length ? h('span', { class: 'pill' }, String(queue.length)) : null),
        queue.length
          ? h('div', { class: 'qlist' }, queue.map(queueRow))
          : h('p', { class: 'muted small' }, 'הכול מטופל. אין אישורים או תזכורות שמחכים לשליחה.')),

      h('div', { class: 'weekbar' },
        h('div', { class: 'weekbar__nav' },
          h('button', { type: 'button', class: 'btn btn--outline btn--small', onclick: () => ((week = addDays(week, -7)), renderMain()) }, '‹ הקודם'),
          h('button', { type: 'button', class: 'btn btn--outline btn--small', onclick: () => ((week = startOfWeek(data.today)), renderMain()) }, 'השבוע'),
          h('button', { type: 'button', class: 'btn btn--outline btn--small', onclick: () => ((week = addDays(week, 7)), renderMain()) }, 'הבא ›')),
        h('h2', { class: 'weekbar__title' }, weekTitle(week)),
        h('p', { class: 'muted small weekbar__stats' }, `${live.length} פגישות${waiting ? ` · ${waiting} ממתינות לאישור` : ''}`)),

      h('div', { class: 'cal' }, days.map((d) => day(d)))
    );
  }

  function queueRow({ a, kind }) {
    const text = a.msgs[kind];
    return h('div', { class: 'qrow' },
      h('span', { class: `tag tag--kind tag--kind-${kind}` }, cfg.kinds[kind]),
      h('button', { type: 'button', class: 'qrow__who', onclick: () => openAppt(a.id, kind) },
        h('strong', null, a.name),
        h('span', { class: 'muted small' }, `יום ${dayName(a.date)}, ${shortDate(a.date)} · ${a.time}${a.tractor ? ` · ${a.tractor}` : ''}`)),
      h('a', { class: 'btn btn--primary btn--small', href: waHref(a, text), target: '_blank', rel: 'noopener', onclick: () => markSent(a, kind) }, waIcon(), 'שליחה'));
  }

  function day(d) {
    const list = data.appts.filter((a) => a.date === d).sort((x, y) => x.time.localeCompare(y.time));
    return h('section', { class: `cal-day${d === data.today ? ' is-today' : ''}${d < data.today ? ' is-past' : ''}`, 'aria-label': `יום ${dayName(d)} ${shortDate(d)}` },
      h('header', { class: 'cal-day__head' }, h('strong', null, `יום ${dayName(d)}`), h('span', { class: 'muted' }, shortDate(d))),
      h('div', { class: 'cal-day__body' },
        list.map(card),
        h('button', { type: 'button', class: 'cal-add', onclick: () => openNew(d), 'aria-label': `פגישה חדשה ביום ${dayName(d)}` }, '+')));
  }

  function card(a) {
    return h('button', { type: 'button', class: `appt appt--${a.status}`, onclick: () => openAppt(a.id) },
      h('span', { class: 'appt__line' }, h('span', { class: 'appt__time' }, a.time), h('span', { class: 'appt__name' }, a.name)),
      a.tractor ? h('span', { class: 'appt__sub' }, a.tractor) : null,
      h('span', { class: 'appt__tags' },
        h('span', { class: `tag tag--${a.status}` }, cfg.statuses[a.status]),
        a.confirmSentAt ? h('span', { class: 'tag tag--sent' }, 'נשלח אישור') : null,
        a.reminderSentAt ? h('span', { class: 'tag tag--sent' }, 'נשלחה תזכורת') : null));
  }

  async function markSent(a, kind) {
    try {
      await api(`/${a.id}/sent`, { kind });
      renderMain();
      if (sheet && sheet.mode === 'appt' && sheet.id === a.id) renderSheet();
      toast(`סומן כנשלח ל${a.name}`, async () => {
        await api(`/${a.id}/sent`, { kind, undo: true });
        renderMain();
        if (sheet && sheet.mode === 'appt' && sheet.id === a.id) renderSheet();
      });
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- side sheet ----------

  function closeSheet() {
    sheet = null;
    layer.replaceChildren();
  }

  function openNew(date, prefill = {}) {
    sheet = { mode: 'appt', id: null, kind: 'confirm', errors: {}, draft: { name: '', phone: '', date, time: '', tractor: '', topic: '', duration: cfg.duration, notes: '', ...prefill } };
    renderSheet();
  }

  function openAppt(id, kind) {
    const a = byId(id);
    if (!a) return;
    sheet = { mode: 'appt', id, errors: {}, kind: kind || (a.confirmSentAt ? 'reminder' : a.moved ? 'change' : 'confirm'), draft: draftOf(a), text: null };
    renderSheet();
  }

  const draftOf = (a) => ({ name: a.name, phone: a.phone, date: a.date, time: a.time, tractor: a.tractor || '', topic: a.topic || '', duration: a.duration || cfg.duration, notes: a.notes || '' });

  function openTemplates() {
    sheet = { mode: 'templates', draft: { ...data.templates } };
    renderSheet();
  }

  function shell(title, ...content) {
    const close = h('button', { type: 'button', class: 'sheet__close', onclick: closeSheet, 'aria-label': 'סגירה' }, '✕');
    const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'sheet__head' }, h('h2', null, title), close), ...content);
    return h('div', { class: 'scrim', onclick: (e) => e.target === e.currentTarget && closeSheet() }, box);
  }

  function renderSheet() {
    if (!sheet) return layer.replaceChildren();
    const scrollTop = layer.querySelector('.sheet') ? layer.querySelector('.sheet').scrollTop : 0;
    layer.replaceChildren(sheet.mode === 'templates' ? templatesSheet() : apptSheet());
    const box = layer.querySelector('.sheet');
    if (box) box.scrollTop = scrollTop;
  }

  function field(label, input, error, cls) {
    return h('div', { class: `field ${cls || ''}` }, h('label', { for: input.id }, label), input, error ? h('p', { class: 'field__error' }, error) : null);
  }

  function apptSheet() {
    const s = sheet;
    const a = s.id ? byId(s.id) : null;
    const d = s.draft;
    const err = s.errors;
    const input = (id, type, extra) =>
      h('input', { id, name: id, type, value: d[id] ?? '', 'aria-invalid': err[id] ? 'true' : false, oninput: (e) => (d[id] = e.target.value), ...(extra || {}) });

    const timeInput = input('time', 'time', { step: '900', list: 'slots' });
    const dateInput = input('date', 'date', {
      onchange: (e) => {
        d.date = e.target.value;
        drawSlots();
      },
    });
    const slotsBox = h('div', { class: 'slots', role: 'group', 'aria-label': 'שעות פנויות' });
    function drawSlots() {
      const taken = new Set(data.appts.filter((x) => x.date === d.date && isLive(x) && x.id !== s.id).map((x) => x.time));
      slotsBox.replaceChildren(
        ...cfg.slots.map((t) =>
          h('button', {
            type: 'button',
            class: `slot${d.time === t ? ' is-on' : ''}`,
            disabled: taken.has(t),
            title: taken.has(t) ? 'תפוס' : false,
            onclick: () => {
              d.time = t;
              timeInput.value = t;
              drawSlots();
            },
          }, t)
        )
      );
    }
    timeInput.addEventListener('input', drawSlots);
    drawSlots();

    const save = h('button', { type: 'button', class: 'btn btn--primary', onclick: async (e) => {
      e.target.disabled = true;
      try {
        const r = await api('', { ...d, id: s.id || undefined });
        const wasNew = !s.id;
        s.id = r.id;
        s.errors = {};
        s.draft = draftOf(byId(r.id));
        if (wasNew) s.kind = 'confirm';
        renderMain();
        renderSheet();
        toast(wasNew ? 'הפגישה נוספה. אפשר לשלוח עכשיו אישור ללקוח.' : 'השינויים נשמרו');
      } catch (er) {
        e.target.disabled = false;
        s.errors = er.errors || { _form: er.message };
        renderSheet();
      }
    } }, a ? 'שמירת שינויים' : 'הוספת הפגישה');

    const title = a ? a.name : 'פגישה חדשה';
    return shell(title,
      err._form ? h('p', { class: 'form-error', role: 'alert' }, err._form) : null,
      a ? statusRow(a) : null,
      a ? messagePanel(a) : null,
      h('div', { class: 'sheet__body' },
        a ? h('h3', null, 'פרטי הפגישה') : null,
        h('div', { class: 'grid-2 tight' },
          field('שם הלקוח *', input('name', 'text', { required: true, autocomplete: 'off' }), err.name),
          field('טלפון (וואטסאפ) *', input('phone', 'tel', { dir: 'ltr', class: 'ltr-input', placeholder: '050-0000000' }), err.phone),
          field('תאריך *', dateInput, err.date),
          field('שעה *', timeInput, err.time)),
        slotsBox,
        h('datalist', { id: 'slots' }, cfg.slots.map((t) => h('option', { value: t }))),
        h('div', { class: 'grid-2 tight' },
          field('טרקטור שהתעניין בו', input('tractor', 'text', { placeholder: 'למשל: ניו הולנד T5.110' })),
          field('נושא הפגישה', input('topic', 'text', { placeholder: 'למשל: הצעת מחיר' }))),
        h('div', { class: 'grid-2 tight' },
          field('משך (דקות)', input('duration', 'number', { min: '5', max: '480', step: '5' })),
          field('הערות פנימיות', input('notes', 'text'))),
        a ? h('p', { class: 'muted small' }, 'שינוי תאריך או שעה מחזיר את הפגישה ל"ממתין לאישור" ומוסיף אותה שוב ל"לטיפול עכשיו", עם הודעת שינוי מועד.') : null,
        h('div', { class: 'form-actions' }, save, h('button', { type: 'button', class: 'btn btn--text', onclick: closeSheet }, 'סגירה'))),
      a ? deleteRow(a) : null);
  }

  function statusRow(a) {
    return h('div', { class: 'statusrow', role: 'group', 'aria-label': 'מצב הפגישה' },
      Object.entries(cfg.statuses).map(([k, label]) =>
        h('button', {
          type: 'button',
          class: `seg seg--${k}${a.status === k ? ' is-on' : ''}`,
          'aria-pressed': a.status === k ? 'true' : 'false',
          onclick: async () => {
            if (a.status === k) return;
            try {
              await api(`/${a.id}/status`, { status: k });
              if (k === 'cancelled') sheet.kind = 'cancel';
              sheet.text = null;
              renderMain();
              renderSheet();
            } catch (e) {
              toast(e.message);
            }
          },
        }, label)));
  }

  function messagePanel(a) {
    const s = sheet;
    const text = s.text !== null && s.text !== undefined ? s.text : a.msgs[s.kind];
    const area = h('textarea', { id: 'msg-text', rows: '11', oninput: (e) => {
      s.text = e.target.value;
      send.href = waHref(a, s.text);
    } });
    area.value = text;
    const send = h('a', { class: 'btn btn--primary', href: waHref(a, text), target: '_blank', rel: 'noopener', onclick: () => markSent(a, s.kind) }, waIcon(), 'שליחה בוואטסאפ');
    const copy = h('button', { type: 'button', class: 'btn btn--outline', onclick: async (e) => {
      const label = e.target.textContent;
      try {
        await navigator.clipboard.writeText(area.value);
        e.target.textContent = 'הועתק';
      } catch {
        area.select();
        e.target.textContent = 'סימנו, העתיקו ידנית';
      }
      setTimeout(() => (e.target.textContent = label), 2000);
    } }, 'העתקה');
    const mark = h('button', { type: 'button', class: 'btn btn--text btn--small', onclick: () => markSent(a, s.kind) }, 'סימון כנשלח (בלי לפתוח)');
    const status = [
      a.confirmSentAt ? `אישור נשלח ב-${sentFmt.format(new Date(a.confirmSentAt))}.` : 'עוד לא נשלח אישור.',
      a.reminderSentAt ? `תזכורת נשלחה ב-${sentFmt.format(new Date(a.reminderSentAt))}.` : '',
    ].filter(Boolean).join(' ');

    return h('section', { class: 'sheet__body msgpanel', 'aria-labelledby': 'msg-title' },
      h('h3', { id: 'msg-title' }, 'הודעה ללקוח'),
      h('div', { class: 'tabs tabs--small', role: 'tablist' },
        Object.entries(cfg.kinds).map(([k, label]) =>
          h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': s.kind === k ? 'true' : 'false',
            class: s.kind === k ? 'is-on' : '',
            onclick: () => {
              s.kind = k;
              s.text = null;
              renderSheet();
            },
          }, label))),
      area,
      h('div', { class: 'form-actions' }, send, copy, mark),
      h('p', { class: 'muted small' }, `${status} ההודעה נשלחת מהוואטסאפ שלכם.`),
      a.confirmSentAt || a.reminderSentAt
        ? h('button', { type: 'button', class: 'btn btn--text btn--small', onclick: async () => {
            try {
              await api(`/${a.id}/sent`, { kind: 'reset' });
              renderMain();
              renderSheet();
            } catch (e) {
              toast(e.message);
            }
          } }, 'איפוס סימוני שליחה')
        : null);
  }

  function deleteRow(a) {
    const row = h('div', { class: 'sheet__body deleterow' });
    const ask = () =>
      row.replaceChildren(
        h('span', null, `למחוק את הפגישה עם ${a.name} לצמיתות?`),
        h('button', { type: 'button', class: 'btn btn--danger btn--small', onclick: async () => {
          try {
            await api(`/${a.id}/delete`);
            closeSheet();
            renderMain();
            toast('הפגישה נמחקה');
          } catch (e) {
            toast(e.message);
          }
        } }, 'כן, למחוק'),
        h('button', { type: 'button', class: 'btn btn--text btn--small', onclick: rest }, 'לא'));
    const rest = () => row.replaceChildren(h('button', { type: 'button', class: 'btn btn--text btn--small danger-text', onclick: ask }, 'מחיקת הפגישה'));
    rest();
    return row;
  }

  function templatesSheet() {
    const d = sheet.draft;
    const status = h('p', { class: 'muted small', role: 'status' });
    const save = async (reset) => {
      try {
        await api('/templates', reset ? { reset: true } : { templates: d });
        sheet.draft = { ...data.templates };
        renderSheet();
        toast(reset ? 'חזרו הנוסחים המקוריים' : 'הנוסחים נשמרו');
        renderMain();
      } catch (e) {
        status.textContent = e.message;
      }
    };
    return shell('נוסחי ההודעות',
      h('div', { class: 'sheet__body' },
        h('p', { class: 'muted small' }, 'בתוך הנוסח מוחלפים אוטומטית: ', cfg.placeholders.map((p, i) => [i ? ', ' : '', h('code', { dir: 'ltr' }, p)]), '. כוכביות סביב מילה (*כך*) מדגישות אותה בוואטסאפ.'),
        Object.entries(cfg.kinds).map(([k, label]) => {
          const ta = h('textarea', { id: `tpl-${k}`, rows: '11', oninput: (e) => (d[k] = e.target.value) });
          ta.value = d[k];
          return h('div', { class: 'field' }, h('label', { for: `tpl-${k}` }, label), ta);
        }),
        status,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn btn--primary', onclick: () => save(false) }, 'שמירת הנוסחים'),
          h('button', { type: 'button', class: 'btn btn--text', onclick: () => save(true) }, 'חזרה לנוסחים המקוריים'))));
  }

  // ---------- start ----------

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sheet) closeSheet();
  });

  week = startOfWeek(data.today);
  renderMain();

  // "קביעת פגישה" from a lead: /admin/appointments?new=1&name=...&phone=...
  const q = new URLSearchParams(location.search);
  if (q.get('new')) {
    openNew(data.today, { name: q.get('name') || '', phone: q.get('phone') || '', tractor: q.get('tractor') || '' });
    history.replaceState(null, '', location.pathname);
  }
})();

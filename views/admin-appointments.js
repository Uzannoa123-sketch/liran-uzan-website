'use strict';
// Admin: appointment calendar. The page is a shell; public/js/appointments.js
// draws the calendar and talks to the JSON routes in server.js.

const { html, raw } = require('../lib/html');
const { icon } = require('./icons');
const { layout } = require('./admin');

// JSON inside a <script> tag: "<" is escaped so the data can never close the tag.
const json = (o) => raw(JSON.stringify(o).replace(/</g, '\\u003c'));

function appointmentsPage({ cfg, data, csrf, flash, newLeads }) {
  const body = html`
  <div id="appts-app" class="appts" data-csrf="${csrf}">
    <p class="muted">טוען את היומן…</p>
    <noscript><p class="form-error">היומן צריך JavaScript. הפעילו אותו בדפדפן ורעננו.</p></noscript>
  </div>
  <script type="application/json" id="appts-data">${json({ cfg: { ...cfg, waIcon: String(icon('whatsapp', { size: 18 })) }, data })}</script>
  <script src="/js/appointments.js" defer></script>`;
  return layout({ title: 'פגישות', active: 'appointments', body, csrf, flash, newLeads });
}

module.exports = { appointmentsPage };

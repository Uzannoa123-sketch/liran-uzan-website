(() => {
  'use strict';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // ---------------------------------------------------------------- mobile menu
  const toggle = $('[data-menu-toggle]');
  const menu = $('[data-menu]');
  if (toggle && menu) {
    const setOpen = (open) => {
      toggle.setAttribute('aria-expanded', String(open));
      menu.hidden = !open;
      toggle.querySelector('.sr-only').textContent = open ? 'סגירת תפריט' : 'פתיחת תפריט';
      document.body.style.overflow = open ? 'hidden' : '';
    };
    toggle.addEventListener('click', () => setOpen(menu.hidden));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) {
        setOpen(false);
        toggle.focus();
      }
    });
    window.matchMedia('(min-width: 1181px)').addEventListener('change', (e) => e.matches && setOpen(false));
  }

  // ---------------------------------------------------------------- catalog filters
  // Desktop: the filters sit open beside the results and apply on change.
  // Phone: they live in a closed panel; people pick several filters, press
  // "הצגת תוצאות", and the page lands on the results with the panel closed.
  const filters = $('[data-filters]');
  const wide = window.matchMedia('(min-width: 961px)');
  if (filters) {
    const form = $('[data-filter-form]', filters);
    const make = $('#f-make', form);
    const model = $('#f-model', form);
    filters.open = wide.matches;
    wide.addEventListener('change', (e) => (filters.open = e.matches));
    form.addEventListener('submit', () => {
      if (!wide.matches) form.action = '/catalog#results';
    });

    // The make and model lists follow the chosen category and make right away.
    const parse = (el, key) => {
      try {
        return JSON.parse((el && el.dataset[key]) || '{}');
      } catch (err) {
        return {};
      }
    };
    const byMake = parse(model, 'models');
    const byCategory = parse(make, 'makes');
    const category = $('#f-category', form);
    const fill = (select, firstLabel, values, keep) => {
      select.replaceChildren();
      const first = document.createElement('option');
      first.value = '';
      first.textContent = firstLabel;
      select.appendChild(first);
      values.forEach((v) => {
        const o = document.createElement('option');
        o.textContent = v;
        if (v === keep) o.selected = true;
        select.appendChild(o);
      });
    };
    const refreshModels = () => {
      const models = make.value ? byMake[make.value] || [] : [];
      fill(model, make.value ? 'כל הדגמים' : 'בחרו יצרן קודם', models, model.value);
      model.disabled = !models.length;
    };
    if (make && model) make.addEventListener('change', refreshModels);
    if (category && make && byCategory['']) {
      category.addEventListener('change', () => {
        const makes = byCategory[category.value] || [];
        fill(make, 'כל היצרנים', makes, makes.includes(make.value) ? make.value : '');
        refreshModels();
      });
    }

    $$('select', form).forEach((sel) =>
      sel.addEventListener('change', () => {
        if (wide.matches) form.requestSubmit();
      })
    );
    $$('input[type="checkbox"]', form).forEach((cb) =>
      cb.addEventListener('change', () => {
        if (wide.matches) form.requestSubmit();
      })
    );
  }
  $$('[data-autosubmit]').forEach((sel) =>
    sel.addEventListener('change', () => {
      if (filters && !wide.matches) sel.form.action = '/catalog#results';
      sel.form.requestSubmit();
    })
  );

  // ---------------------------------------------------------------- lead forms
  const PHONE_MSG = 'מספר הטלפון צריך לכלול 9–10 ספרות, למשל 050-1234567.';
  const NAME_MSG = 'כתבו את השם שלכם.';

  function setError(input, msg) {
    const err = input && document.getElementById(input.getAttribute('aria-describedby'));
    if (!input) return;
    if (msg) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    if (err) err.textContent = msg || '';
  }

  function validate(form) {
    const name = form.elements.name;
    const phone = form.elements.phone;
    const errors = {};
    if (name.value.trim().length < 2) errors.name = NAME_MSG;
    const digits = phone.value.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 13) errors.phone = PHONE_MSG;
    setError(name, errors.name);
    setError(phone, errors.phone);
    return errors;
  }

  $$('[data-lead-form]').forEach((form) => {
    // Validate a field once the person leaves it, then live while they fix it.
    ['name', 'phone'].forEach((n) => {
      const input = form.elements[n];
      input.addEventListener('blur', () => {
        if (input.value) validate(form);
      });
      input.addEventListener('input', () => {
        if (input.getAttribute('aria-invalid')) validate(form);
      });
    });

    // Trade form: show machine details only for selling / trade-in.
    const machine = $('[data-machine-fields]', form);
    if (machine) {
      const sync = () => {
        const v = (form.querySelector('[data-type-radio]:checked') || {}).value;
        machine.hidden = !(v === 'sell' || v === 'trade');
      };
      $$('[data-type-radio]', form).forEach((r) => r.addEventListener('change', sync));
      sync();
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = $('[data-status]', form);
      const btn = $('[data-submit]', form);
      const label = $('[data-label]', btn);
      status.className = 'lead-form__status';
      status.textContent = '';
      const errors = validate(form);
      if (Object.keys(errors).length) {
        form.elements[Object.keys(errors)[0]].focus();
        return;
      }
      const original = label.textContent;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      label.textContent = 'שולחים…';
      try {
        const res = await fetch(form.action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(Object.fromEntries(new FormData(form))),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          if (data.fields) {
            Object.entries(data.fields).forEach(([k, msg]) => setError(form.elements[k], msg));
            const first = Object.keys(data.fields)[0];
            if (first && form.elements[first]) form.elements[first].focus();
          }
          throw new Error(data.error || 'השליחה נכשלה.');
        }
        form.classList.add('is-sent');
        status.classList.add('is-ok');
        status.textContent = 'הפרטים נשלחו. לירן יחזור אליכם בהקדם.';
        status.setAttribute('tabindex', '-1');
        status.focus();
      } catch (err) {
        status.classList.add('is-error');
        const phone = (document.querySelector('.header-phone span') || {}).textContent || '';
        status.textContent = `${err.message}${phone ? ` אפשר גם להתקשר: ${phone}` : ''}`;
      } finally {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        label.textContent = original;
      }
    });
  });

  // ---------------------------------------------------------------- gallery + lightbox
  const gallery = $('[data-gallery]');
  if (gallery) {
    const imgs = $$('.gallery__img', gallery);
    const thumbs = $$('[data-gallery-thumb]', gallery);
    const counter = $('[data-gallery-current]', gallery);
    const lightbox = $('[data-lightbox]');
    const lbImg = $('[data-lightbox-img]');
    let current = 0;

    const show = (i) => {
      if (!imgs.length) return;
      current = (i + imgs.length) % imgs.length;
      imgs.forEach((img, n) => img.classList.toggle('is-active', n === current));
      thumbs.forEach((t, n) => {
        t.classList.toggle('is-active', n === current);
        if (n === current) t.setAttribute('aria-current', 'true');
        else t.removeAttribute('aria-current');
      });
      if (counter) counter.textContent = String(current + 1);
      if (lightbox && lightbox.open) {
        lbImg.src = imgs[current].currentSrc || imgs[current].src;
        lbImg.alt = imgs[current].alt;
      }
    };

    thumbs.forEach((t) => t.addEventListener('click', () => show(Number(t.dataset.galleryThumb))));
    // In RTL, "previous" sits on the right and moves backwards.
    const prev = $('[data-gallery-prev]', gallery);
    const next = $('[data-gallery-next]', gallery);
    if (prev) prev.addEventListener('click', () => show(current - 1));
    if (next) next.addEventListener('click', () => show(current + 1));

    // Swipe on touch devices.
    const main = $('.gallery__main', gallery);
    let x0 = null;
    main.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
    main.addEventListener('touchend', (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0;
      if (Math.abs(dx) > 40) show(current + (dx > 0 ? 1 : -1));
      x0 = null;
    });

    const open = $('[data-gallery-open]', gallery);
    if (open && lightbox && lightbox.showModal) {
      open.addEventListener('click', () => {
        lbImg.src = imgs[current].src;
        lbImg.alt = imgs[current].alt;
        lightbox.showModal();
      });
      $('[data-lightbox-close]', lightbox).addEventListener('click', () => lightbox.close());
      const lp = $('[data-lightbox-prev]', lightbox);
      const ln = $('[data-lightbox-next]', lightbox);
      if (lp) lp.addEventListener('click', () => show(current - 1));
      if (ln) ln.addEventListener('click', () => show(current + 1));
      lightbox.addEventListener('click', (e) => {
        if (e.target === lightbox) lightbox.close();
      });
      lightbox.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') show(current - 1);
        if (e.key === 'ArrowLeft') show(current + 1);
      });
    }
  }

  // ---------------------------------------------------------------- contact clicks (for the admin statistics)
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    const kind = href.startsWith('tel:') ? 'call' : /wa\.me|whatsapp\.com/.test(href) ? 'whatsapp' : /waze\.com/.test(href) ? 'waze' : '';
    if (!kind) return;
    try {
      const url = `/api/track?kind=${kind}`;
      if (navigator.sendBeacon) navigator.sendBeacon(url);
      else fetch(url, { method: 'POST', keepalive: true });
    } catch (err) {
      /* statistics must never block the click */
    }
  }, { capture: true });
})();

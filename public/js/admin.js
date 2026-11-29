(() => {
  'use strict';

  // Confirm destructive actions.
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-confirm]');
    if (btn && !window.confirm(btn.dataset.confirm)) e.preventDefault();
  });

  document.querySelectorAll('[data-autosubmit]').forEach((sel) => sel.addEventListener('change', () => sel.form.requestSubmit()));

  // Focus the error summary after a failed save.
  const summary = document.querySelector('[data-error-summary]');
  if (summary) summary.focus();

  // Preview photos before upload.
  document.querySelectorAll('[data-upload-preview]').forEach((input) => {
    const list = input.parentElement.querySelector('[data-preview]');
    input.addEventListener('change', () => {
      list.innerHTML = '';
      Array.from(input.files).forEach((file) => {
        const li = document.createElement('li');
        const img = document.createElement('img');
        img.alt = file.name;
        img.src = URL.createObjectURL(file);
        img.onload = () => URL.revokeObjectURL(img.src);
        li.appendChild(img);
        list.appendChild(li);
      });
    });
  });

  // Show the "סוג" field only for categories that have sub-types.
  const category = document.getElementById('category');
  if (category) {
    const sync = () =>
      document.querySelectorAll('[data-subtype-for]').forEach((box) => {
        const on = box.dataset.subtypeFor === category.value;
        box.hidden = !on;
        box.querySelector('select').disabled = !on;
      });
    category.addEventListener('change', sync);
    sync();
  }

  // Keep the save button from being double-clicked during uploads.
  document.querySelectorAll('form.vform').forEach((form) =>
    form.addEventListener('submit', (e) => {
      const btn = e.submitter;
      if (btn && !btn.name) {
        btn.disabled = true;
        btn.textContent = 'שומרים…';
      }
    })
  );

  // Copy a message to the clipboard.
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    const field = document.querySelector(btn.dataset.copy);
    if (!field) return;
    const label = btn.textContent;
    try {
      await navigator.clipboard.writeText(field.value);
      btn.textContent = 'הועתק';
    } catch {
      field.select();
      btn.textContent = 'סימנו את ההודעה, העתיקו ידנית';
    }
    setTimeout(() => (btn.textContent = label), 2000);
  });

  // Keep the WhatsApp link in step with the message text while it is edited.
  document.querySelectorAll('[data-wa-text]').forEach((field) => {
    const link = document.querySelector(field.dataset.waLink);
    if (!link) return;
    const update = () => {
      link.href = `https://wa.me/${field.dataset.waPhone}?text=${encodeURIComponent(field.value)}`;
    };
    field.addEventListener('input', update);
  });
})();

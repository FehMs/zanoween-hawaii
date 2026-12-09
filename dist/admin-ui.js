(() => {
  const $ = id => document.getElementById(id);
  const icons = {
    dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    chart: '<path d="M4 3v17h17M8 15l4-5 4 2 5-6"/>',
    ticket: '<path d="M4 5h16a1 1 0 0 1 1 1v3a3 3 0 0 0 0 6v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a3 3 0 0 0 0-6V6a1 1 0 0 1 1-1zM14 5v2m0 4v2m0 4v2"/>',
    wallet: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M21 10h-5a2 2 0 0 0 0 4h5M6 5V4"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v2"/>',
    file: '<path d="M6 3h8l4 4v14H6zM13 3v5h5M9 12h6m-6 4h6"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m4 17 4-3 3 2 5-5 5 5"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4m-8 7h2m4 0h2m-8 3h2"/>',
    sidebar: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16M6 8h.01m0 4h.01"/>',
    external: '<path d="M13 4h7v7m0-7-9 9m7 0v7H4V6h7"/>',
    logout: '<path d="M10 4H4v16h6m4-4 4-4-4-4m-5 4h11"/>',
    sparkles: '<path d="M12 2c.5 6 2 8 8 10-6 1-7 4-8 10-1-6-2-9-8-10 6-2 7-4 8-10zM20 2v4m-2-2h4M4 17v4m-2-2h4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
    receipt: '<path d="M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2V3zm4 7h6m-6 4h6"/>',
    refresh: '<path d="M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5"/>',
    upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 15v5h16v-5"/>',
    search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
    'arrow-right': '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    'chevron-right': '<path d="m9 6 6 6-6 6"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    x: '<path d="m6 6 12 12M6 18 18 6"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
    alert: '<path d="m12 3 10 17H2L12 3zm0 6v4m0 3h.01"/>',
    edit: '<path d="m14 6 4 4M4 20l4-1L20 7l-4-4L4 15z"/>',
    trash: '<path d="M4 7h16m-14 0 1 13h10l1-13M9 7V4h6v3m-5 4v5m4-5v5"/>',
    eye: '<path d="M2 12s3-6 10-6 10 6 10 6-3 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
    up: '<path d="M12 20V4m-6 6 6-6 6 6"/>',
    down: '<path d="M12 4v16m-6-6 6 6 6-6"/>'
  };

  function icon(name) {
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      (icons[name] || '') + '</svg>';
  }

  function paintIcons(root = document) {
    for (const item of root.querySelectorAll('[data-icon]')) item.innerHTML = icon(item.dataset.icon);
  }

  function element(tag, className, label) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (label !== undefined) node.textContent = label;
    return node;
  }

  function badge(label, tone = 'neutral') {
    return element('span', 'badge ' + tone, label);
  }

  function empty(symbol, title, description) {
    const container = element('div', 'empty-state');
    const graphic = element('span', 'metric-icon purple');
    graphic.innerHTML = icon(symbol);
    container.append(graphic, element('h3', '', title), element('p', '', description));
    return container;
  }

  function button(label, className, onClick, symbol) {
    const control = element('button', className || '');
    control.type = 'button';
    if (symbol) {
      const graphic = element('i');
      graphic.innerHTML = icon(symbol);
      control.append(graphic);
    }
    control.append(document.createTextNode(label));
    control.addEventListener('click', onClick);
    return control;
  }

  function progress(value, max, label) {
    const bar = element('progress');
    bar.max = Math.max(1, max);
    bar.value = value;
    bar.setAttribute('aria-label', label);
    return bar;
  }

  function dialog(title, body, wide = false) {
    const panel = $('admin-dialog');
    $('dialog-notice').hidden = true;
    $('dialog-title').textContent = title;
    $('dialog-body').replaceChildren(body);
    panel.classList.toggle('wide-dialog', wide);
    paintIcons(body);
    if (!panel.open) panel.showModal();
    body.querySelector('input:not([type="hidden"])')?.focus();
    return panel;
  }

  function confirm(title, message, label = 'Confirmar', destructive = false) {
    const panel = $('confirm-dialog');
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    $('confirm-button').textContent = label;
    $('confirm-button').classList.toggle('danger', destructive);
    panel.returnValue = 'cancel';
    return new Promise(resolve => {
      panel.addEventListener('close', () => resolve(panel.returnValue === 'accept'), { once: true });
      panel.showModal();
    });
  }

  const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const number = new Intl.NumberFormat('pt-BR');
  const time = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
  const currency = cents => money.format(Number(cents) / 100);
  const dateTime = date => date ? time.format(new Date(date)) : '—';
  const ticketType = gender => ({ mulher: 'Feminino', homem: 'Masculino' })[gender] || '—';

  $('dialog-close').addEventListener('click', () => $('admin-dialog').close());
  $('admin-dialog').addEventListener('close', () => $('dialog-body').replaceChildren());
  paintIcons();
  window.zanoweenUI = { $, icon, paintIcons, element, badge, empty, button, progress, dialog, confirm, currency, dateTime, number, ticketType };
})();

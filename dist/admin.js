(() => {
  const ui = window.zanoweenUI;
  const { $, element, badge, empty, button, progress, dialog, confirm, currency, number } = ui;
  const pages = new Map([
    ['/admin', 'Dashboard'],
    ['/admin/financeiro', 'Financeiro'],
    ['/admin/lotes', 'Lotes e ingressos'],
    ['/admin/pagamentos', 'Pagamentos'],
    ['/admin/parceiros', 'Parceiros'],
    ['/admin/conteudo', 'Conteúdo do site'],
    ['/admin/fotos', 'Galeria de fotos']
  ]);
  const pageSections = [...document.querySelectorAll('[data-page]')];
  const navLinks = [...$('admin-nav').querySelectorAll('[data-route]')];
  const mobile = matchMedia('(max-width: 850px)');
  const scrollPositions = new Map();
  const contentForm = $('content-form');
  const dialogPanel = $('admin-dialog');
  let route;
  let snapshot;
  let noticeTimer;
  let generation = 0;
  let snapshotRequest = 0;

  function notice(message, error = false) {
    clearTimeout(noticeTimer);
    const status = $('notice');
    const inline = $('dialog-notice');
    inline.hidden = !dialogPanel.open || !message || !error;
    inline.textContent = inline.hidden ? '' : message;
    status.textContent = message;
    status.hidden = !message || !inline.hidden;
    status.classList.toggle('error', error);
    if (message && !error) noticeTimer = setTimeout(() => { status.hidden = true; }, 5600);
  }

  function hideSession() {
    generation++;
    snapshot = undefined;
    $('boot').hidden = false;
    $('dashboard').hidden = true;
    $('loading').hidden = true;
    $('retry').hidden = true;
    $('login-panel').hidden = false;
    $('account').open = false;
    window.zanoweenFinance.hide();
    window.zanoweenReporting.clear();
    window.zanoweenGallery.clear();
    if ($('confirm-dialog').open) $('confirm-dialog').close('cancel');
    if (dialogPanel.open) dialogPanel.close();
    updateNavigation(false);
  }

  async function api(data, url = '/api/admin') {
    let response;
    try {
      response = await fetch(url, {
        method: data ? 'POST' : 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: data ? { 'Content-Type': 'application/json' } : {},
        body: data ? JSON.stringify(data) : undefined,
        signal: AbortSignal.timeout(20000)
      });
    } catch {
      throw new Error('Confira sua conexão e tente novamente.');
    }
    if (response.status === 401 && data?.action !== 'login') hideSession();
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || 'Não foi possível concluir a operação.');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  async function action(control, task) {
    control.disabled = true;
    notice('');
    try {
      await task();
    } catch (error) {
      notice(error.message || 'Não foi possível concluir a operação.', true);
    } finally {
      control.disabled = false;
    }
  }

  function updateNavigation(open) {
    const shell = $('dashboard');
    shell.classList.toggle('mobile-open', mobile.matches && open);
    $('nav-scrim').hidden = !(mobile.matches && open);
    shell.querySelector('.workspace').inert = mobile.matches && open;
    $('sidebar').inert = mobile.matches && !open;
    $('toggle-nav').setAttribute('aria-expanded', String(mobile.matches ? open : !shell.classList.contains('collapsed')));
  }

  function closeNavigation(restoreFocus = false) {
    if (!mobile.matches || !$('dashboard').classList.contains('mobile-open')) return;
    updateNavigation(false);
    if (restoreFocus) $('toggle-nav').focus();
  }

  function currentPath() {
    const path = location.pathname.replace(/\/$/, '');
    const hashPath = '/admin/' + location.hash.slice(1);
    if (path === '/admin' && pages.has(hashPath)) return hashPath;
    return pages.has(path) ? path : '/admin';
  }

  function navigate(next, mode) {
    const previous = route;
    if (previous && previous !== next) scrollPositions.set(previous, window.scrollY);
    if (mode === 'push' && next !== previous) history.pushState(null, '', next);
    if (mode === 'replace' && location.pathname !== next) history.replaceState(null, '', next);
    route = next;
    document.title = pages.get(next) + ' · Zanoween Admin';
    $('current-page').textContent = pages.get(next);
    $('account').open = false;
    closeNavigation();
    for (const section of pageSections) {
      section.hidden = section.dataset.page !== next;
      if (!section.hidden && previous && previous !== next) section.querySelector('h1').focus({ preventScroll: true });
    }
    for (const link of navLinks) {
      if (link.getAttribute('href') === next) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (previous !== next) window.scrollTo(0, scrollPositions.get(next) || 0);
    if (next === '/admin') window.zanoweenReporting.ensureOverview();
    if (next === '/admin/pagamentos') window.zanoweenReporting.ensurePayments();
  }

  function lotDetails(lot) {
    const capacity = Number(lot.capacity || 0);
    const paid = Number(lot.paid);
    const pending = Number(lot.pending);
    const female = lot.products.find(product => product.gender === 'mulher');
    const male = lot.products.find(product => product.gender === 'homem');
    const enabled = lot.products.some(product => product.sales_enabled);
    return {
      id: Number(lot.lot), capacity, paid, pending, remaining: Math.max(0, capacity - paid - pending),
      enabled, femalePrice: Number(female?.price_cents || 0), malePrice: Number(male?.price_cents || 0)
    };
  }

  function lotStatus(lot) {
    if (!lot.enabled) return badge('Pausado');
    return lot.remaining ? badge('Liberado', 'accent') : badge('Esgotado', 'warning-tone');
  }

  function renderOverview(lots) {
    const paid = lots.reduce((total, lot) => total + lot.paid, 0);
    const pending = lots.reduce((total, lot) => total + lot.pending, 0);
    const capacity = lots.reduce((total, lot) => total + lot.capacity, 0);
    $('total-paid').textContent = number.format(paid);
    $('total-pending').textContent = number.format(pending);
    $('total-revenue').textContent = currency(snapshot.lots.reduce((total, lot) => total + Number(lot.revenue), 0));
    $('total-available').textContent = number.format(lots.reduce((total, lot) => total + lot.remaining, 0));
    const active = lots.filter(lot => lot.enabled);
    $('active-lots').textContent = active.length
      ? 'Em venda: ' + active.map(lot => lot.id + 'º lote').join(', ')
      : 'Nenhum lote liberado';
    $('capacity-caption').textContent = number.format(paid) + ' / ' + number.format(capacity);
    $('capacity-progress').max = Math.max(1, capacity);
    $('capacity-progress').value = paid;

    const items = lots.map(lot => {
      const row = element('div', 'lot-summary-row');
      const heading = element('div', 'lot-summary-heading');
      heading.append(element('strong', '', lot.id + 'º lote'), lotStatus(lot));
      const counts = element('div', 'lot-summary-counts');
      counts.append(element('span', '', number.format(lot.paid) + ' vendidos'), element('span', '', number.format(lot.remaining) + ' livres'));
      row.append(heading, progress(lot.paid, lot.capacity, 'Vendas do ' + lot.id + 'º lote'), counts);
      return row;
    });
    $('overview-lots').replaceChildren(...items);
  }

  function changeLot(lot, changes, control, panel) {
    return action(control, async () => {
      const enabled = changes.enabled ?? lot.enabled;
      if (!await confirm(
        panel ? 'Salvar alterações no lote?' : (enabled ? 'Liberar vendas?' : 'Pausar vendas?'),
        panel ? 'Alterações de preço e disponibilidade valem para novas compras. Pedidos já iniciados mantêm o valor original.'
          : (enabled ? 'O ' + lot.id + 'º lote ficará disponível para novas compras quando o checkout estiver ativo.'
            : 'O ' + lot.id + 'º lote deixará de aceitar novas compras. As reservas existentes continuam registradas.'),
        panel ? 'Salvar lote' : (enabled ? 'Liberar lote' : 'Pausar lote')
      )) return;
      const current = snapshot?.lots.map(lotDetails).find(item => item.id === lot.id);
      if (!current) return;
      await api({
        action: 'saveLot', lot: lot.id,
        capacity: changes.capacity ?? current.capacity,
        femalePrice: changes.femalePrice ?? current.femalePrice,
        malePrice: changes.malePrice ?? current.malePrice,
        enabled
      });
      panel?.close();
      await refreshAfterSave(lot.id + 'º lote atualizado.');
      document.getElementById('lot-title-' + lot.id)?.focus({ preventScroll: true });
    });
  }

  function editLot(lot) {
    const form = element('form', 'stack');
    form.innerHTML = `
      <label>Quantidade total<input name="capacity" type="number" min="${Math.max(1, lot.paid + lot.pending)}" max="100000" step="1" required></label>
      <div class="content-grid compact"><label>Feminino (R$)<input name="femalePrice" type="number" min="0.01" max="100000" step="0.01" required></label><label>Masculino (R$)<input name="malePrice" type="number" min="0.01" max="100000" step="0.01" required></label></div>
      <p class="help">O total precisa comportar todos os ingressos já pagos e reservados.</p>
      <label class="check-field"><input type="checkbox" name="enabled"> Liberar novas vendas</label>
      <div class="form-actions"><button type="submit">Revisar alterações</button></div>`;
    form.elements.capacity.value = lot.capacity || '';
    form.elements.femalePrice.value = (lot.femalePrice / 100).toFixed(2);
    form.elements.malePrice.value = (lot.malePrice / 100).toFixed(2);
    form.elements.enabled.checked = lot.enabled;
    const panel = dialog('Editar ' + lot.id + 'º lote', form);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const fields = form.elements;
      changeLot(lot, {
        capacity: fields.capacity.valueAsNumber,
        femalePrice: Math.round(fields.femalePrice.valueAsNumber * 100),
        malePrice: Math.round(fields.malePrice.valueAsNumber * 100),
        enabled: fields.enabled.checked
      }, event.submitter, panel);
    });
  }

  function definitionList(entries, className = '') {
    const list = element('dl', 'definition-list ' + className);
    for (const [label, value] of entries) {
      const item = element('div');
      item.append(element('dt', '', label), element('dd', '', value));
      list.append(item);
    }
    return list;
  }

  function renderLots(lots) {
    $('lot-list').replaceChildren(...lots.map(lot => {
      const card = element('article', 'panel lot-card' + (lot.enabled ? ' active-lot' : ''));
      const title = element('div', 'section-heading');
      const heading = element('h2', '', lot.id + 'º lote');
      heading.id = 'lot-title-' + lot.id;
      heading.tabIndex = -1;
      title.append(heading, lotStatus(lot));
      const counts = definitionList([
        ['Total', number.format(lot.capacity)], ['Vendidos', number.format(lot.paid)],
        ['Livres', number.format(lot.remaining)], ['Pendentes', number.format(lot.pending)]
      ], 'lot-counts');
      const prices = definitionList([['Feminino', currency(lot.femalePrice)], ['Masculino', currency(lot.malePrice)]], 'lot-prices');
      const actions = element('div', 'form-actions');
      const change = button(lot.enabled ? 'Pausar lote' : 'Liberar lote', 'secondary', event => {
        changeLot(lot, { enabled: !lot.enabled }, event.currentTarget);
      });
      change.disabled = !lot.capacity;
      actions.append(change, button('Editar lote', '', () => editLot(lot), 'edit'));
      card.append(title, counts, progress(lot.paid, lot.capacity, 'Vendas do ' + lot.id + 'º lote'), prices, actions);
      return card;
    }));
  }

  function editPartner(partner) {
    const form = element('form', 'stack');
    form.innerHTML = `
      <label>Nome do parceiro<input name="name" minlength="2" maxlength="120" placeholder="Nome do divulgador" required></label>
      <label>Código de divulgação<input name="code" minlength="3" maxlength="32" pattern="(?:[A-Za-z0-9_]|-){3,32}" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="MARIA10" required><small>De 3 a 32 letras, números, hífen ou sublinhado.</small></label>
      <label class="check-field"><input type="checkbox" name="active" checked> Código ativo</label>
      <div class="form-actions"><button type="submit">${partner ? 'Salvar parceiro' : 'Cadastrar parceiro'}</button></div>`;
    if (partner) {
      form.elements.name.value = partner.name;
      form.elements.code.value = partner.code;
      form.elements.code.readOnly = true;
      form.elements.active.checked = partner.active;
    }
    const panel = dialog(partner ? 'Editar parceiro' : 'Adicionar parceiro', form);
    form.addEventListener('submit', event => {
      event.preventDefault();
      action(event.submitter, async () => {
        const code = form.elements.code.value.trim().toUpperCase();
        if (!partner && snapshot.partners.some(item => item.code === code)) {
          throw new Error('Este código já existe. Edite o parceiro na lista.');
        }
        await api({ action: 'savePartner', code, name: form.elements.name.value, active: form.elements.active.checked });
        panel.close();
        await refreshAfterSave(partner ? 'Parceiro atualizado.' : 'Parceiro cadastrado. Compartilhe o código com o divulgador.');
      });
    });
  }

  function renderPartners(partners) {
    const root = $('partner-list');
    if (!partners.length) {
      root.replaceChildren(empty('users', 'Nenhum parceiro cadastrado', 'Adicione um parceiro para acompanhar as compras feitas com seu código.'));
      return;
    }
    const table = element('table');
    table.innerHTML = '<thead><tr><th scope="col">Parceiro</th><th scope="col">Código</th><th scope="col">Status</th><th scope="col">Vendas</th><th scope="col">Reservas</th><th scope="col">Receita</th><th scope="col"><span class="sr-only">Ações</span></th></tr></thead>';
    const body = element('tbody');
    for (const partner of partners) {
      const row = element('tr');
      const code = element('td');
      code.append(element('code', 'partner-code', partner.code));
      const status = element('td');
      status.append(partner.active ? badge('Ativo', 'success') : badge('Pausado'));
      const edit = element('td');
      const editButton = button('Editar', 'secondary small-button', () => editPartner(partner), 'edit');
      editButton.setAttribute('aria-label', 'Editar parceiro ' + partner.name);
      edit.append(editButton);
      row.append(element('td', 'table-name', partner.name), code, status, element('td', '', partner.paid),
        element('td', '', partner.pending), element('td', '', currency(partner.revenue)), edit);
      body.append(row);
    }
    table.append(body);
    const scroll = element('div', 'table-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', 'Lista de parceiros');
    scroll.append(table);
    root.replaceChildren(scroll);
  }

  async function load(fillContent = true) {
    const request = ++snapshotRequest;
    const session = generation;
    const result = await api();
    if (session !== generation || request !== snapshotRequest) return;
    snapshot = result;
    snapshot.partners ||= [];
    const lots = snapshot.lots.map(lotDetails);
    renderOverview(lots);
    renderLots(lots);
    renderPartners(snapshot.partners);
    window.zanoweenGallery.render(snapshot.content.gallery || []);
    if (fillContent) {
      for (const [key, value] of Object.entries(snapshot.content)) {
        if (contentForm.elements[key]) contentForm.elements[key].value = value;
      }
    }
    if (snapshot.content.eventDate) {
      const date = new Date(snapshot.content.eventDate + 'T00:00:00Z');
      $('sidebar-date').textContent = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' }).format(date);
      $('hero-date').textContent = 'Hawaii Edition · ' +
        new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date);
    }
    $('checkout-warning').hidden = snapshot.checkoutReady;
    const wasHidden = $('dashboard').hidden;
    $('boot').hidden = true;
    $('dashboard').hidden = false;
    if (wasHidden) navigate(currentPath(), 'replace');
  }

  async function refreshAfterSave(message, fillContent = false) {
    try {
      await load(fillContent);
      notice(message);
    } catch (error) {
      notice(message + ' Falha ao atualizar a tela. ' + error.message, true);
    }
  }

  async function start() {
    $('loading').hidden = false;
    $('retry').hidden = true;
    try {
      await load();
    } catch (error) {
      if (error.status !== 401) {
        $('loading').hidden = true;
        $('retry').hidden = false;
        notice(error.message, true);
      }
    }
  }

  let collapsed = false;
  try { collapsed = localStorage.getItem('zanoween-admin-collapsed') === 'true'; } catch {}
  $('dashboard').classList.toggle('collapsed', collapsed);
  updateNavigation(false);
  mobile.addEventListener('change', () => updateNavigation(false));

  $('toggle-nav').addEventListener('click', () => {
    if (mobile.matches) {
      updateNavigation(true);
      $('close-nav').focus();
    } else {
      const value = $('dashboard').classList.toggle('collapsed');
      updateNavigation(false);
      try { localStorage.setItem('zanoween-admin-collapsed', String(value)); } catch {}
    }
  });
  $('nav-scrim').addEventListener('click', () => closeNavigation(true));
  $('close-nav').addEventListener('click', () => closeNavigation(true));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    closeNavigation(true);
    if ($('account').open) {
      $('account').open = false;
      $('account').querySelector('summary').focus();
    }
  });
  document.addEventListener('click', event => {
    if (!$('account').contains(event.target)) $('account').open = false;
    const link = event.target.closest('a[data-route]');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    navigate(link.getAttribute('href'), 'push');
  });
  window.addEventListener('popstate', () => {
    if (!$('dashboard').hidden) navigate(currentPath(), 'replace');
  });

  $('login-form').addEventListener('submit', event => {
    event.preventDefault();
    action(event.submitter, async () => {
      await api({ action: 'login', password: $('password').value });
      $('password').value = '';
      await start();
      if (!$('dashboard').hidden) $('main-content').focus();
    });
  });
  for (const id of ['logout', 'account-logout']) {
    $(id).addEventListener('click', () => action($(id), async () => {
      await api({ action: 'logout' });
      hideSession();
      $('password').focus();
      notice('Sessão encerrada.');
    }));
  }
  $('retry').addEventListener('click', start);
  $('refresh').addEventListener('click', () => action($('refresh'), async () => {
    await load(false);
    await window.zanoweenReporting.refreshOverview();
    notice('Resumo atualizado.');
  }));
  $('partner-add').addEventListener('click', () => editPartner());
  contentForm.addEventListener('invalid', event => {
    const group = event.target.closest('details');
    if (group) group.open = true;
  }, true);
  contentForm.addEventListener('submit', event => {
    event.preventDefault();
    action(event.submitter, async () => {
      await api({ action: 'saveContent', content: Object.fromEntries(new FormData(contentForm)) });
      await refreshAfterSave('Conteúdo salvo.', true);
    });
  });

  window.zanoweenAdmin = { api, action, notice, load, refreshAfterSave, definitionList };
  start();
})();

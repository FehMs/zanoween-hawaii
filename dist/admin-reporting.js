(() => {
  const ui = window.zanoweenUI;
  const { $, element, badge, button, empty, icon, progress, currency, dateTime, ticketType, number, dialog, confirm } = ui;
  const filters = $('payment-filters');
  const statusLabels = {
    paid: ['Confirmado', 'success'], pending: ['Pendente', 'warning-tone'],
    expired: ['Expirado', 'neutral'], cancelled: ['Cancelado', 'error-tone'], refunded: ['Estornado', 'purple-tone']
  };
  const admin = () => window.zanoweenAdmin;
  const placeholder = () => element('span', 'skeleton');
  let paymentsPage = 0;
  let paymentFilters = new URLSearchParams();
  let paymentsLoaded = false;
  let paymentRequest = 0;
  let overviewRequest = 0;
  let overviewLoading = false;
  let overview;
  let chartMetric = 'sales';

  function paymentStatus(status) {
    return badge(...(statusLabels[status] || ['Indisponível', 'neutral']));
  }

  async function refreshPaymentTotals(message) {
    await admin().refreshAfterSave(message);
    await Promise.all([window.zanoweenReporting.refreshOverview(), window.zanoweenFinance.load()]);
  }

  function openParticipant(payment) {
    const form = $('participant-form-template').content.firstElementChild.cloneNode(true);
    const fields = form.elements;
    const id = payment?.id || crypto.randomUUID();
    if (payment) {
      fields.fullName.value = payment.full_name;
      fields.email.value = payment.email || '';
      fields.phone.value = payment.phone || '';
      fields.lot.value = payment.ticket_products.lot;
      fields.gender.value = payment.ticket_products.gender;
      fields.amount.value = (payment.price_cents / 100).toFixed(2).replace('.', ',');
      fields.partnerCode.value = payment.partner_code || '';
      fields.payment.value = payment.status;
      fields.rgAcknowledged.checked = Boolean(payment.rg_acknowledged_at);
      fields.isTest.checked = payment.is_test;
    }

    const submit = form.querySelector('button[type="submit"]');
    const panel = dialog(payment ? 'Editar participante' : 'Adicionar participante', form);
    const close = $('dialog-close');
    const cancel = event => { if (submit.disabled) event.preventDefault(); };
    panel.addEventListener('cancel', cancel);
    panel.addEventListener('close', () => panel.removeEventListener('cancel', cancel), { once: true });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (submit.disabled) return;
      const amount = fields.amount.value.trim();
      if (amount && !/^\d{1,6}(?:[,.]\d{1,2})?$/.test(amount)) {
        admin().notice('Informe o valor em reais, sem separador de milhar.', true);
        fields.amount.focus();
        return;
      }
      const [reais, centavos = ''] = amount.split(/[,.]/);
      const isTest = fields.isTest.checked;
      const data = {
        action: 'saveParticipant', id, revision: payment?.updated_at,
        fullName: fields.fullName.value, email: fields.email.value, phone: fields.phone.value,
        lot: Number(fields.lot.value), gender: fields.gender.value,
        priceCents: amount ? Number(reais) * 100 + Number(centavos.padEnd(2, '0')) : null,
        partnerCode: fields.partnerCode.value, status: fields.payment.value,
        isTest, rgAcknowledged: fields.rgAcknowledged.checked
      };
      return admin().action(submit, async () => {
        close.disabled = true;
        form.inert = true;
        try {
          await admin().api(data);
        } finally {
          close.disabled = false;
          form.inert = false;
        }
        panel.close();
        filters.reset();
        filters.elements.record.value = isTest ? 'test' : 'real';
        await applyFilters();
        await refreshPaymentTotals(payment ? 'Cadastro atualizado.' : 'Participante adicionado.');
      });
    });
  }

  function renderPayments(data) {
    const rows = data.payments.map(payment => {
      const row = element('tr');
      const buyer = element('td', 'table-name', payment.full_name);
      const lot = payment.ticket_products?.lot ? payment.ticket_products.lot + 'º lote' : '—';
      const type = ticketType(payment.ticket_products?.gender);
      const manual = payment.payment_provider === 'manual';
      const status = element('td');
      const labels = element('div', 'payment-badges');
      labels.append(paymentStatus(payment.status));
      if (manual) labels.append(badge('Manual'));
      if (payment.is_test) labels.append(badge('Teste', 'purple-tone'));
      status.append(labels);
      const action = element('td');
      const detail = button('Detalhes', 'secondary small-button', () => {
        const body = element('div', 'stack');
        body.append(labels.cloneNode(true), admin().definitionList([
          ['Comprador', payment.full_name], ['E-mail', payment.email || '—'], ['Telefone', payment.phone || '—'],
          ['Ingresso', type], ['Lote', lot], ['Valor do pedido', currency(payment.price_cents)],
          ['Data da compra', dateTime(payment.created_at)], ['Pagamento confirmado em', dateTime(payment.paid_at)],
          ['Código do parceiro', payment.partner_code || '—'], ['Ciência sobre RG', dateTime(payment.rg_acknowledged_at)]
        ], 'detail-list'));
        if (manual) body.append(button('Editar participante', 'secondary', () => openParticipant(payment), 'edit'));
        if (payment.payment_provider === 'mercado_pago' && payment.status === 'paid' && !payment.is_test) {
          const refund = button('Registrar estorno', 'secondary', () => admin().action(refund, async () => {
            const accepted = await confirm('Registrar estorno',
              'Após fazer o estorno no Mercado Pago, confirme para atualizar o painel. Com o estorno confirmado, o valor sai da receita e o ingresso é invalidado.',
              'Conferir estorno');
            if (!accepted) return;
            await admin().api({ action: 'syncRefund', id: payment.id });
            if (panel.open && body.isConnected) panel.close();
            await loadPayments(paymentsPage);
            await refreshPaymentTotals('Estorno registrado.');
          }));
          body.append(refund);
        }
        const panel = dialog('Detalhes do pagamento', body);
      }, 'eye');
      detail.setAttribute('aria-label', 'Detalhes do pagamento de ' + payment.full_name);
      action.append(detail);
      row.append(buyer, element('td', '', type), element('td', '', lot), element('td', 'table-amount', currency(payment.price_cents)),
        element('td', '', dateTime(payment.created_at)), status, element('td', '', payment.partner_code || '—'), action);
      return row;
    });
    $('payment-rows').replaceChildren(...rows);
    const hasRows = rows.length > 0;
    $('payment-empty').hidden = hasRows;
    $('payment-table').hidden = !hasRows;
    $('payment-pagination').hidden = !hasRows;
    $('payment-page').textContent = 'Página ' + (data.page + 1) + ' · ' + rows.length + (rows.length === 1 ? ' pedido' : ' pedidos');
    $('payment-prev').disabled = data.page === 0;
    $('payment-next').disabled = !data.hasMore;
    const defaults = { q: '', status: '', lot: '', sort: 'newest', record: 'real' };
    $('payment-clear').hidden = !Object.entries(defaults).some(([key, value]) =>
      (paymentFilters.get(key) || value) !== value);
    paymentsPage = data.page;
    paymentsLoaded = true;
  }

  async function loadPayments(page = 0) {
    const request = ++paymentRequest;
    const loading = $('payment-loading');
    const params = new URLSearchParams(paymentFilters);
    params.set('view', 'payments');
    params.set('page', String(page));
    loading.hidden = false;
    $('payment-table').setAttribute('aria-busy', 'true');
    try {
      const data = await admin().api(null, '/api/admin?' + params);
      if (request !== paymentRequest) return;
      if (data.page > 0 && !data.payments.length) {
        await loadPayments(data.page - 1);
        return;
      }
      renderPayments(data);
      admin().notice('');
    } catch (error) {
      if (request === paymentRequest) admin().notice(error.message, true);
    } finally {
      if (request === paymentRequest) {
        loading.hidden = true;
        $('payment-table').setAttribute('aria-busy', 'false');
      }
    }
  }

  function applyFilters() {
    paymentFilters = new URLSearchParams(new FormData(filters));
    $('payment-empty').hidden = true;
    $('payment-table').hidden = true;
    $('payment-pagination').hidden = true;
    $('payment-rows').replaceChildren();
    paymentsLoaded = false;
    paymentsPage = 0;
    return loadPayments();
  }

  filters.addEventListener('submit', event => {
    event.preventDefault();
    return applyFilters();
  });
  for (const field of filters.querySelectorAll('select')) field.addEventListener('change', applyFilters);
  $('payment-clear').addEventListener('click', () => {
    filters.reset();
    applyFilters();
  });
  $('payments-refresh').addEventListener('click', () => loadPayments(paymentsPage));
  $('participant-add').addEventListener('click', () => openParticipant());
  $('payment-prev').addEventListener('click', () => loadPayments(paymentsPage - 1));
  $('payment-next').addEventListener('click', () => loadPayments(paymentsPage + 1));

  function svgNode(tag, attributes = {}, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const shortDate = date => date.slice(8, 10) + '/' + date.slice(5, 7);
  function renderChart(sales) {
    const root = $('sales-chart');
    const count = sales.reduce((total, day) => total + day.count, 0);
    let revenue = 0;
    const values = sales.map(day => {
      revenue += day.revenue;
      return chartMetric === 'sales' ? day.count : revenue;
    });
    const format = chartMetric === 'sales' ? value => number.format(value) : currency;
    $('chart-total').textContent = chartMetric === 'sales' ? number.format(count) + (count === 1 ? ' ingresso' : ' ingressos') : currency(revenue);
    if (!count) {
      root.replaceChildren(empty('chart', 'Sem vendas no período', 'Os pagamentos confirmados nesse período aparecerão no gráfico.'));
      return;
    }

    const graphic = element('div', 'chart-graphic');
    const width = 720, height = 218, left = chartMetric === 'sales' ? 45 : 122, right = width - 23;
    const top = 14, bottom = height - 36;
    const ceiling = Math.max(3, Math.ceil(Math.max(...values) / 3) * 3);
    const dx = (right - left) / (values.length - 1);
    const points = values.map((value, index) => [left + index * dx, bottom - value / ceiling * (bottom - top)]);
    const svg = svgNode('svg', { viewBox: '0 0 ' + width + ' ' + height, 'aria-hidden': 'true' });
    const gradient = svgNode('linearGradient', { id: 'sales-fill', x1: 0, x2: 0, y1: 0, y2: 1 });
    gradient.append(svgNode('stop', { offset: 0, 'stop-color': '#ff7b44', 'stop-opacity': '.27' }),
      svgNode('stop', { offset: 1, 'stop-color': '#ffbe9a', 'stop-opacity': '.03' }));
    const defs = svgNode('defs');
    defs.append(gradient);
    svg.append(defs);
    for (let step = 0; step <= 3; step++) {
      const y = bottom - step / 3 * (bottom - top);
      svg.append(svgNode('line', { x1: left, x2: right, y1: y, y2: y, class: 'chart-gridline' }),
        svgNode('text', { x: left - 12, y: y + 5, 'text-anchor': 'end' }, format(ceiling * step / 3)));
    }
    const ticks = [0, 1, 2, 3, 4].map(index => Math.round(index / 4 * (sales.length - 1)));
    for (const index of ticks) {
      svg.append(svgNode('text', { x: points[index][0], y: bottom + 27, 'text-anchor': 'middle' }, shortDate(sales[index].date)));
    }
    const line = points.map((point, index) => (index === 0 ? 'M' : 'L') + point.join(' ')).join(' ');
    svg.append(svgNode('path', { d: line + ' L' + right + ' ' + bottom + ' H' + left + ' Z', fill: 'url(#sales-fill)' }),
      svgNode('path', { d: line, class: 'chart-line', fill: 'none', 'vector-effect': 'non-scaling-stroke' }));
    const dot = svgNode('circle', { r: 4.5, class: 'chart-dot', visibility: 'hidden' });
    svg.append(dot);
    const tooltip = element('span', 'chart-tooltip');
    tooltip.hidden = true;
    svg.addEventListener('pointermove', event => {
      const rect = svg.getBoundingClientRect();
      const index = Math.max(0, Math.min(points.length - 1, Math.round(((event.clientX - rect.left) * width / rect.width - left) / dx)));
      const [x, y] = points[index];
      dot.setAttribute('cx', x);
      dot.setAttribute('cy', y);
      dot.setAttribute('visibility', 'visible');
      tooltip.textContent = shortDate(sales[index].date) + ' · ' + format(values[index]);
      tooltip.style.left = Math.max(18, Math.min(80, x / width * 100)) + '%';
      tooltip.style.top = Math.max(4, y / height * 100 - 27) + '%';
      tooltip.hidden = false;
    });
    svg.addEventListener('pointerleave', () => {
      dot.setAttribute('visibility', 'hidden');
      tooltip.hidden = true;
    });
    graphic.append(svg, tooltip);
    const data = element('details', 'chart-data');
    data.append(element('summary', '', 'Ver dados do gráfico'));
    const days = element('dl', 'chart-values');
    for (let index = 0; index < sales.length; index++) {
      const row = element('div');
      row.append(element('dt', '', shortDate(sales[index].date)), element('dd', '', format(values[index])));
      days.append(row);
    }
    data.append(days);
    root.replaceChildren(graphic, data);
  }

  function renderActivity(recent) {
    const root = $('recent-activity');
    if (!recent.length) {
      root.replaceChildren(empty('clock', 'Sem atividade recente', 'Confirmações de pagamento e reservas aparecerão aqui.'));
      return;
    }
    const list = element('ul', 'activity-list');
    for (const activity of recent) {
      const item = element('li');
      const paid = activity.status === 'paid';
      const symbol = element('span', 'metric-icon ' + (paid ? 'green' : 'amber'));
      symbol.innerHTML = icon(paid ? 'check' : 'clock');
      const text = element('span', 'activity-text');
      const product = activity.product ? activity.product.lot + 'º lote · ' + ticketType(activity.product.gender) : 'Ingresso';
      text.append(element('strong', '', paid ? 'Pagamento confirmado' : 'Reserva pendente'),
        element('small', '', product + (activity.partner ? ' · ' + activity.partner : '')));
      item.append(symbol, text, element('time', '', dateTime(activity.date)));
      list.append(item);
    }
    root.replaceChildren(list);
  }

  function renderTypes(types) {
    const root = $('ticket-types');
    const entries = Object.entries(types);
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    if (!total) {
      root.replaceChildren(empty('layers', 'Sem ingressos vendidos', 'A distribuição aparece quando houver vendas no período.'));
      return;
    }
    root.replaceChildren(...entries.map(([type, count]) => {
      const item = element('div', 'type-row');
      const heading = element('div', 'lot-summary-heading');
      const label = ticketType(type);
      heading.append(element('strong', '', label), element('small', '', number.format(count) + ' / ' + number.format(total)));
      item.append(heading, progress(count, total, 'Ingressos ' + label.toLowerCase()));
      return item;
    }));
  }

  async function loadOverview() {
    const request = ++overviewRequest;
    overviewLoading = true;
    overview = undefined;
    $('chart-total').textContent = '—';
    for (const id of ['sales-chart', 'ticket-types', 'recent-activity']) $(id).replaceChildren(placeholder());
    try {
      const data = await admin().api(null, '/api/admin?view=overview&days=' + $('sales-period').value);
      if (request !== overviewRequest) return;
      overview = data;
      renderChart(overview.sales);
      renderTypes(overview.types);
      renderActivity(overview.recent);
    } catch (error) {
      if (request !== overviewRequest) return;
      const state = empty('alert', 'Não foi possível carregar as vendas', error.message);
      state.append(button('Tentar novamente', 'secondary', loadOverview, 'refresh'));
      $('sales-chart').replaceChildren(state);
      for (const id of ['ticket-types', 'recent-activity']) $(id).replaceChildren(element('p', 'help', 'Dados temporariamente indisponíveis.'));
    } finally {
      if (request === overviewRequest) overviewLoading = false;
    }
  }

  function chooseMetric(metric) {
    chartMetric = metric;
    $('chart-sales').setAttribute('aria-pressed', String(metric === 'sales'));
    $('chart-revenue').setAttribute('aria-pressed', String(metric === 'revenue'));
    if (overview) renderChart(overview.sales);
  }

  $('chart-sales').addEventListener('click', () => chooseMetric('sales'));
  $('chart-revenue').addEventListener('click', () => chooseMetric('revenue'));
  $('sales-period').addEventListener('change', loadOverview);

  function clear() {
    paymentRequest++;
    overviewRequest++;
    paymentsLoaded = overviewLoading = false;
    overview = undefined;
    paymentsPage = 0;
    filters.reset();
    paymentFilters = new URLSearchParams();
    for (const id of ['payment-table', 'payment-empty', 'payment-pagination', 'payment-loading']) $(id).hidden = true;
    $('payment-rows').replaceChildren();
    for (const id of ['sales-chart', 'ticket-types', 'recent-activity']) $(id).replaceChildren();
  }

  window.zanoweenReporting = {
    clear,
    ensureOverview() { if (!overview && !overviewLoading) loadOverview(); },
    ensurePayments() { if (!paymentsLoaded) loadPayments(); },
    refreshOverview() { if (overview || overviewLoading) return loadOverview(); }
  };
})();

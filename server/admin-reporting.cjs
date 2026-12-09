'use strict';

const { fail } = require('./checkout-common.cjs');

const statuses = ['pending', 'paid', 'expired', 'cancelled', 'refunded'];
const pageSize = 50;
const sorts = {
  newest: 'created_at.desc,id.desc',
  oldest: 'created_at.asc,id.asc',
  confirmed: 'paid_at.desc.nullslast,id.desc',
  highest: 'price_cents.desc,id.desc',
  lowest: 'price_cents.asc,id.asc'
};
const zone = 'America/Sao_Paulo';
const dayMs = 86400000;
const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' });

function listPage(query) {
  const page = Number(query.get('page') || 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) fail(400, 'Página inválida.');
  return page;
}

async function listPayments(db, query) {
  const page = listPage(query);
  const status = query.get('status') || '';
  const lot = query.get('lot') || '';
  const record = query.get('record') || 'real';
  const sort = query.get('sort') || 'newest';
  const search = (query.get('q') || '').trim().replace(/\*/g, '');
  if ((status && !statuses.includes(status)) || (lot && !['1', '2', '3'].includes(lot)) ||
    !['real', 'test', 'all'].includes(record) || !Object.hasOwn(sorts, sort) || search.length > 120 || /[\x00-\x1f\x7f]/.test(search)) {
    fail(400, 'Confira os filtros dos pagamentos.');
  }

  const product = lot ? 'ticket_products!inner(lot,gender)' : 'ticket_products(lot,gender)';
  const params = new URLSearchParams({
    select: `id,full_name,email,phone,price_cents,status,created_at,updated_at,paid_at,partner_code,payment_provider,is_test,rg_acknowledged_at,${product}`,
    order: sorts[sort],
    limit: String(pageSize + 1),
    offset: String(page * pageSize)
  });
  if (record !== 'all') params.set('is_test', `eq.${record === 'test'}`);
  if (status) params.set('status', `eq.${status}`);
  if (lot) params.set('ticket_products.lot', `eq.${lot}`);
  if (search) {
    const pattern = JSON.stringify(`*${search.replace(/[\\%_]/g, '\\$&')}*`);
    params.set('or', `(full_name.ilike.${pattern},email.ilike.${pattern})`);
  }
  const rows = await db.request(`orders?${params}`);
  return { payments: rows.slice(0, pageSize), hasMore: rows.length > pageSize, page };
}

function periodDates(days, now) {
  if (!['7', '30', '90'].includes(days)) fail(400, 'Período inválido.');
  const end = Date.parse(dayFormat.format(new Date(now)));
  return Array.from({ length: Number(days) + 1 }, (_, index) =>
    new Date(end + (index - Number(days) + 1) * dayMs).toISOString().slice(0, 10));
}

async function* records(db, table, params) {
  const size = 500;
  params.set('limit', String(size));
  for (let offset = 0; ; offset += size) {
    params.set('offset', String(offset));
    const rows = await db.request(`${table}?${params}`);
    yield* rows;
    if (rows.length < size) return;
  }
}

function confirmedOrders(db, first, after, select) {
  const params = new URLSearchParams({
    is_test: 'eq.false',
    status: 'eq.paid',
    select,
    order: 'paid_at.asc,id.asc'
  });
  // Current reporting windows use Brasília calendar days (UTC−03:00).
  params.append('paid_at', `gte.${first}T00:00:00-03:00`);
  params.append('paid_at', `lt.${after}T00:00:00-03:00`);
  return records(db, 'orders', params);
}

async function salesOverview(db, days, now) {
  const dates = periodDates(days, now);
  const after = dates.pop();
  const summary = new Map(dates.map(date => [date, { date, count: 0, revenue: 0 }]));
  const types = { mulher: 0, homem: 0 };
  const select = 'created_at,paid_at,status,partner_code,ticket_products(lot,gender)';
  const [paid, pending] = await Promise.all([
    db.request(`orders?is_test=eq.false&status=eq.paid&select=${select}&order=paid_at.desc,id.desc&limit=5`),
    db.request(`orders?is_test=eq.false&status=eq.pending&select=${select}&order=created_at.desc,id.desc&limit=5`)
  ]);

  for await (const order of confirmedOrders(db, dates[0], after, 'paid_at,price_cents,ticket_products(gender)')) {
    const day = summary.get(dayFormat.format(new Date(order.paid_at)));
    if (!day) continue;
    day.count++;
    day.revenue += Number(order.price_cents);
    const type = order.ticket_products?.gender;
    if (Object.hasOwn(types, type)) types[type]++;
  }

  const recent = [...paid, ...pending].map(({ created_at, paid_at, status, partner_code, ticket_products }) =>
    ({ date: paid_at || created_at, status, partner: partner_code, product: ticket_products }))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 5);
  return { sales: [...summary.values()], types, recent };
}

async function financePeriod(db, days, page, now) {
  const dates = periodDates(days, now);
  const after = dates.pop();
  const params = new URLSearchParams({
    select: 'id,description,category,amount_cents,expense_date',
    order: 'expense_date.desc,created_at.desc,id.asc'
  });
  params.append('expense_date', `gte.${dates[0]}`);
  params.append('expense_date', `lt.${after}`);

  async function sumRevenue() {
    let revenue = 0;
    for await (const order of confirmedOrders(db, dates[0], after, 'price_cents')) revenue += Number(order.price_cents);
    return revenue;
  }

  async function summarizeExpenses() {
    const expenses = [];
    let expenseCount = 0, expenseCents = 0;
    for await (const expense of records(db, 'event_expenses', params)) {
      if (expenseCount >= page * pageSize && expenses.length < pageSize) expenses.push(expense);
      expenseCount++;
      expenseCents += Number(expense.amount_cents);
    }
    return { expenses, expenseCount, expenseCents, hasMore: expenseCount > (page + 1) * pageSize };
  }

  const [revenueCents, result] = await Promise.all([sumRevenue(), summarizeExpenses()]);
  return { ...result, page, revenueCents, profitCents: revenueCents - result.expenseCents };
}

module.exports = { listPayments, salesOverview, financePeriod };

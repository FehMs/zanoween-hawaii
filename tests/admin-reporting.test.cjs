const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAdmin } = require('../server/admin.cjs');

function fixture(request) {
  const env = { ADMIN_PASSWORD: 'a'.repeat(40), APP_URL: 'https://example.com' };
  const calls = [];
  const handler = createAdmin({
    env,
    now: () => Date.parse('2026-12-07T02:59:00Z'),
    db: {
      async request(path) {
        const [table, query] = path.split('?');
        const params = new URLSearchParams(query);
        calls.push({ table, params });
        return request(table, params);
      }
    }
  });
  async function call(url, cookie, body) {
    const response = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      end(value) { this.data = JSON.parse(value); }
    };
    await handler({
      url, method: body ? 'POST' : 'GET', body,
      headers: { cookie, origin: env.APP_URL, 'content-type': 'application/json' }
    }, response);
    return response;
  }
  async function login() {
    const response = await call('/api/admin', '', { action: 'login', password: env.ADMIN_PASSWORD });
    return response.headers['Set-Cookie'].split(';')[0];
  }
  return { calls, call, login };
}

test('payments stay protected and apply status, lot, escaped text, sorting and pagination at the source', async () => {
  const { call, login, calls } = fixture(() => Array.from({ length: 51 }, (_, index) => ({ full_name: 'Pessoa ' + index })));
  const search = new URLSearchParams({ view: 'payments', status: 'pending', lot: '3', page: '2', sort: 'highest', q: 'Nome, ("%_foo") & Cia' });
  assert.equal((await call('/api/admin?' + search)).statusCode, 401);
  assert.equal(calls.length, 0);
  const cookie = await login();
  const result = await call('/api/admin?' + search, cookie);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.data.payments.length, 50);
  assert.equal(result.data.hasMore, true);
  assert.equal(result.data.page, 2);
  const { params } = calls[0];
  assert.equal(params.get('status'), 'eq.pending');
  assert.equal(params.get('ticket_products.lot'), 'eq.3');
  assert.equal(params.get('is_test'), 'eq.false');
  assert.equal(params.get('order'), 'price_cents.desc,id.desc');
  assert.equal(params.get('limit'), '51');
  assert.equal(params.get('offset'), '100');
  assert.match(params.get('select'), /ticket_products!inner/);
  assert.doesNotMatch(params.get('select'), /token|provider_|ip_hash/);
  const pattern = JSON.stringify('*Nome, ("\\%\\_foo") & Cia*');
  assert.equal(params.get('or'), `(full_name.ilike.${pattern},email.ilike.${pattern})`);
  for (const invalid of ['page=-1', 'sort=constructor', 'status=unknown', 'lot=4']) {
    assert.equal((await call('/api/admin?view=payments&' + invalid, cookie)).statusCode, 400);
  }
  assert.equal(calls.length, 1);
});

test('overview summarizes every confirmation page by Brasília date and lists recent activity without buyer data', async () => {
  const paidAt = '2026-12-06T02:50:00Z';
  const { call, login, calls } = fixture((table, params) => {
    if (!params.has('offset')) {
      if (params.get('status') === 'eq.paid') return [{ paid_at: paidAt, status: 'paid', partner_code: 'ALOHA' }];
      return [{ created_at: '2026-12-06T12:00:00Z', status: 'pending' }];
    }
    if (params.get('offset') === '0') {
      return Array.from({ length: 500 }, () => ({ paid_at: paidAt, price_cents: 4500, ticket_products: { gender: 'mulher' } }));
    }
    return [{ paid_at: '2026-12-07T01:00:00Z', price_cents: 5000, ticket_products: { gender: 'homem' } }];
  });
  assert.equal((await call('/api/admin?view=overview&days=7')).statusCode, 401);
  const cookie = await login();
  const result = await call('/api/admin?view=overview&days=7', cookie);
  assert.equal(result.data.sales.length, 7);
  assert.deepEqual(result.data.sales.slice(-2), [
    { date: '2026-12-05', count: 500, revenue: 2250000 },
    { date: '2026-12-06', count: 1, revenue: 5000 }
  ]);
  assert.deepEqual(result.data.types, { mulher: 500, homem: 1 });
  assert.deepEqual(result.data.recent.map(item => item.status), ['pending', 'paid']);
  assert.equal(result.data.recent[1].partner, 'ALOHA');
  for (const { params } of calls) {
    assert.equal(params.get('is_test'), 'eq.false');
    assert.doesNotMatch(params.get('select'), /full_name|email|phone/);
  }
  assert.deepEqual(calls.at(-1).params.getAll('paid_at'), ['gte.2026-11-30T00:00:00-03:00', 'lt.2026-12-07T00:00:00-03:00']);
  assert.equal((await call('/api/admin?view=overview&days=365', cookie)).statusCode, 400);
});

test('financial period totals use confirmation dates and expense dates and remain consistent across pages', async () => {
  const { call, login, calls } = fixture(table => table === 'orders'
    ? [{ price_cents: 12500 }, { price_cents: 4500 }]
    : Array.from({ length: 51 }, (_, index) => ({ description: 'Gasto ' + index, amount_cents: 100 })));
  assert.equal((await call('/api/admin?view=finance&days=7')).statusCode, 401);
  const cookie = await login();
  const result = await call('/api/admin?view=finance&days=7&page=1', cookie);
  assert.equal(result.data.revenueCents, 17000);
  assert.equal(result.data.expenseCents, 5100);
  assert.equal(result.data.expenseCount, 51);
  assert.equal(result.data.profitCents, 11900);
  assert.equal(result.data.hasMore, false);
  assert.deepEqual(result.data.expenses, [{ description: 'Gasto 50', amount_cents: 100 }]);
  assert.deepEqual(calls.find(({ table }) => table === 'event_expenses').params.getAll('expense_date'),
    ['gte.2026-11-30', 'lt.2026-12-07']);
});

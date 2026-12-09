const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createAdmin } = require('../server/admin.cjs');
const { createHandlers } = require('../server/checkout-handlers.cjs');

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.data = JSON.parse(body); }
  };
}

test('only the admin can save manual participants and list test records', async () => {
  const env = { ADMIN_PASSWORD: 'a'.repeat(40), APP_URL: 'https://example.com' };
  const calls = [];
  let error;
  const handler = createAdmin({ env, db: { async request(resource, options) {
    calls.push({ resource, options });
    if (error) throw error;
    return [];
  } } });
  async function call(body, cookie, query = '') {
    const result = response();
    await handler({ method: body ? 'POST' : 'GET', url: '/api/admin' + query, body,
      headers: { 'content-type': 'application/json', cookie, origin: env.APP_URL } }, result);
    return result;
  }
  const data = {
    action: 'saveParticipant', id: randomUUID(), fullName: ' Pessoa Teste ', email: ' Teste@Example.com ', phone: '(11) 90000-0000',
    lot: 2, gender: 'mulher', priceCents: 4010, partnerCode: ' aloha ', paid: true, isTest: true, rgAcknowledged: false
  };
  assert.equal((await call(data)).statusCode, 401);
  assert.equal((await call(null, '', '?view=payments&record=test')).statusCode, 401);
  assert.equal(calls.length, 0);
  const login = await call({ action: 'login', password: env.ADMIN_PASSWORD });
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  for (const malformed of [{ paid: 'true' }, { status: 'cancelled' }, { status: null }, { isTest: 1 }, { priceCents: 0 }, { lot: '2' }, { email: 'bad' }, { revision: 'tomorrow' }]) {
    assert.equal((await call({ ...data, ...malformed }, cookie)).statusCode, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal((await call(data, cookie)).statusCode, 200);
  assert.deepEqual(calls[0], { resource: 'rpc/admin_save_participant', options: { method: 'POST', body: {
    p_id: data.id, p_expected_updated_at: null, p_name: 'Pessoa Teste', p_email: 'teste@example.com', p_phone: data.phone,
    p_lot: 2, p_gender: 'mulher', p_price_cents: 4010, p_partner_code: 'ALOHA', p_status: 'paid', p_is_test: true, p_rg_acknowledged: false
  } } });
  assert.equal((await call(null, cookie, '?view=payments&record=test')).statusCode, 200);
  assert.match(calls[1].resource, /is_test=eq.true/);
  assert.equal((await call(null, cookie, '?view=payments&record=all')).statusCode, 200);
  assert.doesNotMatch(calls[2].resource, /is_test=/);
  assert.equal((await call({ ...data, paid: undefined, status: 'refunded' }, cookie)).statusCode, 200);
  assert.equal(calls[3].options.body.p_status, 'refunded');
  assert.equal((await call(null, cookie, '?view=payments&status=refunded')).statusCode, 200);
  assert.match(calls[4].resource, /status=eq.refunded/);
  error = Object.assign(new Error('internal'), { reason: 'manual_participant_conflict' });
  assert.equal((await call(data, cookie)).statusCode, 409);
});

test('manual participants update stock, revenue and admission atomically while tests stay isolated', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    const migrations = path.join(__dirname, '../supabase/migrations');
    for (const file of fs.readdirSync(migrations).sort()) await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8'));
    await db.exec("set role service_role; update public.ticket_lots set capacity=1 where lot=2; update public.ticket_products set sales_enabled=true where lot=1; insert into public.partners(code,name) values('ALOHA','Aloha');");

    const id = randomUUID();
    const sharedEmail = 'contato@example.com';
    const source = { id, revision: null, name: 'Pessoa da Lista', email: null, phone: '(11) 90000-0000',
      lot: 2, gender: 'mulher', cents: 4200, code: 'ALOHA', paid: false, test: false, rg: true };
    const save = (changes = {}) => db.query(
      'select public.admin_save_participant($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::boolean,$11,$12)',
      Object.values({ ...source, ...changes })
    );
    const saveWithStatus = (status, changes = {}) => db.query(
      'select public.admin_save_participant($1,$2,$3,$4,$5,$6,$7,$8,$9,p_status => $10,p_is_test => $11,p_rg_acknowledged => $12)',
      Object.values({ ...source, ...changes, paid: status })
    );
    const get = async () => (await db.query('select to_jsonb(o) as value from public.orders o where id=$1', [id])).rows[0].value;
    const finance = async () => (await db.query('select public.admin_finance() as value')).rows[0].value.revenueCents;
    const lot = async () => (await db.query('select public.admin_dashboard() as value')).rows[0].value.lots[1];
    const ticket = async () => (await db.query('select * from public.tickets where order_id=$1', [id])).rows[0];

    await save();
    await save();
    const pending = await get();
    assert.equal(pending.status, 'pending');
    assert.equal(pending.payment_provider, 'manual');
    assert.equal(pending.expires_at, null);
    assert.equal(pending.email, null);
    assert.ok(pending.rg_acknowledged_at);
    assert.equal((await lot()).pending, 1);
    assert.equal(await ticket(), undefined);
    await assert.rejects(save({ id: randomUUID() }), /sold_out/);
    await assert.rejects(save({ id: randomUUID(), code: 'UNKNOWN', test: true }), /invalid_partner_code/);
    for (let n = 0; n < 3; n++) await save({ id: randomUUID(), email: sharedEmail, paid: true, test: true });
    assert.equal((await lot()).paid, 0);
    assert.equal(await finance(), 0);
    const webOrder = randomUUID();
    await db.query('select public.reserve_checkout($1,$2,$3,$4,null,$5,$6,false,1::smallint,null)',
      [webOrder, 'a'.repeat(64), 'Pessoa Checkout', sharedEmail, 'homem', 'b'.repeat(64)]);
    await assert.rejects(save({ id: webOrder }), /manual_participant_not_found/);

    await save({ revision: pending.updated_at, paid: true });
    await save({ revision: pending.updated_at, paid: true });
    const paid = await get();
    const admittedTicket = await ticket();
    assert.equal(paid.paid_at, paid.updated_at);
    assert.equal(paid.provider_payment_id, null);
    assert.equal(await finance(), 4200);
    const partner = (await db.query('select public.admin_partner_stats() as value')).rows[0].value[0];
    assert.equal(partner.paid, 1);
    assert.equal(partner.revenue, 4200);
    assert.equal((await db.query('select * from public.email_outbox')).rows.length, 0);
    await assert.rejects(save({ revision: pending.updated_at, paid: true, cents: 4300 }), /manual_participant_conflict/);

    await saveWithStatus('refunded', { revision: paid.updated_at });
    const refunded = await get();
    const revoked = await ticket();
    await saveWithStatus('refunded', { revision: paid.updated_at });
    assert.equal(refunded.status, 'refunded');
    assert.equal(refunded.paid_at, paid.paid_at);
    assert.ok(revoked.revoked_at);
    assert.equal((await ticket()).revoked_at.toISOString(), revoked.revoked_at.toISOString());
    assert.equal(await finance(), 0);
    const refundedLot = await lot();
    assert.equal(refundedLot.revenue, 0);
    assert.equal(refundedLot.paid + refundedLot.pending, 0);
    const refundedPartner = (await db.query('select public.admin_partner_stats() as value')).rows[0].value[0];
    assert.equal(refundedPartner.paid, 0);
    assert.equal(refundedPartner.revenue, 0);
    await assert.rejects(db.query('select public.admit_ticket($1)', [admittedTicket.entry_token]), /invalid_ticket/);

    const replacementId = randomUUID();
    await save({ id: replacementId });
    await assert.rejects(saveWithStatus('paid', { revision: refunded.updated_at }), /sold_out/);
    await saveWithStatus('refunded', { id: randomUUID() });
    const replacement = (await db.query('select to_jsonb(o) as value from public.orders o where id=$1', [replacementId])).rows[0].value;
    await saveWithStatus('refunded', { id: replacementId, revision: replacement.updated_at });
    await saveWithStatus('paid', { revision: refunded.updated_at });
    assert.equal(await finance(), 4200);
    assert.equal((await ticket()).revoked_at, null);

    await save({ revision: (await get()).updated_at, paid: true, test: true });
    assert.equal(await finance(), 0);
    assert.equal((await lot()).paid, 0);
    await assert.rejects(db.query('select public.admit_ticket($1)', [admittedTicket.entry_token]), /invalid_ticket/);
    const sandbox = await get();
    await save({ revision: sandbox.updated_at, paid: false });
    const reopened = await get();
    assert.equal(reopened.paid_at, null);
    assert.equal((await lot()).pending, 1);
    await save({ revision: reopened.updated_at, paid: true });
    const repaid = await get();
    assert.equal((await ticket()).entry_token, admittedTicket.entry_token);
    await db.query('select public.admit_ticket($1)', [admittedTicket.entry_token]);
    await assert.rejects(save({ revision: repaid.updated_at, paid: false }), /manual_participant_checked_in/);

    await db.exec('reset role; set role authenticated;');
    await assert.rejects(save({ id: randomUUID() }), /permission denied/);
    await assert.rejects(saveWithStatus('refunded', { id: randomUUID() }), /permission denied/);
  } finally { await db.close(); }
});

test('the gate can find a paid participant without an email', async () => {
  const token = 'x'.repeat(32);
  const ticketCode = randomUUID();
  const db = { async request(resource) {
    const params = new URLSearchParams(resource.split('?')[1]);
    assert.equal(params.get('status'), 'eq.paid');
    assert.equal(params.get('is_test'), 'eq.false');
    return [{ full_name: 'Pessoa da Lista', email: null, tickets: { entry_token: ticketCode, checked_in_at: null } }];
  } };
  const { checkin } = createHandlers({ env: { CHECKIN_TOKEN: token }, db });
  const result = response();
  await checkin({ method: 'POST', body: { name: 'Pessoa' }, headers: {
    'x-checkin-token': token, 'content-type': 'application/json'
  } }, result);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.data.matches, [{ name: 'Pessoa da Lista', emailHint: 'Sem e-mail cadastrado', ticketCode, used: false }]);
});

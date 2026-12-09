const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {createAdmin}=require('../server/admin.cjs');

test('paid attendee API requires admin login and returns bounded pages of real paid orders',async()=>{
  const env={ADMIN_PASSWORD:'a'.repeat(40),APP_URL:'https://example.com'},calls=[];
  const people=Array.from({length:51},(_,i)=>({full_name:`Pessoa ${i}`}));
  const handler=createAdmin({env,db:{async request(path){calls.push(path);return people;}}});
  async function call(url,cookie='',body){
    const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(value){this.data=JSON.parse(value);}};
    await handler({url,method:body?'POST':'GET',body,headers:{cookie,origin:env.APP_URL,'content-type':'application/json'}},res);return res;
  }
  assert.equal((await call('/api/admin?view=paid')).statusCode,401);assert.equal(calls.length,0);
  const login=await call('/api/admin','',{action:'login',password:env.ADMIN_PASSWORD});
  const cookie=login.headers['Set-Cookie'].split(';')[0];
  const result=await call('/api/admin?view=paid&page=1',cookie);
  assert.equal(result.statusCode,200);assert.equal(result.headers['Cache-Control'],'no-store');
  assert.equal(result.data.people.length,50);assert.equal(result.data.hasMore,true);assert.equal(result.data.page,1);
  assert.match(calls[0],/status=eq.paid&is_test=eq.false/);assert.match(calls[0],/limit=51&offset=50$/);
  assert.ok(!calls[0].includes('access_token'));assert.ok(!calls[0].includes('entry_token'));
  assert.equal((await call('/api/admin?view=paid&page=-1',cookie)).statusCode,400);
  assert.equal((await call('/api/admin?view=paid&page=1.5',cookie)).statusCode,400);
  assert.equal(calls.length,1);
});

test('payments UI renders buyers as text, paginates, refreshes and clears rows on logout', async () => {
  const node = () => ({
    hidden: false, disabled: false, isConnected: true, textContent: '', children: [], handlers: {},
    addEventListener(type, fn) { this.handlers[type] = fn; },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    querySelectorAll() { return []; },
    cloneNode() { return { ...this }; },
    setAttribute() {},
    reset() {}
  });
  const ids = {}, requests = [], notices = [], changes = [];
  const $ = id => ids[id] ||= node();
  let empty = false, fail = false, acceptRefund = false, details;
  const panel = { open: false, close() { this.open = false; } };
  const person = {
    id: 'db2501ab-112e-4a4f-a4d9-3eead86db443', payment_provider: 'mercado_pago',
    full_name: '<img src=x onerror=alert(1)>', status: 'paid', partner_code: 'ALOHA',
    price_cents: 4500, created_at: '2026-11-19T12:00:00Z', ticket_products: { lot: 2, gender: 'mulher' }
  };
  const window = {
    zanoweenUI: {
      $, element(tag, className, textContent) { return { ...node(), textContent }; },
      badge(textContent) { return { ...node(), textContent }; },
      currency: cents => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }),
      dateTime: value => value ? new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(value)) : '—',
      ticketType: gender => gender === 'mulher' ? 'Feminino' : 'Masculino',
      button(label, className, click) { return { ...node(), textContent: label, handlers: { click } }; },
      dialog(title, body) { details = body; panel.open = true; return panel; },
      confirm: async () => acceptRefund
    },
    zanoweenFinance: { load() {} },
    zanoweenAdmin: {
      notice(message) { notices.push(message); },
      definitionList: node,
      action: (control, task) => task(),
      refreshAfterSave(message) { notices.push(message); },
      async api(body, url) {
        if (body) {
          changes.push({ ...body });
          person.status = 'refunded';
          return { ok: true };
        }
        requests.push(url);
        if (fail) throw Error('Falha ao carregar');
        return { payments: empty ? [] : [person], hasMore: !empty, page: Number(new URL(url, 'https://example.com').searchParams.get('page')) };
      }
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/admin-reporting.js'), 'utf8'), { window, URLSearchParams });
  await $('payments-refresh').handlers.click();
  const cells = $('payment-rows').children[0].children;
  assert.equal(cells[0].textContent, person.full_name);
  assert.equal(cells[1].textContent, 'Feminino');
  assert.equal(cells[2].textContent, '2º lote');
  assert.equal(cells[3].textContent, '45,00');
  assert.equal(cells[4].textContent, '09:00');
  assert.equal(cells[5].children[0].children[0].textContent, 'Confirmado');
  assert.equal(cells[6].textContent, 'ALOHA');
  assert.equal($('payment-prev').disabled, true);
  await $('payment-next').handlers.click();
  assert.match(requests.at(-1), /view=payments&page=1$/);
  assert.equal($('payment-prev').disabled, false);

  const openDetails = () => $('payment-rows').children[0].children[7].children[0].handlers.click();
  openDetails();
  const refund = details.children.at(-1);
  assert.equal(refund.textContent, 'Registrar estorno');
  await refund.handlers.click();
  assert.equal(changes.length, 0);
  acceptRefund = true;
  await refund.handlers.click();
  assert.deepEqual(changes, [{ action: 'syncRefund', id: person.id }]);
  assert.equal(panel.open, false);
  assert.equal($('payment-rows').children[0].children[5].children[0].children[0].textContent, 'Estornado');
  openDetails();
  assert.equal(details.children.some(child => child.textContent === 'Registrar estorno'), false);

  fail = true;
  await $('payments-refresh').handlers.click();
  assert.equal(notices.at(-1), 'Falha ao carregar');
  assert.equal($('payment-table').hidden, false);
  fail = false;
  empty = true;
  await $('payments-refresh').handlers.click();
  assert.equal($('payment-empty').hidden, false);
  assert.equal($('payment-table').hidden, true);
  assert.equal($('payment-rows').children.length, 0);
  window.zanoweenReporting.clear();
  assert.equal($('payment-empty').hidden, true);
});

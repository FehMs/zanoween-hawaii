const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHandlers}=require('../server/checkout-handlers.cjs');

test('payment jobs confirm an issued Pix with sales closed and continue after a failed order',async()=>{
  const order=(suffix,providerOrderId)=>({
    id:`00000000-0000-4000-8000-00000000000${suffix}`,
    provider_order_id:providerOrderId,price_cents:5500,is_test:false,status:'pending',
    updated_at:'2026-12-06T15:00:00+00:00',payment_provider:'mercado_pago'
  });
  const delayed=order(1,'ORDDELAYED'),paid=order(2,'ORDPAID'),unissued=order(3,null);
  const logs=[],rotated=[],approved=[];
  const summary={processed:1,confirmed:1,failed:1,emailsSent:1,emailFailures:0};
  function remote(local){
    return {
      id:local.provider_order_id,external_reference:local.id,user_id:'123',country_code:'BRA',
      total_amount:'55.00',total_paid_amount:'55.00',status:'processed',status_detail:'accredited',
      transactions:{payments:[{id:'PAYPAID',amount:'55.00',paid_amount:'55.00',status:'processed',status_detail:'accredited',payment_method:{id:'pix',type:'bank_transfer'}}]}
    };
  }
  const manual={...order(4,null),payment_provider:'manual'};
  const rows=[delayed,paid,unissued,manual];
  const db={async request(resource,{method='GET',body}={}){
    const [table,query]=resource.split('?');
    const params=new URLSearchParams(query);
    if(table==='orders'&&params.has('order')){
      assert.equal(params.get('status'),'eq.pending');
      assert.equal(params.get('is_test'),'eq.false');
      assert.equal(params.get('order'),'updated_at.asc,id.asc');
      assert.equal(params.get('payment_provider'),'eq.mercado_pago');
      return rows.filter(row=>row.payment_provider==='mercado_pago'&&
        (params.get('provider_order_id')!=='not.is.null'||row.provider_order_id));
    }
    if(table==='orders'){
      const local=rows.find(row=>params.get('id')===`eq.${row.id}`);
      if(method==='GET')return [{...local}];
      if(params.has('updated_at')){
        assert.equal(params.get('updated_at'),`eq.${delayed.updated_at}`);
        assert.equal(params.get('status'),'eq.pending');
        rotated.push(local.id);
      }
      return null;
    }
    if(table==='rpc/apply_verified_payment'){
      assert.equal(body.p_status,'paid');
      approved.push(body.p_id);
      paid.status='paid';
      return {};
    }
    if(table==='email_outbox')return approved.map(order_id=>({order_id}));
    if(table==='rpc/claim_purchase_email'){
      assert.equal(body.p_order_id,paid.id);
      return {order_id:paid.id,outbox_id:'test-email',attempt:1,name:'Pessoa Teste',email:'example@example.test',price_cents:5500,lot:2,gender:'homem',entry_token:paid.id};
    }
    if(table==='rpc/finish_purchase_email'){
      assert.equal(body.p_message_id,'accepted');
      return {};
    }
    assert.fail(`Unexpected database request ${resource}`);
  }};
  const mp={
    async account(){return {id:123,tags:[]};},
    async create(){assert.fail('The closed checkout must not generate a Pix.');},
    async get(id){
      if(id===delayed.provider_order_id)throw Object.assign(Error('unlogged provider detail'),{providerHttpStatus:429,httpStatus:429});
      assert.equal(id,paid.provider_order_id);
      return remote(paid);
    }
  };
  const cronSecret='x'.repeat(32);
  const handlers=createHandlers({
    db,mp,env:{CHECKOUT_ENABLED:'false',MERCADO_PAGO_ENVIRONMENT:'production',CRON_SECRET:cronSecret},
    logger:{warn(...entry){logs.push(entry);}},
    fetchImpl:async url=>{
      assert.equal(url,'https://api.resend.com/emails');
      return {ok:true,status:200,json:async()=>({id:'accepted'})};
    }
  });
  const res={setHeader(){},end(value){this.data=JSON.parse(value);}};
  await handlers.jobs({method:'GET',headers:{authorization:`Bearer ${cronSecret}`}},res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.data,summary);
  assert.deepEqual(approved,[paid.id]);
  assert.deepEqual(rotated,[delayed.id]);
  assert.deepEqual(logs,[['payment_reconciliation_failed',{
    orderId:delayed.id,providerOrderId:'ORDDELAYED',httpStatus:429,providerHttpStatus:429
  }]]);
});

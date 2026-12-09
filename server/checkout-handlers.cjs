'use strict';
const {createSupabase}=require('./supabase.cjs');
const {createMercadoPago,validSignature}=require('./mercado-pago.cjs');
const {paymentService}=require('./payment-service.cjs');
const {logPaymentFailure,runPaymentJobs}=require('./payment-jobs.cjs');
const common=require('./checkout-common.cjs');

async function findParticipants(db, value) {
  const name=typeof value==='string'?value.trim():'';
  if(name.length<3||name.length>120||!/[\p{L}\p{N}]/u.test(name)||/[\u0000-\u001f\u007f]/.test(name)){
    common.fail(400,'Digite ao menos três caracteres do nome do participante.');
  }
  const literal=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const limit=20;
  const query=new URLSearchParams({
    select:'full_name,email,tickets!inner(entry_token,checked_in_at)',
    status:'eq.paid',is_test:'eq.false','tickets.revoked_at':'is.null',
    full_name:`imatch.${literal}`,order:'full_name.asc,id.asc',limit:String(limit+1)
  });
  const rows=await db.request(`orders?${query}`);
  const matches=rows.slice(0,limit).map(({full_name,email,tickets})=>{
    const [local,domain]=(email||'').split('@');
    return {name:full_name,emailHint:domain?`${local.slice(0,2)}…@${domain}`:'Sem e-mail cadastrado',ticketCode:tickets.entry_token,used:Boolean(tickets.checked_in_at)};
  });
  return {matches,hasMore:rows.length>limit};
}

function createHandlers({env=process.env,db,mp,fetchImpl=globalThis.fetch,logger=console}={}) {
  const buildDeps=requestFetch=>({
    db:db || createSupabase({env,fetchImpl:requestFetch}),
    mp:mp || createMercadoPago({env,fetchImpl:requestFetch}),
    env,
    fetchImpl:requestFetch
  });
  let sharedDeps;
  const deps=()=>sharedDeps ||= buildDeps(fetchImpl);
  const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){common.handleError(res,error);}};
  function method(req,res,allowed) {if(req.method!==allowed){res.setHeader('Allow',allowed);common.fail(405,'Método não permitido.');}}
  return {
    checkout:wrap(async(req,res)=>{
      method(req,res,'POST');common.guardOrigin(req,env);
      if(!common.settings(env).ready)common.fail(503,'As vendas ainda não estão disponíveis.');
      const participant=common.buyer(common.body(req));
      const service=paymentService(deps());
      common.json(res,200,await service.create(participant,common.ipHash(req,env)));
    }),
    status:wrap(async(req,res)=>{
      method(req,res,'POST');common.guardOrigin(req,env);
      const data=common.body(req),service=paymentService(deps());
      common.json(res,200,await service.status(data.id,data.accessToken));
    }),
    webhook:wrap(async(req,res)=>{
      method(req,res,'POST');
      const url=new URL(req.url,'https://local.invalid');
      const isOrder=url.searchParams.get('type')==='order';
      if(!validSignature(req,env.MERCADO_PAGO_WEBHOOK_SECRET)) {
        if(isOrder)logger.warn('payment_webhook_invalid_signature');
        common.fail(401,'Assinatura inválida.');
      }
      if(!isOrder)return common.json(res,200,{ignored:true});
      const providerOrderId=url.searchParams.get('data.id');
      let orderId,stage='provider_lookup';
      try {
        const {db,mp}=deps(),remote=await mp.get(providerOrderId);
        if(!common.uuid.test(remote.external_reference||''))return common.json(res,200,{ignored:true});
        orderId=remote.external_reference;
        stage='local_lookup';
        const service=paymentService(deps()),local=await service.lookup(orderId);
        if(!local||local.is_test||local.payment_provider==='manual')return common.json(res,200,{ignored:true});
        // The notification body is not used as proof of payment.
        local.provider_order_id ||= remote.id;
        stage='payment_sync';
        await service.sync(local,remote);
        stage='event_record';
        await db.request('payment_events?on_conflict=provider_event_id',{method:'POST',prefer:'resolution=ignore-duplicates,return=minimal',body:{provider_event_id:`${remote.id}:${req.headers['x-request-id']}`,order_id:local.id,status:'processed',processed_at:new Date().toISOString()}});
        common.json(res,200,{received:true});
      } catch (error) {
        logPaymentFailure(logger,'payment_webhook_failed',{orderId,providerOrderId,stage},error);
        throw error;
      }
    }),
    jobs:wrap(async(req,res)=>{
      method(req,res,'GET');
      if(!env.CRON_SECRET||env.CRON_SECRET.length<32||!common.equal(req.headers.authorization,`Bearer ${env.CRON_SECRET}`))common.fail(401,'Acesso não autorizado.');
      const signal=AbortSignal.timeout(50000);
      const jobDeps=buildDeps((url,options={})=>fetchImpl(url,{
        ...options,signal:options.signal?AbortSignal.any([signal,options.signal]):signal
      }));
      try {
        const summary=await runPaymentJobs({...jobDeps,service:paymentService(jobDeps),logger,signal});
        common.json(res,200,summary);
      } catch (error) {
        logPaymentFailure(logger,'payment_jobs_failed',{},error);
        throw error;
      }
    }),
    checkin:wrap(async(req,res)=>{
      method(req,res,'POST');common.guardOrigin(req,env);
      if(!env.CHECKIN_TOKEN||env.CHECKIN_TOKEN.length<32||!common.equal(req.headers['x-checkin-token'],env.CHECKIN_TOKEN))common.fail(401,'Código da equipe inválido.');
      const data=common.body(req);
      if(Object.hasOwn(data,'name')&&data.confirm!==true) {
        return common.json(res,200,await findParticipants(deps().db,data.name));
      }
      if(!common.uuid.test(data.ticketCode||''))common.fail(400,'Código de ingresso inválido.');
      const {db}=deps();
      if(data.confirm===true) {
        if(data.rgChecked!==true)common.fail(400,'Confira o nome no RG antes de liberar a entrada.');
        const admitted=await db.request('rpc/admit_ticket',{method:'POST',body:{p_token:data.ticketCode}});
        return common.json(res,200,admitted);
      }
      const ticket=(await db.request(`tickets?entry_token=eq.${data.ticketCode}&select=order_id,checked_in_at,revoked_at`))[0];
      if(!ticket||ticket.revoked_at)common.fail(404,'Ingresso inválido ou cancelado.');
      const order=(await db.request(`orders?id=eq.${ticket.order_id}&status=eq.paid&is_test=eq.false&select=full_name`))[0];
      if(!order)common.fail(404,'Ingresso inválido ou cancelado.');
      common.json(res,200,{name:order.full_name,used:Boolean(ticket.checked_in_at)});
    })
  };
}
module.exports={createHandlers};

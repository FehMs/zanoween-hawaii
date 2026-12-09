'use strict';
const {deliverPurchaseEmail}=require('./fulfillment.cjs');

function logPaymentFailure(logger, event, context, error) {
  const httpStatus=error?.httpStatus ?? error?.status;
  const providerHttpStatus=error?.providerHttpStatus;
  const timeout=error?.name==='TimeoutError' || error?.name==='AbortError';
  logger.warn(event,{
    ...context,
    ...(Number.isInteger(httpStatus)?{httpStatus}:{}),
    ...(Number.isInteger(providerHttpStatus)?{providerHttpStatus}:{}),
    ...(timeout?{timeout:true}:{})
  });
}

async function runPaymentJobs({db,service,env,fetchImpl,logger,signal}) {
  const summary={processed:0,confirmed:0,failed:0,emailsSent:0,emailFailures:0};
  const issuedOnly=env.CHECKOUT_ENABLED==='true'?'':'&provider_order_id=not.is.null';
  const pending=await db.request(
    'orders?status=eq.pending&is_test=eq.false&payment_provider=eq.mercado_pago&order=updated_at.asc,id.asc&limit=10'+issuedOnly
  );
  await Promise.all(pending.map(async local=>{
    const context={orderId:local.id,providerOrderId:local.provider_order_id};
    try {
      const order=await service.reconcile(local,{sendEmail:false});
      summary.processed++;
      if(order.status==='paid')summary.confirmed++;
    } catch (error) {
      summary.failed++;
      logPaymentFailure(logger,'payment_reconciliation_failed',context,error);
      // Rotate a failing order to give newer orders their turn. Don't touch an order updated meanwhile.
      try {
        await db.request(
          `orders?id=eq.${local.id}&status=eq.pending&updated_at=eq.${encodeURIComponent(local.updated_at)}`,
          {method:'PATCH',body:{updated_at:new Date().toISOString()}}
        );
      } catch (retryError) {
        logPaymentFailure(logger,'payment_reconciliation_rotation_failed',context,retryError);
      }
    }
  }));

  signal.throwIfAborted();
  const now=encodeURIComponent(new Date().toISOString());
  const emails=await db.request(
    `email_outbox?status=neq.sent&attempts=lt.10&next_attempt_at=lte.${now}&or=(locked_until.is.null,locked_until.lt.${now})&orders.is_test=eq.false&order=next_attempt_at.asc,order_id.asc&limit=5&select=order_id,orders!inner(is_test)`
  );
  await Promise.all(emails.map(async ({order_id:orderId})=>{
    try {
      const delivery=await deliverPurchaseEmail(orderId,{db,env,fetchImpl});
      if(!delivery)return;
      if(delivery.sent)summary.emailsSent++;
      else {
        summary.emailFailures++;
        logPaymentFailure(logger,'payment_email_failed',{orderId},delivery);
      }
    } catch (error) {
      summary.emailFailures++;
      logPaymentFailure(logger,'payment_email_failed',{orderId},error);
    }
  }));
  signal.throwIfAborted();
  return summary;
}

module.exports={logPaymentFailure,runPaymentJobs};

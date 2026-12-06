(() => {
  const dialog=document.getElementById('ticket-checkout'),form=document.getElementById('checkout-form');
  if(!dialog||!form)return;
  const byId=id=>document.getElementById(id);
  const submit=form.querySelector('[type="submit"]'),close=dialog.querySelector('.checkout-close');
  const result=byId('checkout-result'),payment=byId('checkout-payment');
  const prices={mulher:45,homem:50},money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const pixDeadline=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  let config={},busy=false,timer,session,selectedLot=1;
  function selectLot(lot){
    selectedLot=lot;
    const available=config.lots?.find(l=>l.lot===lot)?.products.filter(p=>p.enabled)||config.products||[];
    for(const product of available)prices[product.gender]=product.priceCents/100;
    for(const radio of form.elements.gender){radio.disabled=!available.some(p=>p.gender===radio.value);if(radio.disabled)radio.checked=false;radio.nextElementSibling.querySelector('strong').textContent=money.format(prices[radio.value]);}
    const label=byId('checkout-lot-label'),summaryLabel=byId('checkout-lot-summary');
    if(label)label.textContent=`${lot}º lote · Hawaii Edition`;
    if(summaryLabel)summaryLabel.textContent=`1 ingresso · ${lot}º lote`;
  }
  try{session=JSON.parse(sessionStorage.getItem('zanoween-checkout')||'null');}catch{}
  if(session&&(!/^[a-f0-9-]{36}$/i.test(session.id||'')||!/^[a-f0-9]{64}$/.test(session.accessToken||'')))session=null;
  const saveSession=value=>{session=value;try{if(value)sessionStorage.setItem('zanoween-checkout',JSON.stringify(value));else sessionStorage.removeItem('zanoween-checkout');}catch{}};
  const message=text=>{result.textContent=text;result.hidden=false;};
  function setBusy(value,blocking=false){busy=value;submit.disabled=value||!config.checkoutEnabled;close.disabled=value&&blocking;form.setAttribute('aria-busy',String(value));submit.textContent=value?'Aguarde…':config.checkoutEnabled?'Gerar Pix':'Vendas em breve';}
  function heading(title,copy){byId('checkout-title').textContent=title;byId('checkout-preview').textContent=copy;}
  function loading(){form.hidden=true;payment.hidden=false;payment.scrollTop=0;byId('pix-details').hidden=true;byId('paid-ticket').hidden=true;byId('refresh-payment').hidden=true;byId('new-purchase').hidden=true;byId('checkout-spinner').hidden=false;byId('checkout-success-icon').hidden=true;byId('payment-message').textContent='';byId('checkout-payment-status').textContent='Preparando seu Pix';heading('Preparando seu Pix','Só um instante. Estamos deixando tudo pronto.');}
  async function api(path,data){
    let response;
    try{response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(55000)});}catch{throw new Error('A conexão oscilou. Estamos conferindo sua compra; não gere outro pagamento.');}
    const payload=await response.json();
    if(!response.ok){const error=new Error(payload.error||'Não foi possível concluir.');error.status=response.status;throw error;}return payload;
  }
  function summary(){const gender=form.elements.gender.value;byId('checkout-total').textContent=prices[gender]?money.format(prices[gender]):'—';byId('checkout-category').textContent=gender==='mulher'?'Total · Mulher':gender==='homem'?'Total · Homem':'Total';result.hidden=true;}
  function showForm(){form.hidden=false;payment.hidden=true;heading('Seu lugar na festa.',config.checkoutEnabled?'Complete seus dados para gerar o Pix.':'As vendas ainda não estão abertas. Entre no grupo para acompanhar as novidades.');summary();}
  const ready=fetch('/api/checkout-config',{cache:'no-store',signal:AbortSignal.timeout(15000)})
    .then(r=>r.ok?r.json():{}).then(value=>{
      config=value;
      if(config.lots?.length){
        const currentLot=config.lots.find(lot=>lot.products.some(product=>product.enabled))?.lot;
        for(const card of document.querySelectorAll('[data-lot]')){
          const lot=Number(card.dataset.lot),data=config.lots.find(l=>l.lot===lot),enabled=data?.products.some(p=>p.enabled);
          const isCurrent=config.checkoutEnabled&&lot===currentLot;
          card.classList.toggle('ticket-card-featured',Boolean(isCurrent));
          const button=card.querySelector('[data-open-checkout]');button.disabled=!enabled;button.textContent=enabled?'Selecionar ingresso':'Indisponível';
          button.classList.toggle('ticket-action-primary',Boolean(isCurrent));
          card.querySelector('.ticket-badge').hidden=!isCurrent;
          for(const row of card.querySelectorAll('.ticket-prices p')){const gender=row.querySelector('span').textContent==='Mulher'?'mulher':'homem',product=data?.products.find(p=>p.gender===gender);if(product)row.querySelector('strong').textContent=money.format(product.priceCents/100);}
        }
        selectedLot=currentLot||1;
      }
      if(config.checkoutEnabled){
        for(const product of config.products||[])prices[product.gender]=product.priceCents/100;
        for(const radio of form.elements.gender){radio.disabled=!(config.products||[]).some(p=>p.gender===radio.value);radio.nextElementSibling.querySelector('strong').textContent=money.format(prices[radio.value]);}
        byId('tickets-availability').textContent='Ingressos disponíveis. Pagamento via Pix.';
      }
      selectLot(selectedLot);
      showForm();
    }).catch(()=>{heading('Seu lugar na festa.','Não foi possível carregar a disponibilidade. Atualize a página para tentar novamente.');})
    .finally(()=>setBusy(false));
  function schedule(){clearTimeout(timer);if(session&&dialog.open&&!document.hidden)timer=setTimeout(refresh,15000);}
  function renderPayment(order){
    form.hidden=true;payment.hidden=false;
    const pending=order.status==='pending',paid=order.status==='paid',emailed=paid&&order.emailStatus==='sent';
    byId('checkout-spinner').hidden=emailed||(!pending&&!paid);byId('checkout-success-icon').hidden=!emailed;
    byId('payment-message').textContent='';byId('refresh-payment').hidden=true;
    byId('pix-details').hidden=!pending||!order.pixCode;byId('paid-ticket').hidden=!paid;
    const expiresAt=Date.parse(order.expiresAt);
    const hasDeadline=pending&&Boolean(order.pixCode)&&Number.isFinite(expiresAt);
    byId('pix-deadline').hidden=!hasDeadline;
    if(hasDeadline){
      const time=byId('pix-expires-at');
      time.dateTime=new Date(expiresAt).toISOString();
      time.textContent=pixDeadline.format(expiresAt);
    }
    byId('checkout-payment-status').textContent=pending?(order.pixCode?'Aguardando pagamento':'Preparando seu Pix'):paid?(emailed?'Pagamento confirmado':'Enviando confirmação por e-mail'):order.status==='refunded'?'Pagamento estornado':'Pix encerrado';byId('pix-code').value=order.pixCode||'';
    const image=byId('pix-image');image.hidden=!pending||!order.pixImage;
    if(pending&&order.pixImage&&/^[A-Za-z0-9+/=\r\n]+$/.test(order.pixImage))image.src=`data:image/png;base64,${order.pixImage}`;
    if(paid)heading('Pagamento confirmado!',emailed?'Enviamos as informações e seu ingresso para o seu e-mail.':'Estamos finalizando o envio das informações para seu e-mail.');
    else if(pending)heading(order.pixCode?'Pague com Pix':'Preparando seu Pix',order.pixCode?'Pague '+money.format(order.priceCents/100)+'. A confirmação aparece aqui automaticamente.':'Seu Pix está sendo preparado. Só mais um instante.');
    else heading(order.status==='refunded'?'Pagamento estornado':'Pix encerrado',order.status==='refunded'?'Este ingresso não é válido.':'Você pode iniciar uma nova compra.');
    byId('ticket-email-status').textContent=emailed?'E-mail enviado. Confira sua caixa de entrada e a pasta de spam.':'Estamos enviando as informações do seu ingresso por e-mail.';
    byId('new-purchase').hidden=pending;
    clearTimeout(timer);if(pending||(paid&&!emailed))schedule();
  }
  async function refresh(){
    if(!session||busy)return;setBusy(true);byId('refresh-payment').disabled=true;
    try{renderPayment(await api('/api/order-status',{id:session.id,accessToken:session.accessToken}));}
    catch(error){
      if(error.status===404){saveSession(null);showForm();message('A compra anterior não foi encontrada. Preencha os dados para iniciar.');}
      else{form.hidden=true;payment.hidden=false;byId('payment-message').textContent=error.message;byId('refresh-payment').hidden=false;schedule();}
    }finally{setBusy(false);byId('refresh-payment').disabled=false;}
  }
  document.querySelectorAll('[data-open-checkout]').forEach(button=>button.addEventListener('click',async()=>{dialog.showModal();await ready;selectLot(Number(button.closest?.('[data-lot]')?.dataset.lot)||selectedLot);if(session){loading();await refresh();}else showForm();}));
  close.addEventListener('click',()=>{if(!close.disabled)dialog.close();});
  dialog.addEventListener('cancel',event=>{if(close.disabled)event.preventDefault();});
  dialog.addEventListener('close',()=>{clearTimeout(timer);form.reset();summary();});
  document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden&&dialog.open&&session)refresh();});
  byId('refresh-payment').addEventListener('click',refresh);
  byId('copy-pix').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(byId('pix-code').value);byId('copy-pix').textContent='Pix copiado';}catch{byId('pix-code').select();byId('payment-message').textContent='Selecione e copie o código Pix acima.';}});
  byId('new-purchase').addEventListener('click',()=>{clearTimeout(timer);saveSession(null);form.reset();showForm();});
  form.addEventListener('input',summary);
  form.addEventListener('invalid',event=>{
    const disclosure=event.target.closest('.checkout-disclosure');
    if(disclosure)disclosure.open=true;
  },true);
  form.addEventListener('reset',()=>{
    form.querySelectorAll('.checkout-disclosure').forEach(disclosure=>{disclosure.open=false;});
    form.querySelector('.checkout-form-content').scrollTop=0;
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();await ready;if(busy||!config.checkoutEnabled||!form.reportValidity())return;
    if(session){loading();await refresh();return;}
    const data={fullName:form.elements.fullName.value.trim(),email:form.elements.email.value.trim(),phone:form.elements.phone.value.trim(),gender:form.elements.gender.value,acknowledgement:form.elements.acknowledgement.checked,lot:selectedLot,partnerCode:form.elements.partnerCode?.value.trim().toUpperCase()||''};
    if(!Object.hasOwn(prices,data.gender))return;setBusy(true,true);loading();
    const controls=Array.from(form.elements).filter(control=>!control.disabled);controls.forEach(control=>{control.disabled=true;});
    const pointer={id:crypto.randomUUID(),accessToken:(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','')};saveSession(pointer);
    try{renderPayment(await api('/api/checkout',{...data,requestId:pointer.id,accessToken:pointer.accessToken}));}
    catch(error){
      if(error.status&&error.status<500){saveSession(null);showForm();message(error.message);}
      else{byId('payment-message').textContent=error.message;byId('refresh-payment').hidden=false;schedule();}
    }finally{controls.forEach(control=>{control.disabled=false;});selectLot(selectedLot);setBusy(false);}
  });
})();

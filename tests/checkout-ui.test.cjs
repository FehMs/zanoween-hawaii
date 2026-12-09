const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
function ui(config,storage=new Map()){
  const node=()=>({hidden:false,disabled:false,required:false,value:'',checked:false,textContent:'',handlers:{},addEventListener(type,fn){this.handlers[type]=fn;},setAttribute(){},removeAttribute(){},select(){}});
  const ids={};for(const id of ['ticket-checkout','checkout-form','checkout-result','checkout-payment','checkout-total','checkout-category','checkout-title','checkout-spinner','checkout-success-icon','checkout-preview','tickets-availability','pix-details','pix-deadline','pix-expires-at','paid-ticket','checkout-payment-status','pix-code','pix-image','payment-message','ticket-email-status','new-purchase','refresh-payment','copy-pix'])ids[id]=node();
  const form=ids['checkout-form'],dialog=ids['ticket-checkout'],submit=node(),close=node(),footnote=node(),opener=node();
  const classList=()=>{
    const classes=new Set();
    return {toggle(name,enabled){if(enabled)classes.add(name);else classes.delete(name);},contains:name=>classes.has(name)};
  };
  const cards=[1,2,3].map(lot=>{
    const badge={...node(),hidden:true},button={...node(),classList:classList()};
    return {badge,button,dataset:{lot:String(lot)},classList:classList(),querySelector:selector=>selector==='.ticket-badge'?badge:button,querySelectorAll:()=>[]};
  });
  const female={...node(),value:'mulher',nextElementSibling:{querySelector:()=>node()}},male={...node(),value:'homem',nextElementSibling:{querySelector:()=>node()}};
  const gender=[female,male];gender.value='mulher';
  const fullName={...node(),value:'Pessoa Teste'},email={...node(),value:'test@example.com'},phone=node(),ack={...node(),checked:true},partnerCode=node();
  form.elements=[female,male,fullName,email,phone,ack,partnerCode,submit];Object.assign(form.elements,{gender,fullName,email,phone,acknowledgement:ack,partnerCode});
  form.querySelector=()=>submit;form.reportValidity=()=>true;form.reset=()=>{};
  dialog.querySelector=selector=>selector==='.checkout-close'?close:footnote;dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;dialog.handlers.close();};
  const requests=[],timers=new Map();let state='pending',emailStatus='sent',timerId=0;
  const fetch=async(url,options)=>{
    if(url==='/api/checkout-config')return {ok:true,json:async()=>config};
    const data=JSON.parse(options.body);requests.push({url,data,headers:options.headers});
    return {ok:true,json:async()=>({id:data.requestId||data.id,status:state,priceCents:4500,expiresAt:'2026-12-13T02:45:00Z',pixCode:state==='pending'?'PIX-CODE':null,pixImage:null,ticketCode:state==='paid'?'TICKET-UNIQUE':null,emailStatus})};
  };
  const document={hidden:false,getElementById:id=>ids[id],querySelectorAll:selector=>selector==='[data-lot]'?cards:[opener],addEventListener(){}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dist/tickets.js'),'utf8'),{document,fetch,Intl,AbortSignal,crypto:{randomUUID},sessionStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},setTimeout(fn){const id=++timerId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),navigator:{clipboard:{writeText:async()=>{}}}});
  return {ids,submit,opener,form,requests,storage,footnote,timers,cards,complete:()=>{state='paid';},emailStatus:value=>{emailStatus=value;},settle:()=>new Promise(resolve=>setImmediate(resolve)),async tick(){const [id,fn]=[...timers][0]||[];assert.ok(fn);timers.delete(id);await fn();}};
}
test('only the current available lot gets the badge and orange border',async()=>{
  for(const currentLot of [2,undefined]){
    const lots=[1,2,3].map(lot=>({lot,products:[{gender:'mulher',priceCents:5000,enabled:lot===currentLot}]}));
    const app=ui({checkoutEnabled:currentLot!==undefined,lots});
    await app.settle();
    for(const card of app.cards){
      const featured=Number(card.dataset.lot)===currentLot;
      assert.equal(card.classList.contains('ticket-card-featured'),featured);
      assert.equal(card.badge.hidden,!featured);
      assert.equal(card.button.disabled,!featured);
    }
  }
});
test('the partner field accepts pasted codes with surrounding whitespace',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../dist/index.html'),'utf8');
  const input=html.match(/<input\b[^>]*\bname="partnerCode"[^>]*>/)[0];
  const pattern=new RegExp(`^(?:${input.match(/\bpattern="([^"]+)"/)[1]})$`,'v');
  for(const code of ['xYZ_09-',' maria10 ','\u00a0MARIA10\u00a0',` ${'A'.repeat(32)} `,'   ']){
    assert.match(code,pattern);
  }
  for(const code of ['AB','MARIA 10','A'.repeat(33)]){
    assert.doesNotMatch(code,pattern);
  }
  assert.equal(input.includes('maxlength='),false,'pasting a padded code must not truncate it');
});
test('checkout UI generates Pix, resumes a saved order and displays paid ticket',async()=>{
  const app=ui({checkoutEnabled:true,products:[{gender:'mulher',priceCents:4500},{gender:'homem',priceCents:5000}]});
  await app.settle();assert.equal(app.submit.textContent,'Gerar Pix');
  app.form.elements.partnerCode.value=' maria10 ';
  await app.opener.handlers.click();await app.form.handlers.submit({preventDefault(){}});
  assert.equal(app.requests[0].url,'/api/checkout');assert.equal(app.requests[0].data.priceCents,undefined);assert.equal(app.requests[0].data.status,undefined);assert.equal(app.requests[0].data.accessToken.length,64);
  assert.equal(app.requests[0].data.partnerCode,'MARIA10');
  assert.equal(app.ids['checkout-payment-status'].textContent,'Aguardando pagamento');assert.equal(app.ids['pix-code'].value,'PIX-CODE');assert.equal(app.form.hidden,true);assert.ok(app.storage.get('zanoween-checkout'));
  assert.equal(app.ids['pix-deadline'].hidden,false);assert.match(app.ids['pix-expires-at'].textContent,/12\/12.*23:45/);
  app.complete();await app.ids['refresh-payment'].handlers.click();
  assert.equal(app.ids['checkout-payment-status'].textContent,'Pagamento confirmado');assert.equal(app.ids['paid-ticket'].hidden,false);assert.equal(app.ids['pix-details'].hidden,true);
  assert.equal(app.ids['pix-deadline'].hidden,true);
  const resumed=ui({checkoutEnabled:true,products:[{gender:'mulher',priceCents:4500}]},app.storage);await resumed.settle();resumed.complete();await resumed.opener.handlers.click();
  assert.equal(resumed.requests[0].url,'/api/order-status');assert.equal(resumed.ids['checkout-payment-status'].textContent,'Pagamento confirmado');
  resumed.ids['new-purchase'].handlers.click();assert.equal(app.storage.size,0);
});
test('closed sales cannot submit a purchase or invoke a mail bypass',async()=>{
  const closed=ui({checkoutEnabled:false});await closed.settle();assert.equal(closed.submit.disabled,true);assert.equal(closed.submit.textContent,'Vendas em breve');
  await closed.form.handlers.submit({preventDefault(){}});assert.equal(closed.requests.length,0);
});

test('checkout selects the active lot and sends its number without a client price',async()=>{
  const app=ui({checkoutEnabled:true,products:[{gender:'mulher',priceCents:5800}],lots:[
    {lot:1,products:[{gender:'mulher',priceCents:4500,enabled:false}]},
    {lot:3,products:[{gender:'mulher',priceCents:5800,enabled:true}]}
  ]});
  await app.settle();await app.opener.handlers.click();assert.match(app.ids['checkout-total'].textContent,/58/);
  await app.form.handlers.submit({preventDefault(){}});
  assert.equal(app.requests[0].data.lot,3);assert.equal(app.requests[0].data.priceCents,undefined);
});

test('production loading continues automatically until the email is accepted',async()=>{
  const app=ui({checkoutEnabled:true,products:[{gender:'mulher',priceCents:4500}]});await app.settle();await app.opener.handlers.click();
  const creating=app.form.handlers.submit({preventDefault(){}});await creating;
  app.complete();app.emailStatus('pending');await app.tick();
  assert.equal(app.ids['checkout-payment-status'].textContent,'Enviando confirmação por e-mail');assert.equal(app.ids['checkout-spinner'].hidden,false);assert.equal(app.ids['checkout-success-icon'].hidden,true);assert.equal(app.ids['refresh-payment'].hidden,true);assert.equal(app.timers.size,1);assert.ok(!app.ids['ticket-email-status'].textContent.includes('E-mail enviado'));
  app.emailStatus('sent');await app.tick();assert.equal(app.ids['checkout-spinner'].hidden,true);assert.equal(app.ids['checkout-success-icon'].hidden,false);assert.match(app.ids['checkout-preview'].textContent,/Enviamos/);assert.equal(app.timers.size,0);
});

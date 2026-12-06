(() => {
  const byId=id=>document.getElementById(id);
  const form=byId('entry-form'),person=byId('entry-person'),result=byId('entry-result');
  const matches=byId('entry-matches'),confirm=byId('confirm-entry'),rg=byId('rg-checked');
  const name=form.elements.participantName,staffCode=form.elements.staffCode;
  const search=form.querySelector('button');
  let selected,busy=false;

  function choose(participant) {
    selected=participant;
    byId('entry-name').textContent=participant.name;
    byId('entry-email').textContent=participant.emailHint;
    rg.checked=false;
    confirm.disabled=true;
    person.hidden=false;
  }

  function clearSelection() {
    person.hidden=true;
    matches.hidden=true;
    matches.replaceChildren();
    selected=null;
  }

  function showMatches({matches:people,hasMore}) {
    if(!people.length){
      result.textContent='Nenhum ingresso pago encontrado. Confira a grafia e tente um sobrenome.';
      return;
    }
    if(people.length===1&&!people[0].used&&!hasMore){
      result.textContent='Participante encontrado. Confira o RG.';
      choose(people[0]);
      return;
    }
    result.textContent=hasMore?'Digite mais do nome para refinar a busca.':'Selecione o participante e confira o RG.';
    if(people.every(participant=>participant.used)&&!hasMore){
      result.textContent='Os ingressos encontrados já foram utilizados.';
    }
    for(const participant of people){
      const item=document.createElement('li');
      const button=document.createElement('button');
      button.type='button';
      button.disabled=participant.used;
      button.textContent=`${participant.name} · ${participant.emailHint}${participant.used?' · Já entrou':''}`;
      button.addEventListener('click',()=>{choose(participant);rg.focus();});
      item.append(button);
      matches.append(item);
    }
    matches.hidden=false;
  }

  async function request(admit) {
    if(busy||(admit&&(!selected||!rg.checked)))return;
    const data=admit?{ticketCode:selected.ticketCode,confirm:true,rgChecked:true}:{name:name.value.trim()};
    busy=true;
    name.readOnly=staffCode.readOnly=search.disabled=confirm.disabled=true;
    clearSelection();
    result.textContent=admit?'Confirmando entrada…':'Buscando participante…';
    try{
      const response=await fetch('/api/check-in',{
        method:'POST',headers:{'Content-Type':'application/json','X-Checkin-Token':staffCode.value},
        body:JSON.stringify(data),signal:AbortSignal.timeout(15000)
      });
      const payload=await response.json();
      if(!response.ok)throw new Error(payload.error||'Não foi possível consultar.');
      if(admit){
        result.textContent=`Entrada confirmada para ${payload.name}.`;
        name.value='';
        name.focus();
      }else{
        showMatches(payload);
      }
    }catch(error){
      result.textContent=error.name==='TimeoutError'?'Tempo de resposta excedido. Busque o nome novamente antes de liberar a entrada.':error.message;
    }finally{
      busy=false;
      name.readOnly=staffCode.readOnly=search.disabled=false;
    }
  }

  form.addEventListener('submit',event=>{event.preventDefault();if(form.reportValidity())request(false);});
  form.addEventListener('input',()=>{clearSelection();result.textContent='';});
  rg.addEventListener('change',()=>{confirm.disabled=!rg.checked;});
  confirm.addEventListener('click',()=>request(true));
})();

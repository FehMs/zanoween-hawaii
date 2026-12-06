(() => {
  const poster=document.getElementById('inicio');
  const header=document.getElementById('site-header');
  if(poster&&header){
    const updateHeader=()=>{
      const posterVisible=poster.getBoundingClientRect().bottom>0;
      if(header.hidden!==posterVisible)header.hidden=posterVisible;
    };
    window.addEventListener('scroll',updateHeader,{passive:true});
    window.addEventListener('resize',updateHeader);
    window.addEventListener('pageshow',updateHeader);
    if('ResizeObserver' in window)new ResizeObserver(updateHeader).observe(poster);
    updateHeader();
  }

  fetch('/api/site-config',{cache:'no-store',signal:AbortSignal.timeout(10000)}).then(r=>r.ok?r.json():null).then(c=>{
    if(!c)return;
    const set=(selector,text)=>{const el=document.querySelector(selector);if(el&&typeof text==='string')el.textContent=text;};
    set('.headline p',c.tagline);set('.address-note',c.addressNote);
    if(typeof c.venue==='string')document.querySelectorAll('[data-event-venue]').forEach(venue=>{venue.textContent=c.venue;});
    set('#tickets-title',c.ticketsTitle);set('.tickets-intro',c.ticketsIntro);
    if(/^\d{4}-\d{2}-\d{2}$/.test(c.eventDate)){
      const [year,month,day]=c.eventDate.split('-'),date=`${day}.${month}.${year.slice(2)}`;
      document.querySelectorAll('[data-event-date]').forEach(time=>{time.dateTime=c.eventDate;time.textContent=date;});
      set('.tickets-signoff',`Zanoween - Hawaii Edition · ${date}`);
    }
    try {const url=new URL(c.whatsappUrl);if(url.protocol==='https:'&&['chat.whatsapp.com','wa.me'].includes(url.hostname))document.querySelectorAll('a[href*="chat.whatsapp.com"],a[href*="wa.me"]').forEach(a=>{a.href=url.href;});}catch{}
  }).catch(()=>{});
})();

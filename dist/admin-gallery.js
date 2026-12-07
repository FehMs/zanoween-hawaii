(() => {
  const $=id=>document.getElementById(id),form=$('gallery-form');if(!form)return;
  let previewUrls=[],selected=[],photoCount=0,uploading=false,session=0;
  const admin=()=>window.zanoweenAdmin;
  const isVideo=file=>file.type.startsWith('video/'),pendingVideos=new WeakMap();
  const videoTypes=['video/mp4','video/webm','video/quicktime'];
  function videoMetadata(file){
    return new Promise((resolve,reject)=>{
      const video=document.createElement('video'),url=URL.createObjectURL(file);
      const timeout=setTimeout(()=>finish(Error('Não foi possível ler o vídeo. Use MP4, WebM ou MOV compatível com seu navegador.')),15000);
      function cleanup(){clearTimeout(timeout);video.onloadedmetadata=video.onerror=null;video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
      function finish(error){cleanup();reject(error);}
      video.preload='metadata';
      video.onloadedmetadata=()=>{
        const details={duration:video.duration,width:video.videoWidth,height:video.videoHeight};
        if(!Number.isFinite(details.duration)||details.duration<=0||details.duration>60||!details.width||!details.height){finish(Error('Escolha um vídeo de até 60 segundos.'));return;}
        cleanup();resolve(details);
      };
      video.onerror=()=>finish(Error('Não foi possível ler este vídeo. Use MP4, WebM ou MOV compatível com seu navegador.'));
      video.src=url;
    });
  }
  async function uploadVideo(file){
    let pending=pendingVideos.get(file);
    if(!pending||pending.expires<Date.now()){
      const details=await videoMetadata(file);
      pending=await admin().api({action:'prepareVideo',mime:file.type,size:file.size,...details});pendingVideos.set(file,pending);
    }
    if(!pending.uploaded){
      const response=await fetch(pending.uploadUrl,{method:'PUT',headers:{'Content-Type':file.type,'Cache-Control':'max-age=31536000'},body:file,signal:AbortSignal.timeout(180000)});
      if(!response.ok)throw Error('Não foi possível enviar o vídeo. Tente novamente.');
      pending.uploaded=true;
    }
    await admin().api({action:'completeVideo',ticket:pending.ticket});pendingVideos.delete(file);
  }
  function preview(){
    previewUrls.forEach(url=>URL.revokeObjectURL(url));previewUrls=[];
    const container=$('gallery-preview');container.replaceChildren();container.hidden=!selected.length;
    selected.forEach(file=>{
      const item=document.createElement('figure'),image=document.createElement(isVideo(file)?'video':'img'),caption=document.createElement('figcaption');
      const url=URL.createObjectURL(file);previewUrls.push(url);image.src=url;image.alt=`Prévia: ${file.name}`;
      if(isVideo(file)){image.controls=true;image.muted=true;image.playsInline=true;image.preload='metadata';}
      caption.textContent=file.name;item.append(image,caption);container.append(item);
    });
    $('gallery-upload-status').textContent=selected.length?`${selected.length} arquivo${selected.length===1?'':'s'} selecionado${selected.length===1?'':'s'}.`:'';
  }
  form.elements.photo.addEventListener('change',()=>{
    if(uploading)return;
    const files=Array.from(form.elements.photo.files);
    if(files.some(file=>![...videoTypes,'image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024)){
      form.elements.photo.value='';selected=[];preview();admin().notice('Selecione fotos JPG, PNG ou WebP e vídeos MP4, WebM ou MOV de até 20 MB cada.',true);return;
    }
    if(files.length>60-photoCount){
      form.elements.photo.value='';selected=[];preview();admin().notice(`A galeria aceita até 60 stories. Você pode adicionar mais ${Math.max(0,60-photoCount)}.`,true);return;
    }
    selected=files;preview();admin().notice('');
  });
  async function compress(file){
    const bitmap=await createImageBitmap(file);
    try{
      const scale=Math.min(1,2000/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const context=canvas.getContext('2d');context.fillStyle='#faf6ee';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      let quality=.87,data=canvas.toDataURL('image/jpeg',quality);
      while(data.length>2750000&&quality>.4){quality-=.12;data=canvas.toDataURL('image/jpeg',quality);}
      if(data.length>2750000)throw Error('Esta foto ficou muito grande. Escolha uma imagem menor.');
      return {image:data.split(',')[1],mime:'image/jpeg',fit:'contain'};
    }finally{bitmap.close();}
  }
  async function uploadPhoto(file){
    const data={action:'uploadPhoto',...await compress(file)};
    try{await admin().api(data);}
    catch(error){
      // Older deployments still require metadata, even though the form no longer does.
      if(!/Preencha o título e a descrição da foto/.test(error.message))throw error;
      await admin().api({...data,title:'Foto da festa',caption:'',alt:'Foto da festa',published:true});
    }
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();if(uploading)return;
    const files=[...selected],button=event.submitter||form.querySelector('button[type="submit"]'),currentSession=session;
    admin().action(button,async()=>{
      if(!files.length)throw Error('Selecione fotos ou vídeos antes de publicar.');
      if(files.length>60-photoCount)throw Error(`A galeria aceita até 60 stories. Você pode adicionar mais ${Math.max(0,60-photoCount)}.`);
      uploading=true;form.elements.photo.disabled=true;
      const label=button.textContent;let sent=0,failure=null;
      try{
        for(const file of files){
          button.textContent=`Publicando ${sent+1} de ${files.length}…`;
          $('gallery-upload-status').textContent=`Preparando e enviando arquivo ${sent+1} de ${files.length}.`;
          try{if(isVideo(file))await uploadVideo(file);else await uploadPhoto(file);}
          catch(error){throw Error(`${file.name}: ${error.message}`);}
          if(currentSession!==session)break;
          sent++;photoCount++;
        }
      }catch(error){failure=error;}
      finally{
        if(currentSession===session){
          selected=files.slice(sent);preview();
          if(!selected.length)form.reset();
          form.elements.photo.required=!selected.length;
        }
        button.textContent=label;form.elements.photo.disabled=false;uploading=false;
      }
      if(currentSession!==session)return;
      try{await admin().load(false);}catch(error){failure ||= error;}
      if(failure)throw Error(`${sent} de ${files.length} stories publicados. ${failure.message}${selected.length?' Os arquivos pendentes continuam selecionados. Clique em Publicar stories para tentar novamente.':''}`);
      admin().notice(`${sent} stor${sent===1?'y publicado':'ies publicados'}.`);
    });
  });
  function media(photo, controls = false) {
    const video = photo.type === 'video';
    const node = document.createElement(video ? 'video' : 'img');
    if (video) {
      node.controls = controls;
      node.playsInline = true;
      node.preload = controls ? 'metadata' : 'none';
    } else {
      node.alt = photo.alt || 'Registro da festa';
      node.loading = controls ? 'eager' : 'lazy';
    }
    node.src = photo.url;
    return node;
  }

  function editPhoto(photo, video) {
    const { element, dialog } = window.zanoweenUI;
    const edit = element('form', 'stack');
    edit.innerHTML = `
      <label>Título<input name="title" maxlength="90"></label>
      <label>Legenda<textarea name="caption" maxlength="280" rows="3"></textarea></label>
      <label>Descrição alternativa<input name="alt" maxlength="180" required></label>
      <label>Enquadramento<select name="fit"><option value="cover">Preencher o story</option><option value="contain">Mostrar o registro inteiro</option></select><small>Registros horizontais são exibidos por inteiro.</small></label>
      <label class="check-field"><input type="checkbox" name="published"> Publicar no site</label>
      <div class="form-actions"><button type="submit">Salvar alterações</button></div>`;
    const fields = edit.elements;
    fields.title.value = photo.title || '';
    fields.caption.value = photo.caption || '';
    fields.alt.value = photo.alt || (video ? 'Vídeo da festa' : 'Foto da festa');
    fields.fit.value = photo.fit || 'contain';
    fields.published.checked = photo.published;
    const panel = dialog(video ? 'Editar vídeo' : 'Editar foto', edit);
    edit.addEventListener('submit', event => {
      event.preventDefault();
      admin().action(event.submitter, async () => {
        await admin().api({
          action: 'savePhoto', id: photo.id, title: fields.title.value,
          caption: fields.caption.value, alt: fields.alt.value,
          fit: fields.fit.value, published: fields.published.checked
        });
        panel.close();
        await admin().refreshAfterSave('Story atualizado.');
      });
    });
  }

  function render(photos) {
    const { element, icon, badge, empty, button, dialog, confirm } = window.zanoweenUI;
    const list = $('gallery-list');
    photoCount = photos.length;
    $('gallery-count').textContent = photos.length + ' / 60 stories';
    if (!photos.length) {
      const state = empty('image', 'O álbum está vazio', 'Envie fotos ou vídeos para criar os primeiros stories do evento.');
      state.classList.add('panel');
      list.replaceChildren(state);
      return;
    }
    list.replaceChildren(...photos.map((photo, index) => {
      const video = photo.type === 'video';
      const title = photo.title || (video ? 'Vídeo ' : 'Foto ') + (index + 1);
      const card = element('article', 'panel gallery-admin-card');
      const previewButton = element('button', 'gallery-admin-image');
      previewButton.type = 'button';
      previewButton.setAttribute('aria-label', 'Ampliar ' + title);
      const thumb = media(photo);
      if (video) thumb.setAttribute('aria-hidden', 'true');
      if (!video) thumb.addEventListener('load', () => {
        if (thumb.naturalHeight > thumb.naturalWidth) thumb.style.objectFit = photo.fit || 'contain';
      });
      const symbol = element('span', 'preview-icon');
      symbol.innerHTML = icon(video ? 'image' : 'eye');
      previewButton.append(thumb, symbol);
      if (video) previewButton.classList.add('video-thumb');
      previewButton.addEventListener('click', () => {
        const full = element('figure', 'media-viewer');
        const previewMedia = media(photo, true);
        full.append(previewMedia);
        if (photo.caption) full.append(element('figcaption', 'help', photo.caption));
        const panel = dialog(title, full, true);
        if (video) panel.addEventListener('close', () => previewMedia.pause(), { once: true });
      });
      const description = element('div', 'gallery-card-body');
      const heading = element('div', 'section-heading');
      heading.append(element('h3', '', title), badge(photo.published ? 'Publicado' : 'Oculto', photo.published ? 'success' : 'neutral'));
      const actions = element('div', 'gallery-card-actions');
      const move = element('div', 'gallery-move');
      for (const direction of [-1, 1]) {
        const up = direction === -1;
        const control = button('', 'secondary icon-button', event => admin().action(event.currentTarget, async () => {
          await admin().api({ action: 'movePhoto', id: photo.id, direction });
          await admin().refreshAfterSave('Ordem do álbum atualizada.');
          document.getElementById('gallery-item-' + photo.id)?.focus({ preventScroll: true });
        }), up ? 'up' : 'down');
        control.disabled = up ? index === 0 : index === photos.length - 1;
        control.setAttribute('aria-label', (up ? 'Mover para antes: ' : 'Mover para depois: ') + title);
        move.append(control);
      }
      const edit = button('Editar', 'secondary small-button', () => editPhoto(photo, video), 'edit');
      const remove = button('', 'secondary icon-button delete-button', event => admin().action(event.currentTarget, async () => {
        const accepted = await confirm('Remover story?', 'O registro sairá do álbum e deixará de aparecer no site.', 'Remover story', true);
        if (!accepted) return;
        await admin().api({ action: 'deletePhoto', id: photo.id });
        await admin().refreshAfterSave('Story removido da galeria.');
      }), 'trash');
      remove.setAttribute('aria-label', 'Remover ' + title);
      previewButton.id = 'gallery-item-' + photo.id;
      actions.append(move, edit, remove);
      description.append(heading, actions);
      card.append(previewButton, description);
      return card;
    }));
  }

  function clear() {
    session++;
    photoCount = 0;
    selected = [];
    form.reset();
    form.elements.photo.required = true;
    preview();
    $('gallery-list').replaceChildren();
  }

  window.zanoweenGallery = { render, clear };
})();

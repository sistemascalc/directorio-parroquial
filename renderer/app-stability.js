'use strict';
(function(root){
  const clone=value=>JSON.parse(JSON.stringify(value));
  const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

  function generatedId(prefix='reg',factory){
    if(factory)return factory(prefix);
    const uuid=root.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    return `${prefix}_${uuid}`;
  }

  function uniqueId(prefix,used,factory){
    let value;
    do{value=generatedId(prefix,factory);}while(used.has(value));
    used.add(value);
    return value;
  }

  function parishMatchScore(address,parish){
    const snapshot=address?.parishSnapshot||{};
    let score=0;
    if(normalize(snapshot.name||address?.recipientName)===normalize(parish?.name))score+=1;
    if(normalize(snapshot.address) && normalize(snapshot.address)===normalize(parish?.address))score+=8;
    if(String(snapshot.postalCode||address?.postalCode||'').trim() && String(snapshot.postalCode||address?.postalCode||'').trim()===String(parish?.postalCode||'').trim())score+=4;
    const phone=String(snapshot.phone||address?.phone||'').replace(/\D/g,'');
    const parishPhone=String(parish?.phone||'').replace(/\D/g,'');
    if(phone&&parishPhone&&phone===parishPhone)score+=5;
    return score;
  }

  function repairUniqueIds(input,factory){
    const data=clone(input||{parishes:[],addresses:[]});
    data.parishes=Array.isArray(data.parishes)?data.parishes:[];
    data.addresses=Array.isArray(data.addresses)?data.addresses:[];
    let changed=false;
    const usedParishIds=new Set();
    const groups=new Map();

    for(const parish of data.parishes){
      const original=String(parish.id||'').trim();
      if(!original){
        parish.id=uniqueId('par',usedParishIds,factory);
        changed=true;
        continue;
      }
      if(!groups.has(original))groups.set(original,[]);
      groups.get(original).push(parish);
    }

    for(const [original,group] of groups){
      const assignments=[];
      for(let index=0;index<group.length;index++){
        const parish=group[index];
        if(index===0&&!usedParishIds.has(original)){
          parish.id=original;
          usedParishIds.add(original);
        }else{
          parish.id=uniqueId('par',usedParishIds,factory);
          changed=true;
        }
        assignments.push(parish);
      }
      if(group.length>1){
        for(const address of data.addresses.filter(item=>item.parishId===original)){
          let best=assignments[0];
          let bestScore=parishMatchScore(address,best);
          for(const candidate of assignments.slice(1)){
            const score=parishMatchScore(address,candidate);
            if(score>bestScore){best=candidate;bestScore=score;}
          }
          if(address.parishId!==best.id){address.parishId=best.id;changed=true;}
        }
      }
    }

    const usedAddressIds=new Set();
    for(const address of data.addresses){
      const original=String(address.id||'').trim();
      if(!original||usedAddressIds.has(original)){
        address.id=uniqueId('dom',usedAddressIds,factory);
        changed=true;
      }else usedAddressIds.add(original);
    }
    return {data,changed};
  }

  function parishFromForm(documentRef,snapshot){
    const idField=documentRef.getElementById('parishId');
    const id=String(idField?.value||'').trim();
    const existing=snapshot.parishes.find(item=>item.id===id)||{};
    const street=documentRef.getElementById('parishAddress')?.value.trim()||'';
    const colony=documentRef.getElementById('parishColonyMunicipality')?.value.trim()||'';
    return {
      ...existing,
      id,
      name:String(documentRef.getElementById('parishName')?.value||'').trim().replace(/^(?:parroquia\s+de\s+|parroquia\s*:\s*)/i,''),
      streetNumber:street,
      colonyMunicipality:colony,
      address:[street,colony].filter(Boolean).join(', '),
      phone:String(documentRef.getElementById('parishPhone')?.value||'').trim(),
      postalCode:String(documentRef.getElementById('parishPostalCode')?.value||'').trim(),
      state:String(documentRef.getElementById('parishState')?.value||'').trim()
    };
  }

  function addressFromForm(documentRef,snapshot){
    const id=String(documentRef.getElementById('addressId')?.value||'').trim();
    const parishId=String(documentRef.getElementById('addressParish')?.value||'').trim();
    const existing=snapshot.addresses.find(item=>item.id===id)||{};
    const parish=snapshot.parishes.find(item=>item.id===parishId);
    const street=String(documentRef.getElementById('fullAddress')?.value||'').trim();
    const colony=String(documentRef.getElementById('colonyMunicipality')?.value||'').trim();
    const postal=String(documentRef.getElementById('domicilePostalCode')?.value||'').trim();
    return {
      ...existing,
      id,
      recipientName:String(documentRef.getElementById('recipientName')?.value||'').trim().replace(/^(?:parroquia\s+de\s+|parroquia\s*:\s*)/i,''),
      parishId,
      parishSnapshot:parish?{name:parish.name,address:parish.address||'',phone:parish.phone||'',postalCode:parish.postalCode||''}:(existing.parishSnapshot||{}),
      streetNumber:street,
      colonyMunicipality:colony,
      postalCode:postal,
      fullAddress:[street,colony,postal?`C.P. ${postal}`:''].filter(Boolean).join('\n'),
      sector:String(documentRef.getElementById('sector')?.value||'').trim(),
      phone:String(documentRef.getElementById('recipientPhone')?.value||'').trim(),
      reference:String(documentRef.getElementById('reference')?.value||'').trim(),
      date:String(documentRef.getElementById('recordDate')?.value||'').trim()
    };
  }

  function completeParish(record){
    return !!(record.id&&record.name&&record.streetNumber&&record.colonyMunicipality&&record.postalCode&&record.state);
  }
  function completeAddress(record){
    return !!(record.id&&record.recipientName&&record.parishId&&record.streetNumber&&record.colonyMunicipality&&/^\d{5}$/.test(record.postalCode)&&record.sector&&record.date);
  }

  const exported={generatedId,repairUniqueIds,parishFromForm,addressFromForm,completeParish,completeAddress,parishMatchScore};
  if(typeof module==='object'&&module.exports){module.exports=exported;return;}
  root.AppStability=exported;

  let booted=false;
  function boot(){
    if(booted)return;
    booted=true;
    const documentRef=root.document;
    const local=root.directoryLocal;
    const store=root.directoryStore;
    if(!documentRef||!store)return;

    const toast=message=>root.showToast?.(message);
    const status=(message,ok=true)=>{
      const el=documentRef.getElementById('localSaveStatus');
      if(!el)return;
      el.textContent=message;
      el.style.color=ok?'':'#ffd2cc';
    };
    const snapshot=()=>store.snapshot();
    let committing=false;
    let parishTimer=null,addressTimer=null;
    let parishSaving=false,addressSaving=false;
    const draftKey='directorio-form-drafts-v3';

    function commit(before,after,message){
      if(same(before,after))return before;
      if(committing)return before;
      committing=true;
      status('Guardando automáticamente…');
      try{
        let saved;
        if(local)saved=local.request('commit',{before,after});
        else{
          localStorage.setItem('domicilios_parroquias_v1',JSON.stringify(after.parishes));
          localStorage.setItem('domicilios_registros_v1',JSON.stringify(after.addresses));
          saved=after;
        }
        store.apply(saved);
        const time=new Intl.DateTimeFormat('es-MX',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date());
        status(`✓ ${message} · ${time}`);
        root.dispatchEvent(new Event('directory-changed'));
        renderPrintableParishes();
        return saved;
      }catch(error){
        status('⚠ No se pudo guardar: '+error.message,false);
        console.error('Guardado automático:',error);
        return before;
      }finally{committing=false;}
    }

    function ensureFormId(hiddenId,prefix){
      const field=documentRef.getElementById(hiddenId);
      if(!field)return '';
      if(!String(field.value||'').trim())field.value=generatedId(prefix);
      updateIdDisplay();
      return field.value;
    }

    function updateIdDisplay(){
      const field=documentRef.getElementById('parishUniqueId');
      const hidden=documentRef.getElementById('parishId');
      if(field)field.value=String(hidden?.value||'').trim()||'Se generará al comenzar la captura';
    }

    function installIdDisplay(){
      if(documentRef.getElementById('parishUniqueId'))return;
      const name=documentRef.getElementById('parishName');
      const group=name?.closest('.form-group');
      if(!group)return;
      const holder=documentRef.createElement('div');
      holder.className='form-group full';
      holder.innerHTML='<label for="parishUniqueId">ID único de la parroquia</label><input id="parishUniqueId" readonly tabindex="-1" style="background:#f3f7f5;color:#466057" /><div class="hint">Se genera automáticamente y nunca cambia al editar la parroquia.</div>';
      group.after(holder);
      updateIdDisplay();
    }

    function saveDraft(){
      const ids=['parishId','parishName','parishAddress','parishColonyMunicipality','parishPhone','parishPostalCode','parishState','addressId','recipientName','recordDate','domicileParishState','domicileParishSearch','addressParish','fullAddress','colonyMunicipality','domicilePostalCode','sector','recipientPhone','reference'];
      const data={};
      for(const id of ids){const el=documentRef.getElementById(id);if(el)data[id]=el.value;}
      try{localStorage.setItem(draftKey,JSON.stringify(data));}catch{}
    }

    function restoreDraft(){
      let draft={};
      try{draft=JSON.parse(localStorage.getItem(draftKey)||'{}');}catch{}
      const parishForm=documentRef.getElementById('parishForm');
      const addressForm=documentRef.getElementById('addressForm');
      const parishEmpty=!documentRef.getElementById('parishName')?.value;
      const addressEmpty=!documentRef.getElementById('recipientName')?.value;
      for(const [id,value] of Object.entries(draft)){
        const el=documentRef.getElementById(id);
        if(!el)continue;
        if(id.startsWith('parish')&&id!=='parishId'&&!parishEmpty)continue;
        if(['addressId','recipientName','recordDate','domicileParishState','domicileParishSearch','addressParish','fullAddress','colonyMunicipality','domicilePostalCode','sector','recipientPhone','reference'].includes(id)&&!addressEmpty)continue;
        el.value=value;
      }
      parishForm?.dispatchEvent(new Event('change',{bubbles:true}));
      addressForm?.dispatchEvent(new Event('change',{bubbles:true}));
      updateIdDisplay();
    }

    function saveParish(){
      clearTimeout(parishTimer);
      if(parishSaving)return false;
      const form=documentRef.getElementById('parishForm');
      if(!form)return false;
      ensureFormId('parishId','par');
      const before=snapshot();
      const record=parishFromForm(documentRef,before);
      if(!completeParish(record)){saveDraft();return false;}
      const addressKey=normalize(record.address);
      const duplicate=before.parishes.find(item=>item.id!==record.id&&normalize(item.address)===addressKey);
      if(duplicate){status(`⚠ Esa dirección ya pertenece a ${duplicate.name}`,false);return false;}
      const after=clone(before);
      const index=after.parishes.findIndex(item=>item.id===record.id);
      if(index>=0)after.parishes[index]={...after.parishes[index],...record,id:after.parishes[index].id};
      else after.parishes.push(record);
      parishSaving=true;
      try{commit(before,after,index>=0?'Parroquia actualizada automáticamente':'Parroquia guardada automáticamente');}
      finally{parishSaving=false;}
      return true;
    }

    function saveAddress(){
      clearTimeout(addressTimer);
      if(addressSaving)return false;
      const form=documentRef.getElementById('addressForm');
      if(!form)return false;
      ensureFormId('addressId','dom');
      const before=snapshot();
      const record=addressFromForm(documentRef,before);
      if(!completeAddress(record)){saveDraft();return false;}
      const after=clone(before);
      const index=after.addresses.findIndex(item=>item.id===record.id);
      if(index>=0)after.addresses[index]={...after.addresses[index],...record,id:after.addresses[index].id};
      else after.addresses.unshift(record);
      addressSaving=true;
      try{commit(before,after,index>=0?'Domicilio actualizado automáticamente':'Domicilio guardado automáticamente');}
      finally{addressSaving=false;}
      return true;
    }

    function scheduleParish(){
      ensureFormId('parishId','par');
      saveDraft();
      clearTimeout(parishTimer);
      parishTimer=setTimeout(saveParish,900);
    }
    function scheduleAddress(){
      ensureFormId('addressId','dom');
      saveDraft();
      clearTimeout(addressTimer);
      addressTimer=setTimeout(saveAddress,900);
    }
    function flush(){saveParish();saveAddress();}

    function ensureUniqueRecords(){
      const before=snapshot();
      const repaired=repairUniqueIds(before);
      if(repaired.changed){
        commit(before,repaired.data,'IDs únicos reparados');
        toast('Se corrigieron identificadores repetidos sin mezclar parroquias.');
      }
    }

    function installAutosave(){
      const parishForm=documentRef.getElementById('parishForm');
      const addressForm=documentRef.getElementById('addressForm');
      for(const event of ['input','change']){
        parishForm?.addEventListener(event,scheduleParish);
        addressForm?.addEventListener(event,scheduleAddress);
      }
      parishForm?.addEventListener('submit',()=>clearTimeout(parishTimer),true);
      addressForm?.addEventListener('submit',()=>clearTimeout(addressTimer),true);
      parishForm?.addEventListener('reset',()=>{clearTimeout(parishTimer);setTimeout(updateIdDisplay,0);});
      addressForm?.addEventListener('reset',()=>clearTimeout(addressTimer));
      root.addEventListener('beforeunload',flush);
      documentRef.addEventListener('visibilitychange',()=>{if(documentRef.visibilityState==='hidden')flush();});
      root.addEventListener('blur',flush);
    }

    function installDebouncedSearch(){
      const actions={
        directorySearch:()=>root.renderParishDirectory?.(),
        domicileParishSearch:()=>root.renderAddressParishOptions?.(),
        manageAddressSearch:()=>root.renderAddresses?.(),
        searchText:()=>{root.renderSearchResults?.();renderPrintableParishes();}
      };
      const timers=new Map();
      documentRef.addEventListener('input',event=>{
        const action=actions[event.target?.id];
        if(!action)return;
        event.stopImmediatePropagation();
        clearTimeout(timers.get(event.target.id));
        timers.set(event.target.id,setTimeout(action,180));
      },true);
    }

    function installRefreshButton(){
      if(documentRef.getElementById('refreshDirectory'))return;
      const nav=documentRef.querySelector('.nav-links');
      if(!nav)return;
      const button=documentRef.createElement('button');
      button.id='refreshDirectory';
      button.type='button';
      button.className='nav-btn';
      button.textContent='↻ Guardar y actualizar';
      nav.insertBefore(button,nav.firstChild);
      button.addEventListener('click',async()=>{
        button.disabled=true;
        const previous=button.textContent;
        button.textContent='Actualizando…';
        try{
          flush();
          if(local){const loaded=local.request('load').data;store.apply(loaded);}
          if(root.parishCloud){
            try{await root.parishCloud.sync();}catch{}
            if(local){const loaded=local.request('load').data;store.apply(loaded);}
          }
          renderPrintableParishes();
          status('✓ Datos guardados y pantalla actualizada');
          toast('Datos guardados y directorio actualizado.');
        }finally{button.disabled=false;button.textContent=previous;}
      });
    }

    function ensureParishPrintHost(){
      let section=documentRef.getElementById('printableParishesSection');
      if(section)return section;
      const results=documentRef.getElementById('searchResults');
      if(!results)return null;
      section=documentRef.createElement('section');
      section.id='printableParishesSection';
      section.style.cssText='margin:0 0 18px';
      results.before(section);
      section.addEventListener('click',event=>{
        const button=event.target.closest('[data-print-parish]');
        if(button)root.printParishEnvelope?.(button.dataset.printParish);
      });
      return section;
    }

    function renderPrintableParishes(){
      const panel=documentRef.getElementById('panel-search');
      const section=ensureParishPrintHost();
      if(!section||!panel?.classList.contains('active'))return;
      const data=snapshot();
      const query=normalize(documentRef.getElementById('searchText')?.value);
      const state=String(documentRef.getElementById('searchState')?.value||'');
      const parishId=String(documentRef.getElementById('searchParish')?.value||'');
      let items=data.parishes.filter(parish=>{
        const text=normalize([parish.name,parish.address,parish.postalCode,parish.phone,parish.state].join(' '));
        return (!query||text.includes(query))&&(!state||parish.state===state)&&(!parishId||parish.id===parishId);
      }).sort((a,b)=>String(a.name).localeCompare(String(b.name),'es'));
      const total=items.length;
      const limit=query||state||parishId?100:25;
      items=items.slice(0,limit);
      const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
      section.innerHTML=`<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px"><strong>Parroquias disponibles para imprimir</strong><span class="tag">${total} parroquias</span></div>`+
        (items.length?items.map(parish=>`<article class="address-card" style="margin-bottom:10px"><div class="address-top"><div><h4>${esc(parish.name)}</h4><div class="address-meta"><div><strong>Dirección:</strong> ${esc(parish.address||'Sin dirección')}</div><div><strong>C.P.:</strong> ${esc(parish.postalCode||'—')}</div><div style="font-size:.75rem;color:#718079;margin-top:5px">ID: ${esc(parish.id)}</div></div></div><div class="address-side"><span class="tag">${esc(parish.state||'Sin estado')}</span><button class="btn btn-primary btn-sm" type="button" data-print-parish="${esc(parish.id)}">🖨 Imprimir sobre</button></div></div></article>`).join(''):'<div class="empty">No hay parroquias que coincidan con los filtros.</div>')+
        (total>limit?`<div class="hint">Se muestran ${limit} de ${total}. Escribe el nombre o selecciona el estado para encontrar una parroquia específica.</div>`:'');
    }

    function installPrintableParishes(){
      ensureParishPrintHost();
      for(const id of ['searchText','searchState','searchParish'])documentRef.getElementById(id)?.addEventListener('change',renderPrintableParishes);
      documentRef.querySelectorAll('[data-tab="search"]').forEach(button=>button.addEventListener('click',()=>setTimeout(renderPrintableParishes,0)));
      root.addEventListener('directory-changed',renderPrintableParishes);
    }

    installIdDisplay();
    ensureUniqueRecords();
    restoreDraft();
    installAutosave();
    installDebouncedSearch();
    installRefreshButton();
    installPrintableParishes();
    updateIdDisplay();
  }

  if(root.document?.readyState==='loading')root.document.addEventListener('DOMContentLoaded',boot,{once:true});
  else setTimeout(boot,0);
})(typeof window==='object'?window:globalThis);

'use strict';
(function(){
  function loadStability(){
    if(window.AppStability)return;
    const script=document.createElement('script');
    script.src='app-stability.js';
    script.async=false;
    script.onerror=()=>console.error('No se pudo cargar app-stability.js');
    document.head.append(script);
  }
  loadStability();

  const api=window.parishCloud;
  const store=window.directoryStore;
  const button=document.getElementById('cloudSettings');
  const status=document.getElementById('cloudStatus');
  let busy=false;
  let dirty=false;
  let pendingData=null;
  let refreshTimer=null;
  let lastConflictCount=0;
  const forms=['parishForm','addressForm'].map(id=>document.getElementById(id)).filter(Boolean);
  const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');

  function formsFocused(){return forms.some(form=>form.contains(document.activeElement));}
  function scheduleApply(data){
    pendingData=data||pendingData;
    if(!pendingData||dirty||formsFocused()||window.isEnvelopePrinting?.())return;
    clearTimeout(refreshTimer);
    refreshTimer=setTimeout(()=>{
      if(!pendingData||dirty||formsFocused())return;
      const next=pendingData;
      pendingData=null;
      try{
        if(JSON.stringify(store.snapshot())!==JSON.stringify(next))store.apply(next);
      }catch(error){console.error('Actualización visual:',error);}
    },120);
  }

  forms.forEach(form=>{
    form.addEventListener('input',()=>{dirty=true;});
    form.addEventListener('change',()=>{dirty=true;});
    form.addEventListener('submit',()=>{dirty=false;setTimeout(()=>scheduleApply(),0);});
    form.addEventListener('reset',()=>{dirty=false;setTimeout(()=>scheduleApply(),0);});
    form.addEventListener('focusout',()=>setTimeout(()=>{
      if(!formsFocused()){
        dirty=false;
        scheduleApply();
      }
    },0));
  });
  window.addEventListener('directory-changed',()=>{
    dirty=false;
    scheduleApply();
  });

  if(!api){
    if(button)button.hidden=true;
    return;
  }

  const dialog=document.createElement('dialog');
  dialog.style.cssText='border:0;border-radius:16px;padding:24px;width:min(560px,92vw);color:#14382c';
  dialog.innerHTML=`<h3>Sincronización por internet</h3><p>Los cambios se guardan primero en esta computadora y después se envían automáticamente a la otra PC.</p>
  <form id="cloudForm">
  <label>URL del proyecto Supabase<input id="cloudUrl" type="url" required style="width:100%;margin:6px 0 12px"></label>
  <label>Clave pública publishable o anon<input id="cloudKey" required autocomplete="off" style="width:100%;margin:6px 0 12px"></label>
  <label>Correo de la oficina<input id="cloudEmail" type="email" required autocomplete="username" style="width:100%;margin:6px 0 12px"></label>
  <label>Contraseña<input id="cloudPassword" type="password" required autocomplete="current-password" style="width:100%;margin:6px 0 12px"></label>
  <p id="cloudError" role="status"></p><div style="display:flex;gap:8px;flex-wrap:wrap">
  <button id="cloudConnect" class="btn btn-primary">Conectar</button><button id="cloudSync" type="button" class="btn btn-secondary">Sincronizar ahora</button>
  <button id="cloudConflicts" type="button" class="btn btn-danger" hidden>Revisar conflictos</button>
  <button id="cloudBackup" type="button" class="btn btn-secondary">Respaldar datos e historial</button><button id="cloudDisconnect" type="button" class="btn btn-secondary">Pausar conexión</button><button id="cloudCancel" type="button" class="btn btn-secondary">Cerrar</button></div></form>`;
  document.body.append(dialog);
  const field=id=>dialog.querySelector('#'+id);
  const error=field('cloudError');

  const conflictDialog=document.createElement('dialog');
  conflictDialog.style.cssText='border:0;border-radius:16px;padding:24px;width:min(760px,94vw);max-height:86vh;overflow:auto;color:#14382c';
  conflictDialog.innerHTML=`<h3>Revisar cambios en conflicto</h3><p>Tu edición permanece guardada. Elige qué versión debe quedar.</p><div id="conflictList"></div><div style="margin-top:16px"><button type="button" class="btn btn-secondary" id="conflictClose">Cerrar</button></div>`;
  document.body.append(conflictDialog);
  const conflictList=conflictDialog.querySelector('#conflictList');
  conflictDialog.querySelector('#conflictClose').onclick=()=>conflictDialog.close();

  function show(info){
    const pending=info.pending?` · ${info.pending} pendiente${info.pending===1?'':'s'}`:'';
    const conflicts=info.conflicts?` · ⚠ ${info.conflicts} cambio${info.conflicts===1?'':'s'} por revisar`:'';
    const recovered=info.recovery?' · datos recuperados':'';
    status.textContent=info.message+pending+conflicts+recovered;
    status.title=info.realtime?'Conexión en tiempo real activa':'Comprobación automática cada 30 segundos';
    field('cloudConflicts').hidden=!info.conflicts;
    field('cloudConflicts').textContent=info.conflicts?`Revisar conflictos (${info.conflicts})`:'Revisar conflictos';
    button.textContent=info.conflicts?`Sincronización ⚠ ${info.conflicts}`:'Sincronización';
  }

  function describeValues(patch,remote){
    const keys=Object.keys(patch||{}).filter(key=>!['_syncUpdatedAt','verification','parishSnapshot'].includes(key));
    if(!keys.length)return '<div style="color:#667c73">Sin campos de texto para comparar.</div>';
    return keys.map(key=>`<div style="display:grid;grid-template-columns:120px 1fr 1fr;gap:8px;padding:6px 0;border-bottom:1px solid #edf1ef"><strong>${esc(key)}</strong><span><small>Tu cambio</small><br>${esc(patch[key]??'')}</span><span><small>Otra PC</small><br>${esc(remote?.[key]??'')}</span></div>`).join('');
  }

  async function renderConflicts(open=false){
    const items=await api.conflicts();
    if(!items.length){
      conflictList.innerHTML='<p>No hay conflictos pendientes.</p>';
      if(conflictDialog.open)conflictDialog.close();
      return;
    }
    conflictList.innerHTML=items.map(item=>{
      const title=item.remote?.name||item.remote?.recipientName||item.localPatch?.name||item.localPatch?.recipientName||item.recordId;
      return `<article style="border:1px solid #e1e9e5;border-radius:14px;padding:14px;margin:12px 0"><strong>${item.kind==='parishes'?'Parroquia':'Domicilio'}: ${esc(title)}</strong><div style="font-size:12px;color:#667c73;margin-top:4px">Tu edición sigue guardada en esta computadora.</div><div style="margin-top:10px;overflow:auto">${item.localDeleted?'<strong>Tu cambio solicita eliminar este registro.</strong>':describeValues(item.localPatch,item.remote)}</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn btn-primary" type="button" data-conflict="${item.id}" data-choice="local">Conservar mi cambio</button><button class="btn btn-secondary" type="button" data-conflict="${item.id}" data-choice="remote">Conservar cambio de la otra computadora</button></div></article>`;
    }).join('');
    conflictList.querySelectorAll('[data-conflict]').forEach(control=>control.onclick=async()=>{
      conflictList.querySelectorAll('button').forEach(item=>item.disabled=true);
      try{
        const result=await api.resolveConflict({id:Number(control.dataset.conflict),choice:control.dataset.choice});
        show(result.status);
        if(result.data)scheduleApply(result.data);
        await renderConflicts(false);
        if(control.dataset.choice==='local')await api.sync();
      }catch(exception){
        alert('No se pudo resolver el conflicto: '+exception.message);
        conflictList.querySelectorAll('button').forEach(item=>item.disabled=false);
      }
    });
    if(open&&!conflictDialog.open)conflictDialog.showModal();
  }

  api.onChange(({status:info,data})=>{
    show(info);
    if(data)scheduleApply(data);
    if(info.conflicts>lastConflictCount)renderConflicts(true).catch(()=>{});
    lastConflictCount=info.conflicts||0;
  });

  window.addEventListener('online',()=>api.sync());
  button.addEventListener('click',()=>{if(!dialog.open)dialog.showModal();});
  field('cloudCancel').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{field('cloudPassword').value='';});
  field('cloudForm').addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy)return;
    busy=true;
    field('cloudConnect').disabled=true;
    error.textContent='Conectando…';
    try{
      show(await api.connect({url:field('cloudUrl').value.trim(),key:field('cloudKey').value.trim(),email:field('cloudEmail').value.trim(),password:field('cloudPassword').value}));
      dialog.close();
    }catch(exception){error.textContent=exception.message;}
    finally{busy=false;field('cloudConnect').disabled=false;field('cloudPassword').value='';}
  });
  field('cloudSync').onclick=()=>api.sync().then(show).catch(exception=>{error.textContent=exception.message;});
  field('cloudDisconnect').onclick=()=>api.disconnect().then(info=>{show(info);dialog.close();}).catch(exception=>{error.textContent=exception.message;});
  field('cloudBackup').onclick=()=>api.backup().then(file=>{error.textContent='Respaldo creado: '+file;}).catch(exception=>{error.textContent=exception.message;});
  field('cloudConflicts').onclick=()=>renderConflicts(true).catch(exception=>{error.textContent=exception.message;});

  api.status().then(info=>{
    show(info);
    lastConflictCount=info.conflicts||0;
    field('cloudUrl').value=info.defaults.url;
    field('cloudKey').value=info.defaults.key;
    field('cloudEmail').value=info.email;
    if(info.conflicts)renderConflicts(false).catch(()=>{});
  }).catch(exception=>{status.textContent=exception.message;});
})();

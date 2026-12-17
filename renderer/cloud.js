'use strict';
(function(){
  const api=window.parishCloud;
  const store=window.directoryStore;
  const button=document.getElementById('cloudSettings');
  const status=document.getElementById('cloudStatus');
  let busy=false,deferred=false,dirty=false,lastConflictCount=0,repairBusy=false,repairModulePromise=null;
  const forms=['parishForm','addressForm'].map(id=>document.getElementById(id));
  forms.forEach(form=>{
    form?.addEventListener('focusin',()=>{dirty=true;});
    form?.addEventListener('input',()=>{dirty=true;});
    form?.addEventListener('change',()=>{dirty=true;});
    form?.addEventListener('reset',()=>{dirty=false;});
  });
  window.addEventListener('directory-changed',()=>{dirty=false;updateParishCounter();});
  const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
  const clone=value=>JSON.parse(JSON.stringify(value));

  function updateParishCounter(){
    const counter=document.getElementById('statParishes');
    if(!counter||!store)return;
    try{counter.textContent=store.snapshot().parishes.length;}
    catch{}
  }

  function readLegacy(key){
    try{
      const value=JSON.parse(localStorage.getItem(key)||'[]');
      return Array.isArray(value)?value:[];
    }catch{return [];}
  }

  function mergeById(recovery,current){
    const result={parishes:[],addresses:[]};
    for(const kind of ['parishes','addresses']){
      const map=new Map((recovery[kind]||[]).filter(item=>item?.id).map(item=>[item.id,clone(item)]));
      for(const item of current[kind]||[])if(item?.id)map.set(item.id,clone(item));
      result[kind]=[...map.values()];
    }
    return result;
  }

  function recoverLegacyLocalStorage(){
    if(!window.directoryLocal||!store)return false;
    try{
      const before=window.directoryLocal.request('load').data;
      const legacy={
        parishes:readLegacy('domicilios_parroquias_v1'),
        addresses:readLegacy('domicilios_registros_v1')
      };
      const shouldRecover=before.parishes.length<5&&legacy.parishes.length>=50&&legacy.parishes.length>=before.parishes.length+20;
      if(!shouldRecover)return false;
      const after=mergeById(legacy,before);
      const saved=window.directoryLocal.request('commit',{before,after});
      store.apply(saved);
      window.showToast?.(`Se recuperaron ${saved.parishes.length} parroquias guardadas anteriormente.`);
      updateParishCounter();
      return true;
    }catch(error){
      console.error('No se pudieron recuperar los datos anteriores:',error);
      return false;
    }
  }

  function loadRepairModule(){
    if(window.ParishRepair)return Promise.resolve(window.ParishRepair);
    if(repairModulePromise)return repairModulePromise;
    repairModulePromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='parish-repair.js';
      script.onload=()=>window.ParishRepair?resolve(window.ParishRepair):reject(Error('No se cargó el reparador de datos.'));
      script.onerror=()=>reject(Error('No se pudo cargar el reparador de datos.'));
      document.head.append(script);
    });
    return repairModulePromise;
  }

  async function repairKnownParishes({notify=true}={}){
    if(repairBusy||!window.directoryLocal||!store)return false;
    repairBusy=true;
    try{
      const repair=await loadRepairModule();
      const before=window.directoryLocal.request('load').data;
      const after=clone(before);
      const result=repair.apply(after);
      if(!result.changed){updateParishCounter();return false;}
      const saved=window.directoryLocal.request('commit',{before,after});
      store.apply(saved);
      updateParishCounter();
      if(notify)window.showToast?.('Se separaron y corrigieron los registros de Santo Niño de Atocha.');
      return true;
    }catch(error){
      console.error('No se pudo reparar el directorio:',error);
      return false;
    }finally{repairBusy=false;}
  }

  recoverLegacyLocalStorage();
  updateParishCounter();
  setInterval(updateParishCounter,1000);

  if(!api){
    if(button)button.hidden=true;
    repairKnownParishes();
    return;
  }

  const dialog=document.createElement('dialog');
  dialog.style.cssText='border:0;border-radius:16px;padding:24px;width:min(560px,92vw);color:#14382c';
  dialog.innerHTML=`<h3>Sincronización por internet</h3><p>Los cambios se guardan primero en esta computadora. Con internet se envían automáticamente a la otra PC.</p>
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
  conflictDialog.innerHTML=`<h3>Revisar cambios en conflicto</h3>
    <p>Tu edición está guardada y no se descartará. Elige cuál versión debe quedar para cada registro.</p>
    <div id="conflictList"></div>
    <div style="margin-top:16px"><button type="button" class="btn btn-secondary" id="conflictClose">Cerrar</button></div>`;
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
    updateParishCounter();
  }

  async function refresh(){
    if(!deferred||dirty||window.isEnvelopePrinting?.())return;
    deferred=false;
    const data=window.directoryLocal.request('load').data;
    if(JSON.stringify(store.snapshot())!==JSON.stringify(data))store.apply(data);
    const repaired=await repairKnownParishes({notify:false});
    updateParishCounter();
    if(repaired)api.sync().catch(()=>{});
  }

  function describeValues(patch,remote){
    const keys=Object.keys(patch||{}).filter(key=>!['_syncUpdatedAt','verification','parishSnapshot'].includes(key));
    if(!keys.length)return '<div style="color:#667c73">Sin campos de texto para comparar.</div>';
    return keys.map(key=>`<div style="display:grid;grid-template-columns:120px 1fr 1fr;gap:8px;padding:6px 0;border-bottom:1px solid #edf1ef">
      <strong>${esc(key)}</strong><span><small>Tu cambio</small><br>${esc(patch[key]??'')}</span><span><small>Otra PC</small><br>${esc(remote?.[key]??'')}</span></div>`).join('');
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
      return `<article style="border:1px solid #e1e9e5;border-radius:14px;padding:14px;margin:12px 0">
        <div style="display:flex;justify-content:space-between;gap:10px;align-items:start;flex-wrap:wrap">
          <div><strong>${item.kind==='parishes'?'Parroquia':'Domicilio'}: ${esc(title)}</strong><div style="font-size:12px;color:#667c73;margin-top:4px">Tu edición fue conservada para revisión.</div></div>
        </div>
        <div style="margin-top:10px;overflow:auto">${item.localDeleted?'<strong>Tu cambio solicita eliminar este registro.</strong>':describeValues(item.localPatch,item.remote)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          <button class="btn btn-primary" type="button" data-conflict="${item.id}" data-choice="local">Conservar mi cambio</button>
          <button class="btn btn-secondary" type="button" data-conflict="${item.id}" data-choice="remote">Conservar cambio de la otra computadora</button>
        </div>
      </article>`;
    }).join('');
    conflictList.querySelectorAll('[data-conflict]').forEach(control=>control.onclick=async()=>{
      const id=Number(control.dataset.conflict);
      const choice=control.dataset.choice;
      conflictList.querySelectorAll('button').forEach(item=>item.disabled=true);
      try{
        const result=await api.resolveConflict({id,choice});
        show(result.status);
        if(result.data){deferred=true;refresh();}
        await renderConflicts(false);
        if(choice==='local')await api.sync();
      }catch(exception){
        alert('No se pudo resolver el conflicto: '+exception.message);
        conflictList.querySelectorAll('button').forEach(item=>item.disabled=false);
      }
    });
    if(open&&!conflictDialog.open)conflictDialog.showModal();
  }

  api.onChange(({status:info,data})=>{
    show(info);
    if(data){deferred=true;refresh();}
    if(info.conflicts>lastConflictCount)renderConflicts(true).catch(()=>{});
    lastConflictCount=info.conflicts||0;
  });

  setInterval(()=>refresh(),700);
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
      show(await api.connect({
        url:field('cloudUrl').value.trim(),
        key:field('cloudKey').value.trim(),
        email:field('cloudEmail').value.trim(),
        password:field('cloudPassword').value
      }));
      dialog.close();
    }catch(exception){error.textContent=exception.message;}
    finally{
      busy=false;
      field('cloudConnect').disabled=false;
      field('cloudPassword').value='';
    }
  });
  field('cloudSync').onclick=()=>api.sync().then(show).catch(exception=>{error.textContent=exception.message;});
  field('cloudDisconnect').onclick=()=>api.disconnect().then(info=>{show(info);dialog.close();}).catch(exception=>{error.textContent=exception.message;});
  field('cloudBackup').onclick=()=>api.backup().then(file=>{error.textContent='Respaldo creado: '+file;}).catch(exception=>{error.textContent=exception.message;});
  field('cloudConflicts').onclick=()=>renderConflicts(true).catch(exception=>{error.textContent=exception.message;});

  api.status().then(async info=>{
    show(info);
    lastConflictCount=info.conflicts||0;
    field('cloudUrl').value=info.defaults.url;
    field('cloudKey').value=info.defaults.key;
    field('cloudEmail').value=info.email;
    if(info.conflicts)renderConflicts(false).catch(()=>{});
    recoverLegacyLocalStorage();
    const repaired=await repairKnownParishes();
    updateParishCounter();
    if(repaired&&info.enabled)api.sync().catch(()=>{});
  }).catch(exception=>{
    status.textContent=exception.message;
    recoverLegacyLocalStorage();
    repairKnownParishes();
    updateParishCounter();
  });
})();

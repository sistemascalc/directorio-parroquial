'use strict';
(function(){
  const api=window.parishCloud,store=window.directoryStore,button=document.getElementById('cloudSettings'),status=document.getElementById('cloudStatus');
  if(!api){button.hidden=true;return;}
  let busy=false,deferred=false,dirty=false;
  const forms=['parishForm','addressForm'].map(id=>document.getElementById(id));
  forms.forEach(f=>{f.addEventListener('focusin',()=>{dirty=true;});f.addEventListener('input',()=>{dirty=true;});f.addEventListener('change',()=>{dirty=true;});f.addEventListener('reset',()=>{dirty=false;});});
  window.addEventListener('directory-changed',()=>{dirty=false;});
  const dialog=document.createElement('dialog');dialog.style.cssText='border:0;border-radius:16px;padding:24px;width:min(520px,90vw);color:#14382c';
  dialog.innerHTML=`<h3>Sincronización por internet</h3><p>Usa el mismo proyecto y usuario de la oficina en las dos computadoras. Los cambios se guardan también sin internet.</p>
  <form id="cloudForm">
  <label>URL del proyecto Supabase<input id="cloudUrl" type="url" required style="width:100%;margin:6px 0 12px"></label>
  <label>Clave pública publishable o anon<input id="cloudKey" required autocomplete="off" style="width:100%;margin:6px 0 12px"></label>
  <label>Correo de la oficina<input id="cloudEmail" type="email" required autocomplete="username" style="width:100%;margin:6px 0 12px"></label>
  <label>Contraseña<input id="cloudPassword" type="password" required autocomplete="current-password" style="width:100%;margin:6px 0 12px"></label>
  <p id="cloudError" role="status"></p><div style="display:flex;gap:8px;flex-wrap:wrap">
  <button id="cloudConnect" class="btn btn-primary">Conectar</button><button id="cloudSync" type="button" class="btn btn-secondary">Sincronizar ahora</button>
  <button id="cloudBackup" type="button" class="btn btn-secondary">Respaldar datos e historial</button><button id="cloudDisconnect" type="button" class="btn btn-secondary">Pausar conexión</button><button id="cloudCancel" type="button" class="btn btn-secondary">Cerrar</button></div></form>`;
  document.body.append(dialog);const field=id=>dialog.querySelector('#'+id),error=field('cloudError');
  function show(info){status.textContent=info.message+(info.pending?` · ${info.pending} pendientes`:'')+(info.conflicts?` · ${info.conflicts} cambios/duplicados conservados en historial`:'');status.title=info.realtime?'Conexión en tiempo real activa':'Comprobación automática cada 30 segundos';}
  function refresh(){if(!deferred||dirty||window.isEnvelopePrinting?.())return;deferred=false;const data=window.directoryLocal.request('load').data;if(JSON.stringify(store.snapshot())!==JSON.stringify(data))store.apply(data);}
  api.onChange(({status:info,data})=>{show(info);if(data){deferred=true;refresh();}});
  setInterval(refresh,700);window.addEventListener('online',()=>api.sync());
  button.addEventListener('click',()=>{if(!dialog.open)dialog.showModal();});field('cloudCancel').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{field('cloudPassword').value='';});
  field('cloudForm').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;busy=true;field('cloudConnect').disabled=true;error.textContent='Conectando…';
    try{show(await api.connect({url:field('cloudUrl').value.trim(),key:field('cloudKey').value.trim(),email:field('cloudEmail').value.trim(),password:field('cloudPassword').value}));dialog.close();}
    catch(e){error.textContent=e.message;}finally{busy=false;field('cloudConnect').disabled=false;field('cloudPassword').value='';}
  });
  field('cloudSync').onclick=()=>api.sync().then(show).catch(e=>{error.textContent=e.message;});
  field('cloudDisconnect').onclick=()=>api.disconnect().then(info=>{show(info);dialog.close();}).catch(e=>{error.textContent=e.message;});
  field('cloudBackup').onclick=()=>api.backup().then(file=>{error.textContent='Respaldo creado: '+file;}).catch(e=>{error.textContent=e.message;});
  api.status().then(info=>{show(info);field('cloudUrl').value=info.defaults.url;field('cloudKey').value=info.defaults.key;field('cloudEmail').value=info.email;}).catch(e=>{status.textContent=e.message;});
})();

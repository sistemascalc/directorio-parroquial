'use strict';
(function(){
  const api=window.parishUpdates;if(!api)return;
  const area=document.createElement('small');area.style.cssText='display:block;font-size:11px;opacity:.9;margin-top:4px';area.setAttribute('role','status');
  const label=document.createElement('span'),button=document.createElement('button'),check=document.createElement('button');button.className='btn btn-secondary btn-sm';button.style.marginLeft='8px';button.textContent='Reiniciar e instalar';button.hidden=true;
  check.className='btn btn-secondary btn-sm';check.style.marginLeft='8px';check.textContent='Buscar actualización';
  area.append(label,button,check);document.getElementById('cloudStatus').after(area);
  const render=state=>{label.textContent=(state.currentVersion?'v'+state.currentVersion+' · ':'')+state.message;button.hidden=state.phase!=='ready';check.hidden=state.phase==='disabled'||state.phase==='ready';check.disabled=['checking','downloading'].includes(state.phase);};api.onChange(render);api.status().then(render);
  check.onclick=()=>api.check().then(render).catch(e=>{label.textContent=e.message;check.disabled=false;});
  window.addEventListener('online',()=>api.wake().catch(()=>{}));
  button.onclick=async()=>{if(window.isEnvelopePrinting?.()){alert('Espera a que termine la impresión.');return;}
    if(!confirm('Se reiniciará la aplicación para instalar la actualización. Los registros guardados y los cambios pendientes de sincronizar se conservarán. Guarda antes cualquier formulario que estés escribiendo. ¿Continuar?'))return;
    button.disabled=true;try{await api.install();}catch(e){label.textContent=e.message;button.disabled=false;}
  };
})();

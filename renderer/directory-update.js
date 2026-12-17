'use strict';
(function(root){
  const clone=value=>JSON.parse(JSON.stringify(value));
  const equal=(a,b)=>String(a||'').trim()===String(b||'').trim();
  function apply(data,updates){
    const result=clone(data);let changed=0;const conflicts=[];
    for(const update of updates){
      const parish=result.parishes.find(p=>p.id===update.id);
      if(!parish)continue;
      const original=update.before,next=update.after;
      if(next.name && equal(parish.name,original.name) && !equal(parish.name,next.name)){parish.name=next.name;changed++;}
      const canUpdateAddress=(equal(parish.address,original.address)||equal(parish.address,next.address)||!parish.address)&&(!parish.postalCode||equal(parish.postalCode,original.postalCode)||equal(parish.postalCode,next.postalCode))&&['streetNumber','colonyMunicipality'].every(k=>!parish[k]||equal(parish[k],original[k])||equal(parish[k],next[k]));
      if(canUpdateAddress){
        for(const key of ['address','streetNumber','colonyMunicipality','postalCode','state']){
          if(next[key]!==undefined&&!equal(parish[key],next[key])){parish[key]=next[key];changed++;}
        }
      }else conflicts.push(parish.id);
      if(next.phone&&(!parish.phone||equal(parish.phone,original.phone))&&!equal(parish.phone,next.phone)){parish.phone=next.phone;changed++;}
      const verification={...update.verification,...(!canUpdateAddress?{localAddressReviewRequired:true}:{})};
      if(JSON.stringify(parish.verification)!==JSON.stringify(verification)){parish.verification=verification;changed++;}
      // IMPORTANTE: una revisión de la parroquia nunca modifica capturas de domicilio.
      // Los domicilios son registros independientes enlazados solo por parishId.
      // Esto evita que parroquias homónimas o capturas ya corregidas reciban cambios ajenos.
    }
    return {data:result,changed,conflicts};
  }
  function migrate(storage,data,updates){
    const result=apply(data,updates);
    if(result.changed){
      const key='domicilios_respaldo_antes_revision_2026_10_06';
      if(!storage.getItem(key))storage.setItem(key,JSON.stringify(data));
    }
    return result;
  }
  const api={apply,migrate};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.DirectoryUpdate=api;
})(typeof window==='object'?window:globalThis);

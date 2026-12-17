'use strict';
(function(root){
  function parts(record={}, fallback={}) {
    const raw=String(record.fullAddress || record.address || fallback.address || '').trim();
    const cp=String(record.postalCode || fallback.postalCode || (raw.match(/\b\d{5}\b/) || [''])[0]).trim();
    let clean=raw;
    if(cp) clean=clean.replace(new RegExp('(?:C\\.?\\s*P\\.?\\s*:?\\s*)?\\b'+cp.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b','gi'),'');
    const pieces=clean.split(/\n|,/).map(x=>x.trim()).filter(Boolean);
    return {streetNumber:record.streetNumber || pieces.shift() || '', colonyMunicipality:record.colonyMunicipality || pieces.join(', '), postalCode:cp};
  }
  function format(record,fallback) {
    const p=parts(record,fallback);
    return [p.streetNumber,p.colonyMunicipality,p.postalCode ? 'C.P. '+p.postalCode : ''].filter(Boolean).join('\n');
  }
  function normalizeName(value=''){
    return String(value||'').trim()
      .replace(/^(?:parroquia\s+de\s+|parroquia\s*:\s*)/i,'')
      .normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  }
  function rawFormat(address,postalCode=''){
    return format({fullAddress:String(address||'').trim(),postalCode:String(postalCode||'').trim()});
  }
  function printable(record={},parish=null){
    const sameParish=!!(parish && record.parishId && parish.id===record.parishId &&
      normalizeName(record.recipientName) && normalizeName(record.recipientName)===normalizeName(parish.name));
    if(sameParish) return rawFormat(parish.address,parish.postalCode);
    return rawFormat(record.fullAddress || record.address,record.postalCode);
  }
  function parishPrintable(parish={}){return rawFormat(parish.address,parish.postalCode);}
  const api={parts,format,printable,parishPrintable,normalizeName};
  if(typeof module==='object' && module.exports) module.exports=api;
  else root.AddressFormat=api;
})(typeof window==='object'?window:globalThis);

(function(){
'use strict';
// Keep this algorithm identical to public.directory_address_key in the migration.
function normalizeAddress(value = '') {
  return String(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/n\s*[°º]/g, ' ').replace(/\bc\s*\.\s*p\s*\.?/g, ' cp ')
    .replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
    .map(t => ({avenida:'av', colonia:'col', numero:'', num:'', nro:'', no:''})[t] ?? t)
    .filter(Boolean).join(' ');
}
function addressKey(kind, row) {
  // Ignore CP formatting/absence in the address itself; CP remains a synced field.
  const value = kind === 'parishes' ? row.address : row.fullAddress;
  let key=normalizeAddress(value).replace(/\bcp\s*\d{5}\b/g, '').trim();
  if(/[,\n]/.test(String(value)))key=key.replace(/\s+\d{5}$/, '');
  key=key.trim();
  if(kind==='addresses' && key) return [key,addressKey('parishes',{address:row.recipientName}),row.parishId||'',addressKey('parishes',{address:row.sector})].join('|');
  return key;
}
const api={normalizeAddress,addressKey};if(typeof module==='object')module.exports=api;else window.DirectoryNormalize=api;

})();

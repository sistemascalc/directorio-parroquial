'use strict';
(function(root){
  const clone=value=>JSON.parse(JSON.stringify(value));
  const digits=value=>String(value||'').replace(/\D/g,'');
  const normalize=value=>String(value||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

  const IDENTITIES={
    oro:{
      key:'oro',
      name:'Santo Niño de Atocha',
      address:'Calle Oro 24, Balcones de la Cantera, Zapopan, Jalisco, C.P. 45180',
      streetNumber:'Calle Oro 24',
      colonyMunicipality:'Balcones de la Cantera, Zapopan, Jalisco',
      postalCode:'45180',
      phone:'33 36 60 11 32',
      source:'https://dondehaymisa.com/parroquia/3012',
      note:'Registro separado por teléfono e identidad parroquial. Corresponde a Santo Niño de Atocha de Balcones de la Cantera.'
    },
    pinar:{
      key:'pinar',
      name:'Santo Niño de Atocha',
      address:'Av. Pinar 3001, Pinar de la Calma, Zapopan, Jalisco, C.P. 45080',
      streetNumber:'Av. Pinar 3001',
      colonyMunicipality:'Pinar de la Calma, Zapopan, Jalisco',
      postalCode:'45080',
      phone:'33 36 31 27 41',
      source:'https://arquidiocesisgdl.org/busqueda_directorio_templos.php',
      note:'Registro separado por teléfono e identidad parroquial. Corresponde a Santo Niño de Atocha de Pinar de la Calma.'
    }
  };

  function identityFor(parish){
    if(normalize(parish?.name)!=='santo nino de atocha')return null;
    const phone=digits(parish.phone);
    if(phone.includes('3336601132'))return IDENTITIES.oro;
    if(phone.includes('3336312741'))return IDENTITIES.pinar;
    if(parish.id==='imp_p_1445db93b9489be3')return IDENTITIES.pinar;
    const address=normalize(parish.address);
    if(address.includes('calle oro')&&address.includes('balcones de la cantera'))return IDENTITIES.oro;
    return null;
  }

  function applyFields(target,identity){
    let changed=false;
    const fields={
      name:identity.name,
      address:identity.address,
      streetNumber:identity.streetNumber,
      colonyMunicipality:identity.colonyMunicipality,
      postalCode:identity.postalCode,
      phone:identity.phone,
      state:'Jalisco'
    };
    for(const [key,value] of Object.entries(fields)){
      if(String(target[key]??'')!==String(value)){
        target[key]=value;
        changed=true;
      }
    }
    const verification={
      ...(target.verification||{}),
      status:'verified',
      consultedAt:'2026-12-17',
      source:identity.source,
      verifiedFields:['streetNumber','colonyMunicipality','postalCode','phone'],
      missingFields:[],
      note:identity.note
    };
    delete verification.localAddressReviewRequired;
    if(!same(target.verification,verification)){
      target.verification=verification;
      changed=true;
    }
    return changed;
  }

  function repairLinkedAddresses(addresses,parish,identity){
    let changed=false;
    for(const address of addresses){
      if(address.parishId!==parish.id)continue;
      if(normalize(address.recipientName)!==normalize(parish.name))continue;
      const fields={
        recipientName:identity.name,
        fullAddress:identity.address,
        streetNumber:identity.streetNumber,
        colonyMunicipality:identity.colonyMunicipality,
        postalCode:identity.postalCode,
        phone:identity.phone,
        parishSnapshot:{
          name:identity.name,
          address:identity.address,
          phone:identity.phone,
          postalCode:identity.postalCode
        }
      };
      for(const [key,value] of Object.entries(fields)){
        if(!same(address[key],value)){
          address[key]=clone(value);
          changed=true;
        }
      }
      const verification={
        ...(address.verification||{}),
        status:'verified',
        consultedAt:'2026-12-17',
        source:identity.source,
        verifiedFields:['streetNumber','colonyMunicipality','postalCode','phone'],
        missingFields:[],
        note:identity.note
      };
      delete verification.localAddressReviewRequired;
      if(!same(address.verification,verification)){
        address.verification=verification;
        changed=true;
      }
    }
    return changed;
  }

  function apply(data){
    const parishes=data?.parishes||[];
    const addresses=data?.addresses||[];
    let changed=false;
    const repaired=[];
    for(const parish of parishes){
      const identity=identityFor(parish);
      if(!identity)continue;
      const parishChanged=applyFields(parish,identity);
      const addressesChanged=repairLinkedAddresses(addresses,parish,identity);
      if(parishChanged||addressesChanged){
        changed=true;
        repaired.push({id:parish.id,identity:identity.key});
      }
    }
    return {changed,repaired};
  }

  const api={apply,identityFor,IDENTITIES};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.ParishRepair=api;
})(typeof window==='object'?window:globalThis);

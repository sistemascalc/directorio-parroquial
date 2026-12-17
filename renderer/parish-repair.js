'use strict';
(function(root){
  const clone=value=>JSON.parse(JSON.stringify(value));
  const digits=value=>String(value||'').replace(/\D/g,'');
  const normalize=value=>String(value||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(value);

  function createId(prefix,used=new Set()){
    let id='';
    do{
      if(root.crypto?.randomUUID)id=root.crypto.randomUUID();
      else id=`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,12)}`;
    }while(!validId(id)||used.has(id));
    used.add(id);
    return id;
  }

  function linkScore(address,parish){
    let score=0;
    const snapshot=address?.parishSnapshot||{};
    const parishAddress=normalize(parish?.address);
    if(parishAddress&&normalize(snapshot.address)===parishAddress)score+=20;
    if(parishAddress&&normalize(address?.fullAddress)===parishAddress)score+=18;
    if(normalize(snapshot.name)&&normalize(snapshot.name)===normalize(parish?.name))score+=7;
    if(normalize(address?.recipientName)&&normalize(address.recipientName)===normalize(parish?.name))score+=5;
    if(digits(snapshot.phone)&&digits(snapshot.phone)===digits(parish?.phone))score+=8;
    if(String(snapshot.postalCode||'')&&String(snapshot.postalCode)===String(parish?.postalCode||''))score+=6;
    if(String(address?.postalCode||'')&&String(address.postalCode)===String(parish?.postalCode||''))score+=4;
    return score;
  }

  function ensureUniqueIds(data){
    const parishes=data?.parishes||[];
    const addresses=data?.addresses||[];
    const usedParishIds=new Set();
    const usedAddressIds=new Set();
    const candidatesByOriginalId=new Map();
    const allParishes=[];
    let changed=false;
    const repaired=[];

    for(const parish of parishes){
      const originalId=validId(parish.id)?parish.id:'';
      let id=originalId;
      if(!id||usedParishIds.has(id)){
        id=createId('parish',usedParishIds);
        parish.id=id;
        changed=true;
        repaired.push({kind:'parish',oldId:originalId||null,id});
      }else usedParishIds.add(id);
      if(originalId){
        if(!candidatesByOriginalId.has(originalId))candidatesByOriginalId.set(originalId,[]);
        candidatesByOriginalId.get(originalId).push(parish);
      }
      allParishes.push(parish);
    }

    for(const address of addresses){
      const originalParishId=String(address.parishId||'');
      const candidates=candidatesByOriginalId.get(originalParishId)||[];
      let parish=null;
      if(candidates.length===1)parish=candidates[0];
      else if(candidates.length>1){
        parish=[...candidates].sort((a,b)=>linkScore(address,b)-linkScore(address,a))[0];
      }else if(!usedParishIds.has(originalParishId)){
        parish=[...allParishes].sort((a,b)=>linkScore(address,b)-linkScore(address,a))[0];
        if(parish&&linkScore(address,parish)===0)parish=null;
      }
      if(parish&&address.parishId!==parish.id){
        address.parishId=parish.id;
        changed=true;
        repaired.push({kind:'address-link',id:address.id||null,parishId:parish.id});
      }

      const originalId=validId(address.id)?address.id:'';
      if(!originalId||usedAddressIds.has(originalId)){
        const id=createId('address',usedAddressIds);
        address.id=id;
        changed=true;
        repaired.push({kind:'address',oldId:originalId||null,id});
      }else usedAddressIds.add(originalId);
    }

    return {changed,repaired};
  }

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
    const identifiers=ensureUniqueIds(data);
    let changed=identifiers.changed;
    const repaired=[...identifiers.repaired];
    for(const parish of parishes){
      const identity=identityFor(parish);
      if(!identity)continue;
      const parishChanged=applyFields(parish,identity);
      const addressesChanged=repairLinkedAddresses(addresses,parish,identity);
      if(parishChanged||addressesChanged){
        changed=true;
        repaired.push({kind:'known-parish',id:parish.id,identity:identity.key});
      }
    }
    return {changed,repaired};
  }

  function browserBootstrap(){
    if(!root.document||root.__directoryAutoSaveReady)return;
    const parishForm=root.document.getElementById('parishForm');
    const addressForm=root.document.getElementById('addressForm');
    if(!parishForm||!addressForm||!root.directoryLocal||!root.directoryStore){
      root.setTimeout?.(browserBootstrap,500);
      return;
    }
    root.__directoryAutoSaveReady=true;

    const parishId=root.document.getElementById('parishId');
    const addressId=root.document.getElementById('addressId');
    const parishGrid=parishForm.querySelector('.form-grid');
    let idDisplay=root.document.getElementById('parishIdDisplay');
    if(!idDisplay&&parishGrid){
      const group=root.document.createElement('div');
      group.className='form-group full';
      group.innerHTML='<label for="parishIdDisplay">ID único de la parroquia</label><input id="parishIdDisplay" readonly aria-readonly="true" /><div class="hint">Se genera automáticamente y nunca se reutiliza para otra parroquia.</div>';
      parishGrid.prepend(group);
      idDisplay=group.querySelector('input');
    }

    const status=(message,ok=true)=>{
      const element=root.document.getElementById('localSaveStatus');
      if(element){
        element.textContent=message;
        element.style.color=ok?'':'#ffd2cc';
      }
    };
    const now=()=>new Intl.DateTimeFormat('es-MX',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date());
    const snapshot=()=>root.directoryStore.snapshot();
    const commit=(before,after)=>{
      const fixed=clone(after);
      apply(fixed);
      const saved=root.directoryLocal.request('commit',{before,after:fixed});
      root.directoryStore.apply(saved);
      root.dispatchEvent(new Event('directory-changed'));
      return saved;
    };
    const uniqueFor=(kind,currentId='')=>{
      const data=snapshot();
      const used=new Set(data[kind].map(item=>item.id));
      if(validId(currentId)&&!used.has(currentId))return currentId;
      return createId(kind==='parishes'?'parish':'address',used);
    };

    let parishDraftId='';
    let addressDraftId='';
    let parishTimer=0;
    let addressTimer=0;
    let saving=false;

    function refreshId(){
      if(idDisplay)idDisplay.value=parishId.value||parishDraftId||'Se asignará al comenzar la captura';
    }

    function parishValues(){
      const currentId=parishId.value||parishDraftId||uniqueFor('parishes');
      parishDraftId=currentId;
      refreshId();
      return {
        id:currentId,
        name:String(root.document.getElementById('parishName').value||'').trim(),
        streetNumber:String(root.document.getElementById('parishAddress').value||'').trim(),
        colonyMunicipality:String(root.document.getElementById('parishColonyMunicipality').value||'').trim(),
        phone:String(root.document.getElementById('parishPhone').value||'').trim(),
        postalCode:String(root.document.getElementById('parishPostalCode').value||'').trim(),
        state:String(root.document.getElementById('parishState').value||'').trim()
      };
    }

    function addressValues(){
      const currentId=addressId.value||addressDraftId||uniqueFor('addresses');
      addressDraftId=currentId;
      const parishIdValue=String(root.document.getElementById('addressParish').value||'');
      return {
        id:currentId,
        recipientName:String(root.document.getElementById('recipientName').value||'').trim(),
        parishId:parishIdValue,
        streetNumber:String(root.document.getElementById('fullAddress').value||'').trim(),
        colonyMunicipality:String(root.document.getElementById('colonyMunicipality').value||'').trim(),
        postalCode:String(root.document.getElementById('domicilePostalCode').value||'').trim(),
        sector:String(root.document.getElementById('sector').value||'').trim(),
        phone:String(root.document.getElementById('recipientPhone').value||'').trim(),
        reference:String(root.document.getElementById('reference').value||'').trim(),
        date:String(root.document.getElementById('recordDate').value||'')
      };
    }

    function storeDraft(key,value){
      try{root.localStorage.setItem(key,JSON.stringify(value));}catch{}
    }
    function clearDraft(key){try{root.localStorage.removeItem(key);}catch{}}

    function autoSaveParish(force=false){
      if(saving)return false;
      const value=parishValues();
      storeDraft('directory-parish-draft-v2',value);
      const valid=value.name&&value.streetNumber&&value.colonyMunicipality&&value.postalCode&&value.state;
      if(!valid){
        if(force)status('Borrador guardado; faltan campos obligatorios.');
        return false;
      }
      const before=snapshot();
      const duplicate=before.parishes.find(item=>item.id!==value.id&&normalize(item.address)===normalize([value.streetNumber,value.colonyMunicipality].join(', ')));
      if(duplicate){
        status(`No se guardó: esa dirección pertenece a ${duplicate.name}.`,false);
        return false;
      }
      const index=before.parishes.findIndex(item=>item.id===value.id);
      const existing=index>=0?before.parishes[index]:{};
      const record={...existing,...value,address:[value.streetNumber,value.colonyMunicipality].filter(Boolean).join(', ')};
      const after=clone(before);
      if(index>=0)after.parishes[index]=record;
      else after.parishes.push(record);
      if(same(before,after))return true;
      saving=true;
      try{
        commit(before,after);
        parishId.value=value.id;
        parishDraftId=value.id;
        refreshId();
        status(`✓ Parroquia guardada automáticamente · ${now()}`);
        clearDraft('directory-parish-draft-v2');
        return true;
      }catch(error){
        status(`⚠ No se guardó: ${error.message}`,false);
        return false;
      }finally{saving=false;}
    }

    function autoSaveAddress(force=false){
      if(saving)return false;
      const value=addressValues();
      storeDraft('directory-address-draft-v2',value);
      const valid=value.recipientName&&value.parishId&&value.streetNumber&&value.colonyMunicipality&&/^\d{5}$/.test(value.postalCode)&&value.sector&&value.date;
      if(!valid){
        if(force)status('Borrador de domicilio guardado; faltan campos obligatorios.');
        return false;
      }
      const before=snapshot();
      const parish=before.parishes.find(item=>item.id===value.parishId);
      if(!parish){status('No se guardó: selecciona una parroquia válida.',false);return false;}
      const index=before.addresses.findIndex(item=>item.id===value.id);
      const existing=index>=0?before.addresses[index]:{};
      const record={
        ...existing,
        ...value,
        parishSnapshot:{name:parish.name,address:parish.address||'',phone:parish.phone||'',postalCode:parish.postalCode||''},
        fullAddress:[value.streetNumber,value.colonyMunicipality,`C.P. ${value.postalCode}`].join('\n')
      };
      const after=clone(before);
      if(index>=0)after.addresses[index]=record;
      else after.addresses.unshift(record);
      if(same(before,after))return true;
      saving=true;
      try{
        commit(before,after);
        addressId.value=value.id;
        addressDraftId=value.id;
        status(`✓ Domicilio guardado automáticamente · ${now()}`);
        clearDraft('directory-address-draft-v2');
        return true;
      }catch(error){
        status(`⚠ No se guardó: ${error.message}`,false);
        return false;
      }finally{saving=false;}
    }

    function scheduleParish(){
      const value=parishValues();
      storeDraft('directory-parish-draft-v2',value);
      root.clearTimeout(parishTimer);
      parishTimer=root.setTimeout(()=>autoSaveParish(),700);
    }
    function scheduleAddress(){
      const value=addressValues();
      storeDraft('directory-address-draft-v2',value);
      root.clearTimeout(addressTimer);
      addressTimer=root.setTimeout(()=>autoSaveAddress(),700);
    }

    parishForm.addEventListener('input',scheduleParish);
    parishForm.addEventListener('change',scheduleParish);
    addressForm.addEventListener('input',scheduleAddress);
    addressForm.addEventListener('change',scheduleAddress);
    parishForm.addEventListener('submit',()=>autoSaveParish(true),true);
    addressForm.addEventListener('submit',()=>autoSaveAddress(true),true);
    parishForm.addEventListener('reset',()=>root.setTimeout(()=>{
      parishDraftId='';
      clearDraft('directory-parish-draft-v2');
      refreshId();
    },0));
    addressForm.addEventListener('reset',()=>root.setTimeout(()=>{
      addressDraftId='';
      clearDraft('directory-address-draft-v2');
    },0));

    const originalEditParish=root.editParish;
    if(typeof originalEditParish==='function'){
      root.editParish=function(id){
        originalEditParish(id);
        parishDraftId=id;
        root.setTimeout(refreshId,0);
      };
    }
    const originalEditAddress=root.editAddress;
    if(typeof originalEditAddress==='function'){
      root.editAddress=function(id){
        originalEditAddress(id);
        addressDraftId=id;
      };
    }

    root.document.addEventListener('visibilitychange',()=>{
      if(root.document.visibilityState==='hidden'){
        autoSaveParish();
        autoSaveAddress();
      }
    });
    root.addEventListener('beforeunload',()=>{
      autoSaveParish();
      autoSaveAddress();
    });
    refreshId();
  }

  const api={apply,ensureUniqueIds,identityFor,IDENTITIES,createId};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else{
    root.ParishRepair=api;
    root.setTimeout?.(browserBootstrap,0);
  }
})(typeof window==='object'?window:globalThis);

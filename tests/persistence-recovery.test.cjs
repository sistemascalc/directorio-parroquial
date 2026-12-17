const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {Store}=require('../lib/store');
const {recoverLegacyDirectory}=require('../lib/data-directory');

function temp(label){return fs.mkdtempSync(path.join(os.tmpdir(),`directorio-${label}-`));}
function many(count=60){
  return {
    parishes:Array.from({length:count},(_,i)=>({id:`p${i}`,name:`Parroquia ${i}`,address:`Calle ${i}`,postalCode:String(44000+i)})),
    addresses:Array.from({length:count},(_,i)=>({id:`a${i}`,recipientName:`Parroquia ${i}`,parishId:`p${i}`,fullAddress:`Calle ${i}`,sector:''}))
  };
}
function settleInitial(store){
  while(store.count()){
    const op=store.pending()[0];
    const current=store.snapshot()[op.kind].find(item=>item.id===op.id);
    store.acknowledge(op,{conflict:false,rows:[{kind:op.kind,id:op.id,data:{...current,_syncUpdatedAt:undefined},updated_at:new Date().toISOString(),deleted_at:null}]});
  }
}

test('recupera automáticamente el directorio si SQLite queda vacío',()=>{
  const dir=temp('recover-snapshot');
  let store=new Store(dir);
  store.initialize(many());
  settleInitial(store);
  store.close();
  assert.ok(fs.existsSync(path.join(dir,'directory-current.json')));

  const db=new DatabaseSync(path.join(dir,'directory.sqlite'));
  db.exec('DELETE FROM records; DELETE FROM outbox;');
  db.close();

  store=new Store(dir);
  const snapshot=store.snapshot();
  assert.equal(snapshot.parishes.length,60);
  assert.equal(snapshot.addresses.length,60);
  assert.ok(store.status().recovery);
  store.close();
});

test('un conflicto remoto no borra el cambio local',()=>{
  const dir=temp('local-first');
  const store=new Store(dir);
  store.initialize({parishes:[{id:'p1',name:'San José',address:'Calle inicial'}],addresses:[]});
  settleInitial(store);
  const before=store.snapshot(),after=structuredClone(before);
  after.parishes[0].address='Mi cambio local';
  store.commit({before,after});
  const op=store.pending()[0];
  const remoteTime='2026-12-17T18:00:00.000000Z';
  const result=store.acknowledge(op,{conflict:true,rows:[{kind:'parishes',id:'p1',data:{id:'p1',name:'San José',address:'Cambio remoto'},updated_at:remoteTime,deleted_at:null}]});
  assert.equal(result.conflict,true);
  assert.equal(store.snapshot().parishes[0].address,'Mi cambio local');
  assert.equal(store.count(),0);
  assert.equal(store.listConflicts().length,1);

  const conflict=store.listConflicts()[0];
  store.resolveConflict(conflict.id,'local');
  assert.equal(store.count(),1);
  assert.equal(store.pending()[0].base,remoteTime);
  const retry=store.pending()[0];
  store.acknowledge(retry,{conflict:false,rows:[{kind:'parishes',id:'p1',data:{id:'p1',name:'San José',address:'Mi cambio local'},updated_at:'2026-12-17T18:01:00.000000Z',deleted_at:null}]});
  assert.equal(store.snapshot().parishes[0].address,'Mi cambio local');
  assert.equal(store.count(),0);
  store.close();
});

test('la reparación de Santo Niño de Atocha se aplica antes de mostrar datos',()=>{
  const dir=temp('repair-before-ui');
  const store=new Store(dir);
  store.initialize({
    parishes:[
      {id:'oro-manual',name:'Santo Niño de Atocha',address:'Av. Pinar 3001',phone:'3336601132',postalCode:'45080'},
      {id:'imp_p_1445db93b9489be3',name:'Santo Niño de Atocha',address:'Calle Oro 24',phone:'',postalCode:'45180'}
    ],
    addresses:[
      {id:'ao',recipientName:'Santo Niño de Atocha',parishId:'oro-manual',fullAddress:'Av. Pinar 3001'},
      {id:'ap',recipientName:'Santo Niño de Atocha',parishId:'imp_p_1445db93b9489be3',fullAddress:'Calle Oro 24'}
    ]
  });
  const snapshot=store.snapshot();
  const oro=snapshot.parishes.find(item=>item.id==='oro-manual');
  const pinar=snapshot.parishes.find(item=>item.id==='imp_p_1445db93b9489be3');
  assert.match(oro.address,/Calle Oro 24/);
  assert.equal(oro.postalCode,'45180');
  assert.match(pinar.address,/Av\. Pinar 3001/);
  assert.equal(pinar.postalCode,'45080');
  assert.match(snapshot.addresses.find(item=>item.id==='ao').fullAddress,/Calle Oro 24/);
  assert.match(snapshot.addresses.find(item=>item.id==='ap').fullAddress,/Av\. Pinar 3001/);
  store.close();
});

test('recupera una carpeta de datos usada por una versión anterior',()=>{
  const appData=temp('legacy-appdata');
  const canonical=path.join(appData,'DirectorioParroquial');
  const legacy=path.join(appData,'Directorio Parroquial');
  fs.mkdirSync(legacy,{recursive:true});
  fs.writeFileSync(path.join(legacy,'before-sqlite-migration.json'),JSON.stringify(many(55)));
  const result=recoverLegacyDirectory(canonical,appData);
  assert.equal(result.recovered,true);
  assert.ok(fs.existsSync(path.join(canonical,'before-sqlite-migration.json')));
  assert.ok(fs.existsSync(path.join(canonical,'legacy-recovery.json')));
});

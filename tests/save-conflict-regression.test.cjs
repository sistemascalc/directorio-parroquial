const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {Store}=require('../lib/store');

function makeStore(label){
  return new Store(path.join(__dirname,'../test-results',label+'-'+randomUUID()));
}

function settleInitial(s){
  const op=s.pending()[0];
  if(!op)return;
  const snap=s.snapshot(),row=snap[op.kind].find(r=>r.id===op.id);
  s.acknowledge(op,{
    conflict:false,
    rows:[{kind:op.kind,id:op.id,data:{...row,_syncUpdatedAt:undefined},updated_at:'2026-12-17T16:00:00.000000Z',deleted_at:null}]
  });
}

test('cada cambio confirmado crea un respaldo automático',()=>{
  const s=makeStore('auto-backup');
  s.initialize({parishes:[{id:'p1',name:'San José',address:'Calle 1'}],addresses:[]});
  const before=s.snapshot(),after=structuredClone(before);
  after.parishes[0].phone='333';
  s.commit({before,after});
  const folder=path.join(s.directory,'sync-backups');
  const files=fs.readdirSync(folder).filter(n=>n.endsWith('-antes-de-cambio.json'));
  assert.equal(files.length,1);
  const backup=JSON.parse(fs.readFileSync(path.join(folder,files[0]),'utf8'));
  assert.equal(backup.data.parishes[0].phone,undefined);
  assert.equal(s.snapshot().parishes[0].phone,'333');
  s.close();
});

test('un conflicto conserva la propuesta local para revisión',()=>{
  const s=makeStore('conflict-visible');
  s.initialize({parishes:[{id:'p1',name:'San José',address:'Calle 1'}],addresses:[]});
  settleInitial(s);
  const baseline=s.count();
  let before=s.snapshot(),after=structuredClone(before);
  after.parishes[0].address='Mi dirección nueva';
  s.commit({before,after});
  const op=s.pending().at(-1);
  s.acknowledge(op,{
    conflict:true,
    rows:[{kind:'parishes',id:'p1',data:{id:'p1',name:'San José',address:'Dirección de otra PC'},updated_at:'2026-12-17T17:00:00.000000Z',deleted_at:null}]
  });
  assert.equal(s.count(),baseline);
  const conflicts=s.listConflicts();
  assert.equal(conflicts.length,1);
  assert.equal(conflicts[0].localPatch.address,'Mi dirección nueva');
  assert.equal(conflicts[0].remote.address,'Dirección de otra PC');
  s.close();
});

test('conservar mi cambio vuelve a ponerlo en cola sobre la versión remota',()=>{
  const s=makeStore('conflict-local');
  s.initialize({parishes:[{id:'p1',name:'San José',address:'Calle 1'}],addresses:[]});
  settleInitial(s);
  const baseline=s.count();
  let before=s.snapshot(),after=structuredClone(before);
  after.parishes[0].address='Mi dirección nueva';
  s.commit({before,after});
  const op=s.pending().at(-1);
  const remoteUpdated='2026-12-17T17:00:00.000000Z';
  s.acknowledge(op,{
    conflict:true,
    rows:[{kind:'parishes',id:'p1',data:{id:'p1',name:'San José',address:'Dirección de otra PC'},updated_at:remoteUpdated,deleted_at:null}]
  });
  const conflict=s.listConflicts()[0];
  s.resolveConflict(conflict.id,'local');
  assert.equal(s.listConflicts().length,0);
  assert.equal(s.count(),baseline+1);
  const retry=s.pending().at(-1);
  assert.equal(retry.patch.address,'Mi dirección nueva');
  assert.equal(retry.base,remoteUpdated);
  s.close();
});

test('conservar cambio remoto cierra conflicto sin reintentar',()=>{
  const s=makeStore('conflict-remote');
  s.initialize({parishes:[{id:'p1',name:'San José',address:'Calle 1'}],addresses:[]});
  settleInitial(s);
  const baseline=s.count();
  let before=s.snapshot(),after=structuredClone(before);
  after.parishes[0].address='Mi dirección';
  s.commit({before,after});
  const op=s.pending().at(-1);
  s.acknowledge(op,{
    conflict:true,
    rows:[{kind:'parishes',id:'p1',data:{id:'p1',name:'San José',address:'Remota'},updated_at:'2026-12-17T17:00:00.000000Z',deleted_at:null}]
  });
  s.resolveConflict(s.listConflicts()[0].id,'remote');
  assert.equal(s.listConflicts().length,0);
  assert.equal(s.count(),baseline);
  assert.equal(s.snapshot().parishes[0].address,'Remota');
  s.close();
});

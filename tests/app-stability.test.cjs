const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Stability=require('../renderer/app-stability');

test('genera IDs distintos para parroquias nuevas',()=>{
  let n=0;
  const factory=prefix=>`${prefix}_test_${++n}`;
  const repaired=Stability.repairUniqueIds({
    parishes:[
      {id:'',name:'San José',address:'Calle 1'},
      {id:'',name:'San José',address:'Calle 2'}
    ],
    addresses:[]
  },factory);
  assert.equal(repaired.changed,true);
  assert.equal(new Set(repaired.data.parishes.map(item=>item.id)).size,2);
  assert.deepEqual(repaired.data.parishes.map(item=>item.id),['par_test_1','par_test_2']);
});

test('repara IDs repetidos sin mezclar domicilios de parroquias homónimas',()=>{
  let n=0;
  const input={
    parishes:[
      {id:'same',name:'Santo Niño de Atocha',address:'Calle Oro 24',postalCode:'45180',phone:'3336601132'},
      {id:'same',name:'Santo Niño de Atocha',address:'Av. Pinar 3001',postalCode:'45080',phone:'3336312741'}
    ],
    addresses:[
      {id:'a1',parishId:'same',recipientName:'Santo Niño de Atocha',parishSnapshot:{name:'Santo Niño de Atocha',address:'Calle Oro 24',postalCode:'45180',phone:'3336601132'}},
      {id:'a2',parishId:'same',recipientName:'Santo Niño de Atocha',parishSnapshot:{name:'Santo Niño de Atocha',address:'Av. Pinar 3001',postalCode:'45080',phone:'3336312741'}}
    ]
  };
  const repaired=Stability.repairUniqueIds(input,prefix=>`${prefix}_new_${++n}`);
  const [oro,pinar]=repaired.data.parishes;
  assert.equal(oro.id,'same');
  assert.notEqual(pinar.id,'same');
  assert.equal(repaired.data.addresses.find(item=>item.id==='a1').parishId,oro.id);
  assert.equal(repaired.data.addresses.find(item=>item.id==='a2').parishId,pinar.id);
});

test('solo guarda automáticamente cuando los campos obligatorios están completos',()=>{
  assert.equal(Stability.completeParish({id:'p1',name:'Parroquia',streetNumber:'1',colonyMunicipality:'Centro',postalCode:'44100',state:'Jalisco'}),true);
  assert.equal(Stability.completeParish({id:'p1',name:'Parroquia'}),false);
  assert.equal(Stability.completeAddress({id:'d1',recipientName:'Nombre',parishId:'p1',streetNumber:'1',colonyMunicipality:'Centro',postalCode:'44100',sector:'Centro',date:'2026-12-17'}),true);
  assert.equal(Stability.completeAddress({id:'d1',recipientName:'Nombre',parishId:'p1',postalCode:'44'}),false);
});

test('la interfaz carga estabilidad y ya no usa refrescos constantes',()=>{
  const cloud=fs.readFileSync(path.join(__dirname,'../renderer/cloud.js'),'utf8');
  assert.match(cloud,/app-stability\.js/);
  assert.ok(!cloud.includes('setInterval(updateParishCounter'));
  assert.ok(!cloud.includes('setInterval(()=>refresh(),700)'));
});

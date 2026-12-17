const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {Store}=require('../lib/store');
const DirectoryUpdate=require('../renderer/directory-update');
const {addressKey}=require('../renderer/normalize');

test('editar una parroquia homónima no modifica otra ni sus domicilios',()=>{
  const dir=path.join(__dirname,'../test-results','parish-isolation-'+randomUUID());
  const store=new Store(dir);
  const initial={
    parishes:[
      {id:'p-gdl',name:'Nuestra Señora de Guadalupe',address:'Calle A 10, Guadalajara',postalCode:'44100'},
      {id:'p-zap',name:'Nuestra Señora de Guadalupe',address:'Calle B 20, Zapopan',postalCode:'45100'}
    ],
    addresses:[
      {id:'a-gdl',recipientName:'Parroquia Guadalajara',parishId:'p-gdl',fullAddress:'Calle A 10, Guadalajara',sector:'Centro'},
      {id:'a-zap',recipientName:'Parroquia Zapopan',parishId:'p-zap',fullAddress:'Calle B 20, Zapopan',sector:'Centro'}
    ]
  };
  store.initialize(initial);
  const before=store.snapshot();
  const after=structuredClone(before);
  after.parishes.find(p=>p.id==='p-gdl').address='Calle Nueva 99, Guadalajara';
  after.parishes.find(p=>p.id==='p-gdl').postalCode='44110';
  store.commit({before,after});
  const saved=store.snapshot();
  assert.equal(saved.parishes.find(p=>p.id==='p-zap').address,'Calle B 20, Zapopan');
  assert.equal(saved.parishes.find(p=>p.id==='p-zap').postalCode,'45100');
  assert.equal(saved.addresses.find(a=>a.id==='a-zap').parishId,'p-zap');
  assert.equal(saved.addresses.find(a=>a.id==='a-zap').fullAddress,'Calle B 20, Zapopan');
  store.close();
});

test('domicilios iguales de parroquias homónimas se distinguen por parishId',()=>{
  const a={recipientName:'Oficina',fullAddress:'Calle Común 1',sector:'Centro',parishId:'p1'};
  const b={recipientName:'Oficina',fullAddress:'Calle Común 1',sector:'Centro',parishId:'p2'};
  assert.notEqual(addressKey('addresses',a),addressKey('addresses',b));
});

test('revisión del directorio no cambia domicilios enlazados',()=>{
  const data={
    parishes:[
      {id:'p1',name:'San José',address:'Dirección anterior',postalCode:'11111'},
      {id:'p2',name:'San José',address:'Otra dirección',postalCode:'22222'}
    ],
    addresses:[
      {id:'a1',recipientName:'San José',parishId:'p1',fullAddress:'Domicilio capturado por usuario',sector:'Centro',
       parishSnapshot:{name:'San José',address:'Dirección anterior'}},
      {id:'a2',recipientName:'San José',parishId:'p2',fullAddress:'Domicilio independiente',sector:'Centro',
       parishSnapshot:{name:'San José',address:'Otra dirección'}}
    ]
  };
  const result=DirectoryUpdate.apply(data,[{
    id:'p1',
    before:{id:'p1',name:'San José',address:'Dirección anterior',postalCode:'11111'},
    after:{id:'p1',name:'San José',address:'Dirección revisada',postalCode:'11112'},
    verification:{status:'verified'},
    addressesBefore:[structuredClone(data.addresses[0])]
  }]).data;
  assert.equal(result.parishes.find(p=>p.id==='p1').address,'Dirección revisada');
  assert.equal(result.parishes.find(p=>p.id==='p2').address,'Otra dirección');
  assert.equal(result.addresses.find(a=>a.id==='a1').fullAddress,'Domicilio capturado por usuario');
  assert.equal(result.addresses.find(a=>a.id==='a2').fullAddress,'Domicilio independiente');
  assert.equal(result.addresses.find(a=>a.id==='a2').parishId,'p2');
});

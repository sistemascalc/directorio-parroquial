const {test}=require('node:test');
const assert=require('node:assert/strict');
const ParishRepair=require('../renderer/parish-repair');

test('separa los dos Santo Niño de Atocha por teléfono e ID',()=>{
  const data={
    parishes:[
      {
        id:'manual-oro',
        name:'Santo Niño de Atocha',
        address:'Av. Pinar 3001, Pinar de la Calma, Zapopan, Jalisco, C.P. 45080',
        phone:'3336 60 11 32',
        postalCode:'45080',
        verification:{status:'verified',localAddressReviewRequired:true}
      },
      {
        id:'imp_p_1445db93b9489be3',
        name:'Santo Niño de Atocha',
        address:'Av. Pinar N° 3001, Col. Pinar de la Calma, Zapopan, Jal. 45080',
        phone:'',
        postalCode:'45080'
      }
    ],
    addresses:[
      {
        id:'address-oro',
        recipientName:'Santo Niño de Atocha',
        parishId:'manual-oro',
        fullAddress:'Av. Pinar 3001, Pinar de la Calma, Zapopan, Jalisco, C.P. 45080',
        postalCode:'45080',
        parishSnapshot:{name:'Santo Niño de Atocha',address:'Av. Pinar 3001'}
      },
      {
        id:'address-pinar',
        recipientName:'Santo Niño de Atocha',
        parishId:'imp_p_1445db93b9489be3',
        fullAddress:'Av. Pinar N° 3001, Col. Pinar de la Calma, Zapopan, Jal. 45080',
        postalCode:'45080',
        parishSnapshot:{name:'Santo Niño de Atocha',address:'Av. Pinar N° 3001'}
      },
      {
        id:'person-address',
        recipientName:'Juan Pérez',
        parishId:'manual-oro',
        fullAddress:'Otra calle 15, Guadalajara',
        postalCode:'44100'
      }
    ]
  };

  const result=ParishRepair.apply(data);
  assert.equal(result.changed,true);
  assert.equal(result.repaired.length,2);

  const oro=data.parishes.find(p=>p.id==='manual-oro');
  assert.equal(oro.address,'Calle Oro 24, Balcones de la Cantera, Zapopan, Jalisco, C.P. 45180');
  assert.equal(oro.postalCode,'45180');
  assert.equal(oro.phone,'33 36 60 11 32');
  assert.equal(oro.verification.localAddressReviewRequired,undefined);

  const pinar=data.parishes.find(p=>p.id==='imp_p_1445db93b9489be3');
  assert.equal(pinar.address,'Av. Pinar 3001, Pinar de la Calma, Zapopan, Jalisco, C.P. 45080');
  assert.equal(pinar.postalCode,'45080');
  assert.equal(pinar.phone,'33 36 31 27 41');

  const oroAddress=data.addresses.find(a=>a.id==='address-oro');
  assert.equal(oroAddress.fullAddress,'Calle Oro 24, Balcones de la Cantera, Zapopan, Jalisco, C.P. 45180');
  assert.equal(oroAddress.parishSnapshot.address,oro.address);

  const pinarAddress=data.addresses.find(a=>a.id==='address-pinar');
  assert.equal(pinarAddress.fullAddress,pinar.address);
  assert.equal(pinarAddress.parishSnapshot.address,pinar.address);

  const person=data.addresses.find(a=>a.id==='person-address');
  assert.equal(person.fullAddress,'Otra calle 15, Guadalajara');
});

test('la reparación es idempotente y no toca otras parroquias',()=>{
  const data={
    parishes:[
      {id:'other',name:'Santo Niño Jesús',address:'Calle Distinta 1',phone:'3336601132'},
      {id:'oro',name:'Santo Niño de Atocha',address:'Calle Oro 24, Balcones de la Cantera, Zapopan, Jalisco, C.P. 45180',streetNumber:'Calle Oro 24',colonyMunicipality:'Balcones de la Cantera, Zapopan, Jalisco',postalCode:'45180',phone:'33 36 60 11 32',state:'Jalisco',verification:{status:'verified',consultedAt:'2026-12-17',source:'https://dondehaymisa.com/parroquia/3012',verifiedFields:['streetNumber','colonyMunicipality','postalCode','phone'],missingFields:[],note:'Registro separado por teléfono e identidad parroquial. Corresponde a Santo Niño de Atocha de Balcones de la Cantera.'}}
    ],
    addresses:[]
  };
  const before=JSON.parse(JSON.stringify(data.parishes[0]));
  const result=ParishRepair.apply(data);
  assert.equal(result.changed,false);
  assert.deepEqual(data.parishes[0],before);
});

test('asigna IDs automáticos únicos a parroquias y domicilios antiguos',()=>{
  const data={
    parishes:[
      {id:'duplicado',name:'Parroquia Uno',address:'Calle Uno 1',postalCode:'44100'},
      {id:'duplicado',name:'Parroquia Dos',address:'Calle Dos 2',postalCode:'44200'},
      {id:'',name:'Parroquia Tres',address:'Calle Tres 3',postalCode:'44300'}
    ],
    addresses:[
      {id:'domicilio',recipientName:'Parroquia Uno',parishId:'duplicado',fullAddress:'Calle Uno 1',parishSnapshot:{name:'Parroquia Uno',address:'Calle Uno 1'}},
      {id:'domicilio',recipientName:'Parroquia Dos',parishId:'duplicado',fullAddress:'Calle Dos 2',parishSnapshot:{name:'Parroquia Dos',address:'Calle Dos 2'}},
      {id:null,recipientName:'Parroquia Tres',parishId:'',fullAddress:'Calle Tres 3',parishSnapshot:{name:'Parroquia Tres',address:'Calle Tres 3'}}
    ]
  };

  const result=ParishRepair.ensureUniqueIds(data);
  assert.equal(result.changed,true);
  assert.equal(new Set(data.parishes.map(item=>item.id)).size,3);
  assert.ok(data.parishes.every(item=>/^[a-zA-Z0-9_-]{1,160}$/.test(item.id)));
  assert.equal(new Set(data.addresses.map(item=>item.id)).size,3);
  assert.ok(data.addresses.every(item=>/^[a-zA-Z0-9_-]{1,160}$/.test(item.id)));

  const parishOne=data.parishes.find(item=>item.name==='Parroquia Uno');
  const parishTwo=data.parishes.find(item=>item.name==='Parroquia Dos');
  const parishThree=data.parishes.find(item=>item.name==='Parroquia Tres');
  assert.equal(data.addresses.find(item=>item.recipientName==='Parroquia Uno').parishId,parishOne.id);
  assert.equal(data.addresses.find(item=>item.recipientName==='Parroquia Dos').parishId,parishTwo.id);
  assert.equal(data.addresses.find(item=>item.recipientName==='Parroquia Tres').parishId,parishThree.id);
});

test('los IDs generados nunca se reutilizan',()=>{
  const used=new Set();
  const ids=Array.from({length:500},()=>ParishRepair.createId('parish',used));
  assert.equal(new Set(ids).size,500);
  assert.ok(ids.every(id=>/^[a-zA-Z0-9_-]{1,160}$/.test(id)));
});

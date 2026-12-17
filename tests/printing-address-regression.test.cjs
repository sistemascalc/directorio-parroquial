const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const AddressFormat=require('../renderer/address-format');

test('parroquias homónimas imprimen su domicilio actual por ID',()=>{
  const p1={id:'p1',name:'Santo Niño de Atocha',address:'Av. Pinar 3001, Pinar de la Calma, Zapopan, Jalisco, C.P. 45080',postalCode:'45080'};
  const p2={id:'p2',name:'Santo Niño de Atocha',address:'Calle Oro 100, Guadalajara, Jalisco, C.P. 44000',postalCode:'44000'};
  const a1={id:'a1',recipientName:'Santo Niño de Atocha',parishId:'p1',fullAddress:'Calle Oro 100, Guadalajara, Jalisco, C.P. 44000',streetNumber:'Calle Oro 100',colonyMunicipality:'Guadalajara, Jalisco',postalCode:'44000'};
  const a2={id:'a2',recipientName:'Santo Niño de Atocha',parishId:'p2',fullAddress:'Av. Pinar 3001, Pinar de la Calma, Zapopan, Jalisco, C.P. 45080',streetNumber:'Av. Pinar 3001',colonyMunicipality:'Pinar de la Calma, Zapopan, Jalisco',postalCode:'45080'};
  assert.match(AddressFormat.printable(a1,p1),/Av\. Pinar 3001/);
  assert.doesNotMatch(AddressFormat.printable(a1,p1),/Calle Oro/);
  assert.match(AddressFormat.printable(a2,p2),/Calle Oro 100/);
});

test('un domicilio de persona conserva su propia dirección visible',()=>{
  const parish={id:'p1',name:'Santo Niño de Atocha',address:'Av. Pinar 3001, Zapopan',postalCode:'45080'};
  const address={id:'a1',recipientName:'Juan Pérez',parishId:'p1',fullAddress:'Calle Independencia 25, Guadalajara, C.P. 44100',streetNumber:'DATO VIEJO INCORRECTO',colonyMunicipality:'Otra colonia',postalCode:'44100'};
  const printed=AddressFormat.printable(address,parish);
  assert.match(printed,/Calle Independencia 25/);
  assert.doesNotMatch(printed,/DATO VIEJO/);
});

test('Buscar Imprimir ya no muestra barrio sector ni renglón inferior del sobre',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../renderer/index.html'),'utf8');
  assert.ok(!html.includes('id="envelopeSector"'));
  assert.ok(!html.includes('id="envelopeParish"'));
  assert.ok(!html.includes('<strong>Barrio / sector:</strong>'));
  assert.ok(!html.includes('class="print-sector"'));
  assert.ok(!html.includes('class="print-parish"'));
});

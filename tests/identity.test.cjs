const {test}=require('node:test'),assert=require('node:assert/strict');
const {Store}=require('../lib/store'),{randomUUID}=require('node:crypto'),path=require('node:path');
test('migración y edición conservan parroquias homónimas y destinatarios con domicilio compartido',()=>{
 const s=new Store(path.join(__dirname,'../test-results','identity-'+randomUUID()));
 const initial={parishes:[{id:'p1',name:'San José',address:'Calle Uno 10, Tepic'},{id:'p2',name:'San José',address:'Calle Dos 20, Guadalajara'}],
 addresses:[{id:'a1',recipientName:'Ana',parishId:'p1',fullAddress:'Calle Común 1',sector:'Centro'},{id:'a2',recipientName:'Beatriz',parishId:'p1',fullAddress:'Calle Común 1',sector:'Centro'}]};
 s.initialize(initial);assert.equal(s.snapshot().parishes.length,2);assert.equal(s.snapshot().addresses.length,2);
 const before=s.snapshot(),after=structuredClone(before);after.parishes.find(r=>r.id==='p1').address='Calle Nueva 30, Tepic';
 s.commit({before,after});assert.equal(s.snapshot().parishes.find(r=>r.id==='p2').address,'Calle Dos 20, Guadalajara');
 const directory=s.directory;s.close();const reopened=new Store(directory);assert.equal(reopened.snapshot().addresses.length,2);reopened.close();
});


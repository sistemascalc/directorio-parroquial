const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../lib/store');
const {addressKey}=require('../lib/normalize');
const empty=()=>({parishes:[],addresses:[]});
const owner='11111111-1111-4111-8111-111111111111';
function local(label){const dir=path.join(__dirname,'..','test-results',label+'-'+randomUUID());return new Store(dir);}

test('PostgreSQL real: migración, RLS, dos equipos, conflictos y borrados',async t=>{
  const pg=new PGlite();
  await pg.exec(`create schema auth; create role anon; create role authenticated;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated,anon;
    insert into auth.users values('${owner}'),('22222222-2222-4222-8222-222222222222');
    create table public.directorio_shared(owner uuid primary key,data jsonb,revision bigint);
    insert into public.directorio_shared values('${owner}','{"parishes":[{"id":"legacy","name":"Anterior","address":"Calle Inicial 8, Tepic"}],"addresses":[]}',1);`);
  const sql=fs.readFileSync(path.join(__dirname,'../supabase/migrations/001_directory_sync.sql'),'utf8');
  await pg.exec(sql);await pg.exec(sql);
  await pg.exec(`set role authenticated;set request.jwt.claim.sub='${owner}'`);
  const apply=async(op)=>{const q=await pg.query('select public.directory_apply($1,$2,$3,$4,$5,$6) as result',[op.op_id,op.kind,op.id,JSON.stringify(op.patch),!!op.deleted,op.base]);return q.rows[0].result;};
  const pull=async store=>store.receive((await pg.query('select owner,kind,id,data,address_key,updated_at::text,deleted_at::text,merged_into from public.directory_records order by kind,id')).rows);
  const push=async store=>{while(store.count()){const op=store.pending()[0];store.acknowledge(op,await apply(op));}};
  const a=local('pc-a'),b=local('pc-b');a.initialize(empty());b.initialize(empty());
  await t.test('migra el directorio anterior y puede repetirse',async()=>{await pull(a);assert.equal(a.snapshot().parishes[0].id,'legacy');});
  await t.test('normalización SQL/JS equivalente',async()=>{
    for(const text of ['Av. México N° 117, Colonia Centro, Tepic, C.P. 06300','Avenida Mexico #117, Col. Centro, Tepic','Calle Niño Nº 4, León 37000','Calle 1 interior 2, Colonia A','Calle Nin\u0303o 12345']){
      const q=await pg.query("select public.directory_address_key('parishes',$1) as k",[JSON.stringify({address:text})]);assert.equal(q.rows[0].k,addressKey('parishes',{address:text}));
    }
  });
  await t.test('creación offline, CP como texto, datos adicionales y replay idempotente',async()=>{
    const before=a.snapshot(),after=structuredClone(before);after.parishes.push({id:'one',name:'San José',address:'Av. México N° 117, Colonia Centro, Tepic',postalCode:'06300',custom:{source:'manual'}});
    a.commit({before,after});const op=a.pending()[0],result=await apply(op);assert.deepEqual(await apply(op),result);a.acknowledge(op,result);
    await pull(b);const row=b.snapshot().parishes.find(r=>r.id==='one');assert.equal(row.postalCode,'06300');assert.deepEqual(row.custom,{source:'manual'});
  });
  await t.test('direcciones equivalentes con IDs distintos permanecen como parroquias independientes',async()=>{
    const before=b.snapshot(),after=structuredClone(before);after.parishes.push({id:'dupe',name:'Duplicada',address:'Avenida Mexico #117, Col. Centro, Tepic',phone:'123'});
    b.commit({before,after});await push(b);await pull(a);
    assert.equal(a.snapshot().parishes.filter(p=>addressKey('parishes',p)==='av mexico 117 col centro tepic').length,2);
    assert.equal(a.snapshot().parishes.find(p=>p.id==='one').phone,undefined);
    assert.equal(a.snapshot().parishes.find(p=>p.id==='dupe').phone,'123');
  });
  await t.test('domicilio conserva vínculo exacto al ID de su parroquia',async()=>{
    const before=b.snapshot(),after=structuredClone(before);after.addresses.push({id:'addr',parishId:'dupe',recipientName:'Prueba',fullAddress:'Calle Diferente 34, Centro',postalCode:'00100',parishSnapshot:{name:'San José'}});
    b.commit({before,after});await push(b);await pull(a);
    assert.equal(a.snapshot().addresses.find(r=>r.id==='addr').parishId,'dupe');
    assert.equal(a.snapshot().addresses.find(r=>r.id==='addr').postalCode,'00100');
  });
  await t.test('domicilios en la misma dirección conservan destinatario y parroquia distintos',async()=>{
    const before=a.snapshot(),after=structuredClone(before);
    after.addresses.push({id:'same-street-other',parishId:'one',recipientName:'Otro destinatario',fullAddress:'Calle Diferente 34, Centro',sector:'Centro'});
    a.commit({before,after});await push(a);await pull(b);
    assert.ok(b.snapshot().addresses.some(r=>r.id==='addr'));assert.ok(b.snapshot().addresses.some(r=>r.id==='same-street-other'));
    for(const row of b.snapshot().addresses){const q=await pg.query("select public.directory_address_key('addresses',$1) as k",[JSON.stringify(row)]);assert.equal(q.rows[0].k,addressKey('addresses',row));}
    const old=a.snapshot(),next=structuredClone(old);next.addresses=next.addresses.filter(r=>r.id!=='same-street-other');a.commit({before:old,after:next});await push(a);await pull(b);
  });
  await t.test('edición concurrente conserva visible la propuesta local y archiva el conflicto',async()=>{
    await pull(a);await pull(b);
    for(const [s,name] of [[a,'Edición A'],[b,'Edición B']]){const before=s.snapshot(),after=structuredClone(before);after.parishes.find(p=>p.id==='one').name=name;s.commit({before,after});}
    await push(a);await push(b);await pull(a);
    assert.equal(b.snapshot().parishes.find(p=>p.id==='one').name,'Edición B');
    assert.ok(b.status().conflicts>=1);
  });
  await t.test('eliminación gana frente a edición antigua y no borra domicilios',async()=>{
    await pull(b);let before=b.snapshot(),after=structuredClone(before);after.parishes.find(p=>p.id==='one').phone='offline';b.commit({before,after});
    before=a.snapshot();after=structuredClone(before);after.parishes=after.parishes.filter(p=>p.id!=='one');a.commit({before,after});await push(a);await push(b);await pull(a);
    assert.ok(!b.snapshot().parishes.some(p=>p.id==='one'));assert.equal(a.snapshot().addresses.length,1);
    const deleted=(await pg.query("select deleted_at from public.directory_records where id='one'")).rows[0];assert.ok(deleted.deleted_at);
  });
  await t.test('ediciones nuevas durante envío mantienen su cola',async()=>{
    const before=a.snapshot(),after=structuredClone(before);after.parishes.find(p=>p.id==='legacy').phone='111';a.commit({before,after});const op=a.pending()[0];const result=await apply(op);
    const now=a.snapshot(),later=structuredClone(now);later.parishes.find(p=>p.id==='legacy').phone='222';a.commit({before:now,after:later});a.acknowledge(op,result);assert.equal(a.count(),1);await push(a);assert.equal(a.snapshot().parishes.find(p=>p.id==='legacy').phone,'222');
  });
  await t.test('RLS impide leer otra oficina o escribir fuera del RPC',async()=>{
    await assert.rejects(pg.exec("update public.directory_records set data='{}'"));
    await pg.exec("set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222'");assert.equal((await pg.query('select * from public.directory_records')).rows.length,0);
    await pg.exec("reset role;set role anon");await assert.rejects(pg.query('select public.directory_apply($1,$2,$3,$4,false,null)',[randomUUID(),'parishes','x','{}']));
  });
  a.close();b.close();await pg.close();
});

test('SQLite conserva cola, edición y borrado al cerrar/reabrir sin internet',()=>{
  let s=local('restart');const dir=s.directory;s.initialize({parishes:[{id:'local',name:'Local',postalCode:'00100'}],addresses:[]});
  let before=s.snapshot(),after=structuredClone(before);after.parishes[0].phone='123';s.commit({before,after});s.close();s=new Store(dir);
  assert.equal(s.snapshot().parishes[0].phone,'123');assert.equal(s.count(),2);before=s.snapshot();s.commit({before,after:empty()});s.close();s=new Store(dir);assert.equal(s.snapshot().parishes.length,0);assert.equal(s.count(),3);
  s.initialize({parishes:[{id:'local',name:'No debe reaparecer'}],addresses:[]});assert.equal(s.snapshot().parishes.length,0);assert.ok(fs.existsSync(s.backup()));s.close();
});

test('migración local conserva parroquias con IDs distintos aunque compartan dirección',()=>{
  const s=local('migration');
  s.initialize({parishes:[{id:'a',name:'A',address:'Avenida México # 23, Centro'},{id:'b',name:'B',address:'Av. Mexico N°23, Centro',phone:'123',postalCode:'00100'}],addresses:[{id:'d',parishId:'a',fullAddress:'Otra calle 30, Centro'}]}, {parishes:[{id:'gone'}],addresses:[]});
  assert.equal(s.snapshot().parishes.length,2);
  assert.equal(s.snapshot().addresses[0].parishId,'a');
  assert.ok(s.pending().some(op=>op.id==='gone'&&op.deleted));
  const raw=JSON.parse(fs.readFileSync(path.join(s.directory,'before-sqlite-migration.json'),'utf8'));assert.equal(raw.parishes.length,2);s.close();
});

test('corte de red no retira una operación pendiente',async()=>{
  const {SyncService}=require('../sync');const s=local('network');s.initialize({parishes:[{id:'offline',name:'Offline'}],addresses:[]});
  const service=new SyncService(s.directory,{},{}, {store:s});service.notify=()=>{};service.state={owner};
  service.client={auth:{getSession:async()=>({data:{session:{}}}),stopAutoRefresh:()=>{}},rpc:async()=>{throw Error('network disconnected');},removeAllChannels:()=>{}};
  const status=await service.run();assert.equal(s.count(),1);assert.equal(status.online,false);assert.match(status.message,/guardados/);service.close();
});

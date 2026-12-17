'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { addressKey } = require('./normalize');
const groups = ['parishes', 'addresses'];
const clone = x => JSON.parse(JSON.stringify(x));
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
// REST and RPC can serialize UTC differently; retain microseconds for PostgreSQL CAS.
function timestamp(value) {
  const text=value instanceof Date?value.toISOString():String(value);
  const millis=Date.parse(text),fraction=(text.match(/\.(\d+)/)?.[1]||'').padEnd(6,'0');
  return BigInt(millis)*1000n+BigInt(fraction.slice(3,6)||'0');
}
function deduplicate(input) {
  const data=clone(input),aliases=new Map();
  const filled=row=>Object.values(row).filter(v=>v!==null&&v!==undefined&&v!=='').length;
  for(const kind of groups) {
    const seen=new Map(),kept=[];
    for(const row of data[kind].sort((a,b)=>filled(b)-filled(a)||a.id.localeCompare(b.id))) {
      if(kind==='addresses'&&aliases.has(row.parishId))row.parishId=aliases.get(row.parishId);
      const key=addressKey(kind,row),existing=key&&seen.get(key);
      if(!existing){kept.push(row);if(key)seen.set(key,row);continue;}
      for(const [k,v] of Object.entries(row))if(k!=='id'&&(existing[k]==null||existing[k]===''))existing[k]=v;
      if(kind==='parishes')aliases.set(row.id,existing.id);
    }
    data[kind]=kept;
  }
  return data;
}
function validateSnapshot(data) {
  if (!data || JSON.stringify(data).length > 20000000) throw Error('Directorio inválido o demasiado grande.');
  for (const kind of groups) {
    if (!Array.isArray(data[kind])) throw Error('Directorio inválido.');
    const ids = new Set();
    for (const r of data[kind]) {
      if (!r || typeof r.id !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(r.id) || ids.has(r.id)) throw Error('Identificador inválido o repetido.');
      ids.add(r.id);
    }
  }
  return clone(data);
}
class Store {
  constructor(directory) {
    fs.mkdirSync(directory, {recursive:true});
    this.directory = directory;
    this.db = new DatabaseSync(path.join(directory, 'directory.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS records(kind TEXT, id TEXT, body TEXT NOT NULL, PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS outbox(seq INTEGER PRIMARY KEY AUTOINCREMENT, op_id TEXT UNIQUE, kind TEXT, id TEXT, patch TEXT, deleted INTEGER, base TEXT, created_at TEXT);
      CREATE TABLE IF NOT EXISTS conflicts(id INTEGER PRIMARY KEY, created_at TEXT, body TEXT);
      PRAGMA user_version=1;`);
    if (!this.meta('device')) this.setMeta('device', randomUUID());
  }
  meta(k) { return this.db.prepare('SELECT value FROM meta WHERE key=?').get(k)?.value; }
  setMeta(k,v) { this.db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run(k,String(v)); }
  transaction(fn) { this.db.exec('BEGIN IMMEDIATE'); try { const r=fn(); this.db.exec('COMMIT'); return r; } catch(e) { this.db.exec('ROLLBACK'); throw e; } }
  remote(kind,id) { const row=this.db.prepare('SELECT body FROM records WHERE kind=? AND id=?').get(kind,id); return row ? JSON.parse(row.body) : null; }
  pending() { return this.db.prepare('SELECT * FROM outbox ORDER BY seq').all().map(r=>({...r,patch:JSON.parse(r.patch)})); }
  count() { return this.db.prepare('SELECT count(*) AS n FROM outbox').get().n; }
  snapshot() {
    const maps = Object.fromEntries(groups.map(k=>[k,new Map()]));
    for (const {body} of this.db.prepare('SELECT body FROM records').all()) { const r=JSON.parse(body); maps[r.kind].set(r.id,r); }
    for (const op of this.pending()) {
      const r=maps[op.kind].get(op.id) || {id:op.id,kind:op.kind,data:{id:op.id}};
      maps[op.kind].set(op.id,{...r,data:{...r.data,...op.patch,id:op.id},deleted_at:op.deleted?op.created_at:r.deleted_at});
    }
    const aliases = new Map([...maps.parishes.values()].filter(r=>r.merged_into).map(r=>[r.id,r.merged_into]));
    const resolve=id=>{const seen=new Set();while(aliases.has(id)&&!seen.has(id)){seen.add(id);id=aliases.get(id);}return id;};
    const result=Object.fromEntries(groups.map(k=>[k,[...maps[k].values()].filter(r=>!r.deleted_at).map(r=>({...r.data,id:r.id,_syncUpdatedAt:r.updated_at||null}))]));
    result.addresses=result.addresses.map(r=>({...r,parishId:resolve(r.parishId)}));
    return result;
  }
  initialize(data,legacyBase) {
    if (this.meta('initialized')) return this.snapshot();
    validateSnapshot(data);
    const backup=path.join(this.directory,'before-sqlite-migration.json');
    if(!fs.existsSync(backup))fs.writeFileSync(backup,JSON.stringify(data,null,2),{flag:'wx'});
    const removed=[];
    if(legacyBase)for(const kind of groups){const ids=new Set(data[kind].map(r=>r.id));for(const r of legacyBase[kind]||[])if(!ids.has(r.id))removed.push({kind,id:r.id});}
    this.commit({before:{parishes:[],addresses:[]},after:deduplicate(data),initialize:true,removed});
    return this.snapshot();
  }
  commit({before,after,initialize=false,removed=[]}) {
    validateSnapshot(before); validateSnapshot(after);
    const changed = removed.length > 0 || groups.some(kind => !equal(before[kind], after[kind]));
    if (changed && !initialize) this.backup('antes-de-cambio');
    this.transaction(()=>{
      for (const kind of groups) {
        const old = new Map(before[kind].map(r=>[r.id,r]));
        const next = new Map(after[kind].map(r=>[r.id,r]));
        for (const id of new Set([...old.keys(),...next.keys()])) {
          const a=old.get(id),b=next.get(id);
          if(equal(a,b))continue;
          const patch={};
          if(b) for(const k of new Set([...Object.keys(a||{}),...Object.keys(b)])) {
            if(k!=='id'&&k!=='_syncUpdatedAt'&&!equal(a?.[k],b[k]))patch[k]=b[k]===undefined?null:b[k];
          }
          this.db.prepare('INSERT INTO outbox(op_id,kind,id,patch,deleted,base,created_at) VALUES (?,?,?,?,?,?,?)')
            .run(randomUUID(),kind,id,JSON.stringify(patch),b?0:1,a?._syncUpdatedAt||null,new Date().toISOString());
        }
      }
      for(const r of removed)this.db.prepare('INSERT INTO outbox(op_id,kind,id,patch,deleted,base,created_at) VALUES (?,?,?,?,?,?,?)').run(randomUUID(),r.kind,r.id,'{}',1,null,new Date().toISOString());
      if(initialize)this.setMeta('initialized','1');
    });
    return this.snapshot();
  }
  receive(rows) {
    this.transaction(()=>{for(const r of rows){
      if(!groups.includes(r.kind))throw Error('Respuesta remota inválida.');
      const current=this.remote(r.kind,r.id);
      if(!current||timestamp(r.updated_at)>=timestamp(current.updated_at))this.db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?)').run(r.kind,r.id,JSON.stringify(r));
    }});
  }
  acknowledge(op,result) {
    this.transaction(()=>{
      for(const r of result.rows) {
        const current=this.remote(r.kind,r.id);
        if(!current||timestamp(r.updated_at)>=timestamp(current.updated_at))this.db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?)').run(r.kind,r.id,JSON.stringify(r));
      }
      if(result.conflict)this.db.prepare('INSERT INTO conflicts(created_at,body) VALUES (?,?)').run(new Date().toISOString(),JSON.stringify({operation:op,result}));
      this.db.prepare('DELETE FROM outbox WHERE op_id=?').run(op.op_id);
      const accepted=result.rows.find(r=>r.id===op.id&&r.kind===op.kind);
      // Subsequent offline edits are causally after this one, not independent stale edits.
      if(accepted&&!result.conflict)this.db.prepare('UPDATE outbox SET base=? WHERE kind=? AND id=? AND seq>?').run(accepted.updated_at,op.kind,op.id,op.seq);
    });
  }
  listConflicts() {
    return this.db.prepare('SELECT id,created_at,body FROM conflicts ORDER BY id').all().map(row=>{
      const body=JSON.parse(row.body),op=body.operation||{},rows=body.result?.rows||[];
      const remote=rows.find(r=>r.kind===op.kind&&r.id===op.id)||rows[0]||null;
      return {id:row.id,createdAt:row.created_at,kind:op.kind,recordId:op.id,localPatch:op.patch||{},localDeleted:!!op.deleted,remote:remote?.data||null,remoteUpdatedAt:remote?.updated_at||null};
    });
  }
  resolveConflict(id,choice) {
    const row=this.db.prepare('SELECT body FROM conflicts WHERE id=?').get(Number(id));
    if(!row)throw Error('El conflicto ya no existe.');
    if(!['local','remote'].includes(choice))throw Error('Resolución inválida.');
    this.backup('antes-de-resolver-conflicto');
    const body=JSON.parse(row.body),op=body.operation||{},rows=body.result?.rows||[];
    const remote=rows.find(r=>r.kind===op.kind&&r.id===op.id)||rows[0]||this.remote(op.kind,op.id);
    this.transaction(()=>{
      if(choice==='local'){
        this.db.prepare('INSERT INTO outbox(op_id,kind,id,patch,deleted,base,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(randomUUID(),op.kind,op.id,JSON.stringify(op.patch||{}),op.deleted?1:0,remote?.updated_at||null,new Date().toISOString());
      }
      this.db.prepare('DELETE FROM conflicts WHERE id=?').run(Number(id));
    });
    return this.snapshot();
  }
  backup(label='manual') {
    const folder=path.join(this.directory,'sync-backups');fs.mkdirSync(folder,{recursive:true});
    const filename=path.join(folder,`${Date.now()}-${label}.json`);
    fs.writeFileSync(filename,JSON.stringify({data:this.snapshot(),records:this.db.prepare('SELECT body FROM records').all().map(r=>JSON.parse(r.body)),pending:this.pending(),conflicts:this.db.prepare('SELECT * FROM conflicts').all()},null,2));
    if(label==='antes-de-cambio'){
      const files=fs.readdirSync(folder).filter(n=>n.endsWith('-antes-de-cambio.json')).sort().reverse();
      for(const old of files.slice(50))try{fs.rmSync(path.join(folder,old));}catch{}
    }
    return filename;
  }
  status() {return {initialized:!!this.meta('initialized'),pending:this.count(),conflicts:this.db.prepare('SELECT count(*) AS n FROM conflicts').get().n};}
  close() {this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');this.db.close();}
}
module.exports={Store,validateSnapshot,addressKey};

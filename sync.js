'use strict';
const fs=require('node:fs'), path=require('node:path');
const {createClient}=require('@supabase/supabase-js');
const {Store}=require('./lib/store');
function publicConfig(){let c={};try{c=require('./cloud-defaults.json');}catch{}return {url:process.env.SUPABASE_URL||c.url||'',key:process.env.SUPABASE_ANON_KEY||c.key||''};}
function validateConnection(input){
  const u=new URL(input.url),key=String(input.key||'').trim();
  if(u.protocol!=='https:'||!/^[a-z0-9-]+\.supabase\.co$/.test(u.hostname)||u.username||u.password||u.port||u.pathname!=='/')throw Error('Usa la URL HTTPS de tu proyecto Supabase.');
  let allowed=key.startsWith('sb_publishable_');try{allowed ||= JSON.parse(Buffer.from(key.split('.')[1],'base64url')).role==='anon';}catch{}
  if(!allowed)throw Error('Utiliza la clave pública publishable o anon, nunca service_role ni una clave secreta.');
  return {url:u.origin,key};
}
const timedFetch=(url,init={})=>fetch(url,{...init,signal:init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)});
class SyncService{
  constructor(directory,safeStorage,notify=()=>{},options={}){
    this.store=options.store||new Store(directory);this.safeStorage=safeStorage;this.notify=notify;
    this.filename=path.join(directory,'cloud-session-v2.json');this.state=null;this.client=null;this.busy=false;this.stopped=false;this.online=false;this.realtime=false;this.lastSync=null;this.message='Sincronización sin configurar';
    try{this.state=this.readSecret(this.filename);}catch(e){this.message=e.message;}
    if(!this.state&&fs.existsSync(path.join(directory,'cloud-session.json')))try{
      const old=this.readSecret(path.join(directory,'cloud-session.json'));this.legacyBase=old.base;
      this.state={url:old.url,key:old.key,owner:old.owner,email:old.email,session:{access_token:old.access_token,refresh_token:old.refresh_token,expires_at:Math.floor(old.expires_at/1000),token_type:'bearer',user:{id:old.owner,email:old.email}}};this.writeSecret();
    }catch(e){this.message=e.message;}
    if(this.state)this.store.setMeta('scope',this.state.url+'|'+this.state.owner);
  }
  readSecret(file){try{return JSON.parse(this.safeStorage.decryptString(Buffer.from(fs.readFileSync(file,'utf8'),'base64')));}catch(e){if(e.code==='ENOENT')return null;throw Error('No se pudo leer la sesión protegida. Vuelve a conectar con el mismo usuario.');}}
  writeSecret(){if(!this.safeStorage.isEncryptionAvailable())throw Error('Windows no puede proteger la sesión.');fs.writeFileSync(this.filename+'.tmp',this.safeStorage.encryptString(JSON.stringify(this.state)).toString('base64'));fs.renameSync(this.filename+'.tmp',this.filename);}
  status(){return {...this.store.status(),enabled:!!this.state,email:this.state?.email||'',online:this.online,realtime:this.realtime,busy:this.busy,lastSync:this.lastSync,message:this.message,defaults:publicConfig()};}
  emit(data=false){this.notify({status:this.status(),...(data?{data:this.store.snapshot()}:{})});}
  initialize(data){
    this.store.initialize(data,this.legacyBase);
    this.schedule();return this.store.snapshot();
  }
  makeClient(){
    const state=this.state;
    this.client=createClient(state.url,state.key,{auth:{storageKey:'directory-session',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,storage:{
      getItem:()=>state.session?JSON.stringify(state.session):null,
      setItem:(_k,v)=>{state.session=JSON.parse(v);this.writeSecret();},removeItem:()=>{state.session=null;this.writeSecret();}
    }},global:{fetch:timedFetch}});
    this.channel=this.client.channel('directory-'+state.owner).on('postgres_changes',{event:'*',schema:'public',table:'directory_records',filter:'owner=eq.'+state.owner},()=>this.schedule()).subscribe(s=>{this.realtime=s==='SUBSCRIBED';if(this.realtime)this.schedule();this.emit();});
  }
  start(){if(this.state)this.makeClient();this.timer=setInterval(()=>this.run(),30000);this.timer.unref?.();this.schedule();}
  schedule(){if(this.stopped)return;clearTimeout(this.debounce);this.debounce=setTimeout(()=>this.run(),500);this.debounce.unref?.();}
  async connect(input){
    if(this.busy)throw Error('Espera a que termine la sincronización.');
    const config=validateConnection(input),candidate=createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:timedFetch}});
    const {data,error}=await candidate.auth.signInWithPassword({email:input.email,password:input.password});
    if(error)throw Error('No se pudo iniciar sesión. Revisa el correo, contraseña y conexión.');
    const scope=config.url+'|'+data.user.id;
    if(this.store.meta('scope')&&this.store.meta('scope')!==scope)throw Error('Este equipo está vinculado a otro directorio. Utiliza el mismo proyecto y usuario para proteger los datos locales.');
    const probe=await candidate.from('directory_records').select('id').limit(1);
    if(probe.error)throw Error('Primero ejecuta la migración SQL de esta versión en Supabase.');
    if(this.client){await this.client.removeAllChannels();this.client.auth.stopAutoRefresh();}
    this.store.backup('antes-de-conectar');this.state={...config,owner:data.user.id,email:data.user.email,session:data.session};
    this.writeSecret();this.store.setMeta('scope',scope);this.makeClient();this.schedule();this.emit();return this.status();
  }
  conflicts(){return this.store.listConflicts();}
  resolveConflict(input){
    const data=this.store.resolveConflict(input?.id,input?.choice);
    if(input?.choice==='local')this.schedule();
    this.message=input?.choice==='local'?'Tu cambio se volvió a poner en cola para sincronizar.':'Se conservó el cambio de la otra computadora.';
    this.emit(true);return {status:this.status(),data};
  }
  async disconnect(){
    if(this.busy)throw Error('Espera a que termine la sincronización.');
    if(this.client){await this.client.removeAllChannels();this.client.auth.stopAutoRefresh();}
    this.client=null;this.state=null;this.online=false;this.realtime=false;
    fs.rmSync(this.filename,{force:true});fs.rmSync(path.join(this.store.directory,'cloud-session.json'),{force:true});
    this.message='Sincronización pausada; cambios guardados en este equipo.';this.emit();return this.status();
  }
  async run(){
    if(this.busy||!this.client||this.stopped||!this.store.status().initialized)return this.status();
    this.busy=true;this.message='Sincronizando…';this.emit();
    try{
      const {data:auth,error:authError}=await this.client.auth.getSession();
      if(authError||!auth.session)throw Error('Vuelve a iniciar sesión con el mismo usuario.');
      const schema=await this.client.rpc('directory_schema_version');
      if(schema.error||Number(schema.data)<2)throw Object.assign(new Error('La base sincronizada necesita la actualización 1.3.5 antes de enviar cambios.'),{code:'SCHEMA_OLD'});
      let processed=0;
      while(this.store.count()&&processed<250&&!this.stopped){
        const op=this.store.pending()[0];
        const {data,error}=await this.client.rpc('directory_apply',{p_op_id:op.op_id,p_kind:op.kind,p_id:op.id,p_patch:op.patch,p_deleted:!!op.deleted,p_base:op.base});
        if(error)throw error;if(!data||!Array.isArray(data.rows))throw Error('Respuesta de sincronización inválida.');
        this.store.acknowledge(op,data);processed++;if(processed%25===0)this.emit();
      }
      for(const kind of ['parishes','addresses']){
        let last='';while(true){
          let query=this.client.from('directory_records').select('*').eq('owner',this.state.owner).eq('kind',kind).order('id').limit(500);if(last)query=query.gt('id',last);
          const {data,error}=await query;if(error)throw error;this.store.receive(data);if(data.length<500)break;last=data[data.length-1].id;
        }
      }
      this.online=true;this.lastSync=new Date().toISOString();this.message=this.store.count()?'Enviando cambios pendientes…':'Sincronizado';this.emit(true);
    }catch(e){
      this.online=false;this.message=e.code==='SCHEMA_OLD'?'Sincronización detenida para proteger los datos: falta actualizar la base a 1.3.5. Los cambios permanecen guardados en esta computadora.':/PGRST|42P01|42501/.test(e.code||'')?'Falta aplicar la migración SQL o revisar permisos. Los cambios locales están guardados.':/sesión/.test(e.message||'')?e.message:'Sin conexión o servicio no disponible. Cambios guardados; se reintentará automáticamente.';
    }finally{this.busy=false;this.emit();if(this.online&&this.store.count())this.schedule();}
    return this.status();
  }
  close(){this.stopped=true;clearInterval(this.timer);clearTimeout(this.debounce);this.client?.removeAllChannels();this.client?.auth.stopAutoRefresh();this.store.close();}
}
function registerSyncHandlers(ipcMain,directory,safeStorage,getWindow){
  const service=new SyncService(directory,safeStorage,p=>{const w=getWindow();if(w&&!w.isDestroyed())w.webContents.send('cloud:changed',p);});
  const trusted=e=>{const w=getWindow();if(!w||e.sender!==w.webContents||e.senderFrame!==w.webContents.mainFrame)throw Error('Solicitud no autorizada.');};
  for(const action of ['status','connect','disconnect','conflicts','resolveConflict'])ipcMain.handle('cloud:'+action,(e,input)=>{trusted(e);return service[action](input);});
  ipcMain.handle('cloud:sync',e=>{trusted(e);return service.run();});
  ipcMain.handle('cloud:backup',e=>{trusted(e);return service.store.backup();});
  ipcMain.on('directory:local',(e,action,input)=>{
    try{trusted(e);let data;
      if(action==='load')data={...service.store.status(),data:service.store.snapshot()};
      else if(action==='initialize')data=service.initialize(input);
      else if(action==='commit'){data=service.store.commit(input);service.schedule();service.emit();}
      else throw Error('Acción inválida.');e.returnValue={data};
    }catch(error){e.returnValue={error:error.message};}
  });service.start();return service;
}
module.exports={SyncService,registerSyncHandlers,validateConnection};

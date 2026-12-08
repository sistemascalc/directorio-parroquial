const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {startUpdates}=require('../updates');
function fixture(options={}){
  const app=new EventEmitter();app.isPackaged=true;app.getVersion=()=> '1.3.0';
  const directory=path.join(__dirname,'../test-results','updater-'+randomUUID());
  fs.mkdirSync(directory,{recursive:true});app.getPath=()=>directory;
  const jobs=[],powerMonitor=new EventEmitter();let instance,backups=0,time=0;
  const timers={setTimeout:(fn,ms)=>{const job={fn,ms,type:'timeout'};jobs.push(job);return job;},
    setInterval:(fn,ms)=>{const job={fn,ms,type:'interval'};jobs.push(job);return job;},
    clearTimeout:j=>{j.cleared=true;},clearInterval:j=>{j.cleared=true;}};
  class Updater extends EventEmitter{
    constructor(source){super();this.source=source;instance=this;}
    async checkForUpdates(){this.checks=(this.checks||0)+1;this.emit('checking-for-update');
      if(this.failure)throw Error('offline');if(this.wait)await this.wait;this.emit('update-not-available');}
    quitAndInstall(silent,relaunch){this.installed={silent,relaunch};}
  }
  const service=startUpdates(app,{platform:'win32',updaterModule:{NsisUpdater:Updater},timers,now:()=>time,powerMonitor,
    beforeInstall:()=>{if(options.backupFails)throw Error('disco lleno');backups++;}});
  return {app,jobs,service,powerMonitor,get updater(){return instance;},get backups(){return backups;},advance:ms=>{time+=ms;}};
}
test('busca al iniciar, cada minuto y al volver a la app, sin consultas duplicadas',async()=>{
  const f=fixture();assert.equal(f.jobs[0].ms,3000);assert.equal(f.jobs[1].ms,60000);
  await f.jobs[0].fn();assert.equal(f.updater.checks,1);
  f.app.emit('browser-window-focus');assert.equal(f.updater.checks,1);
  f.advance(60000);await f.jobs[1].fn();assert.equal(f.updater.checks,2);
  f.advance(30000);f.powerMonitor.emit('resume');await new Promise(setImmediate);assert.equal(f.updater.checks,3);
  let done;f.updater.wait=new Promise(r=>{done=r;});const pending=f.service.check();
  await f.service.check();assert.equal(f.updater.checks,4);done();await pending;
  f.app.emit('before-quit');assert.ok(f.jobs.every(j=>j.cleared));
});
test('descarga estable en segundo plano e instala silenciosamente al cerrar después del respaldo',async()=>{
  const f=fixture();assert.equal(f.updater.autoDownload,true);assert.equal(f.updater.allowPrerelease,false);
  assert.equal(f.updater.allowDowngrade,false);assert.equal(f.updater.source.channel,'latest');
  await assert.rejects(f.service.install());
  f.updater.emit('update-available',{version:'1.3.1'});assert.equal(f.service.status().phase,'downloading');
  await f.service.check();assert.equal(f.updater.checks,undefined);
  f.updater.emit('update-downloaded',{version:'1.3.1'});
  assert.equal(f.updater.autoInstallOnAppQuit,true);assert.equal(f.updater.installed,undefined);
  f.app.emit('before-quit');assert.equal(f.backups,1);
});
test('reiniciar e instalar crea un respaldo y no ejecuta dos instalaciones',async()=>{
  const f=fixture();f.updater.emit('update-downloaded',{version:'1.3.1'});
  await f.service.install();await f.service.install();await new Promise(setImmediate);
  assert.equal(f.backups,1);assert.deepEqual(f.updater.installed,{silent:true,relaunch:true});
  f.app.emit('before-quit');assert.equal(f.backups,1);
});
test('un corte de internet permite reintentar y descargar después',async()=>{
  const f=fixture();f.updater.failure=true;await f.service.check();assert.equal(f.service.status().phase,'error');
  f.updater.failure=false;f.advance(60000);await f.jobs[1].fn();assert.equal(f.service.status().phase,'current');
  assert.equal(f.updater.checks,2);f.app.emit('before-quit');
});
test('no instala si falla el respaldo y puede seguir usando los datos',async()=>{
  const f=fixture({backupFails:true});f.updater.emit('update-downloaded',{version:'1.3.1'});
  await assert.rejects(f.service.install(),/disco lleno/);assert.equal(f.updater.installed,undefined);
  f.app.emit('before-quit');assert.equal(f.updater.autoInstallOnAppQuit,false);
});
test('aplaza la instalación durante el apagado de Windows',()=>{
  const f=fixture();f.updater.emit('update-downloaded',{version:'1.3.1'});
  f.service.deferForShutdown();assert.equal(f.updater.autoInstallOnAppQuit,false);
  f.app.emit('before-quit');assert.equal(f.backups,0);
});

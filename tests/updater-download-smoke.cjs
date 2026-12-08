// Download the actual built NSIS installer through electron-updater, in an isolated
// profile. Intercept only the final executable launch so this test never installs.
const {spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const root=path.join(__dirname,'..');
if(!process.versions.electron){
  const dir=path.join(root,'test-results','update-download-'+randomUUID());fs.mkdirSync(dir,{recursive:true});
  const env={...process.env,UPDATE_SMOKE_DIR:dir};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(require('electron'),[__filename],{env,stdio:'inherit',windowsHide:true});
  const timeout=setTimeout(()=>child.kill(),90000);
  child.on('exit',code=>{clearTimeout(timeout);assert.equal(code,0);const report=JSON.parse(fs.readFileSync(path.join(dir,'result.json')));assert.equal(report.version,'1.3.0');assert.equal(report.hashMatches,true);assert.equal(report.install.isSilent,true);assert.equal(report.install.isForceRunAfter,false);console.log(JSON.stringify({result:'OK',...report,installerLaunched:false}));});
}else{
  const {app}=require('electron'),{NsisUpdater}=require('electron-updater');
  const {ElectronAppAdapter}=require('electron-updater/out/ElectronAppAdapter');
  const {ElectronHttpExecutor}=require('electron-updater/out/electronHttpExecutor');
  const http=require('node:http'),dir=process.env.UPDATE_SMOKE_DIR;app.setPath('userData',dir);
  let server,updater,report;
  class IsolatedApp extends ElectronAppAdapter{
    get version(){return '1.2.0';}get isPackaged(){return true;}
    get userDataPath(){return dir;}get baseCachePath(){return dir;}
    get appUpdateConfigPath(){return path.join(root,'dist/win-unpacked/resources/app-update.yml');}
  }
  app.whenReady().then(async()=>{
    const allowed=new Set(['latest.yml','Directorio-Parroquial-Instalador-1.3.0-x64.exe']);
    server=http.createServer((req,res)=>{const file=new URL(req.url,'http://localhost').pathname.slice(1);if(!allowed.has(file)){res.writeHead(404);res.end();return;}const absolute=path.join(root,'dist',file);res.setHeader('Content-Length',fs.statSync(absolute).size);fs.createReadStream(absolute).pipe(res);});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    updater=new NsisUpdater(null,new IsolatedApp(app));
    updater.httpExecutor=new ElectronHttpExecutor();updater.disableDifferentialDownload=true;
    updater.setFeedURL({provider:'generic',url:'http://127.0.0.1:'+server.address().port});
    updater.autoDownload=true;updater.autoInstallOnAppQuit=false;
    updater.logger={info:()=>{},warn:()=>{},error:()=>{}};
    updater.on('error',e=>{console.error(e);app.exit(1);});
    updater.on('update-downloaded',info=>{
      const expected=fs.readFileSync(path.join(root,'dist/latest.yml'),'utf8').match(/sha512: (\S+)/)[1];
      report={version:info.version,hashMatches:createHash('sha512').update(fs.readFileSync(info.downloadedFile)).digest('base64')===expected};
      updater.autoInstallOnAppQuit=true;
      setImmediate(()=>{server.close();app.quit();});
    });
    updater.doInstall=options=>{report.install=options;fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(report));return true;};
    const result=await updater.checkForUpdates();assert.ok(result.downloadPromise);await result.downloadPromise;
  }).catch(e=>{console.error(e);app.exit(1);});
}

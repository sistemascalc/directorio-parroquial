const {_electron:electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const asar=require('@electron/asar');
const root=path.join(__dirname,'..'),bundle=path.join(root,'dist/win-unpacked/resources/app.asar');
for(const name of ['main.js','sync.js','updates.js','lib/store.js','renderer/index.html','renderer/cloud.js','renderer/normalize.js'])assert.deepEqual(asar.extractFile(bundle,path.normalize(name)),fs.readFileSync(path.join(root,name)),name+' must match source');
const runtimePackage=JSON.parse(asar.extractFile(bundle,path.join('node_modules','electron-updater','package.json')));assert.equal(runtimePackage.version,'6.8.11');
const dir=path.join(root,'test-results','packaged-'+randomUUID());fs.mkdirSync(dir,{recursive:true});
const env={...process.env,DIRECTORIO_PARROQUIAL_DATA_DIR:dir,DIRECTORIO_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
(async()=>{
  const app=await electron.launch({executablePath:path.join(root,'dist/win-unpacked/Directorio Parroquial.exe'),args:[],env,timeout:60000});
  try{const page=await app.firstWindow();await page.waitForFunction(()=>window.directoryStore);assert.equal(await page.evaluate(()=>window.parishPrinter.version()),'1.3.0');assert.ok((await page.evaluate(()=>window.directoryLocal.request('load'))).initialized);
    const updates=await page.evaluate(()=>window.parishUpdates.status());assert.notEqual(updates.phase,'disabled');assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
    console.log(JSON.stringify({result:'OK',packagedVersion:'1.3.0',updater:runtimePackage.version,sqlite:'OK',contextIsolation:'OK'}));
  }finally{await app.close();}
  const manifest=fs.readFileSync(path.join(root,'dist/latest.yml'),'utf8');const digest=manifest.match(/sha512: (\S+)/)[1];const exe=fs.readFileSync(path.join(root,'dist/Directorio-Parroquial-Instalador-1.3.0-x64.exe'));assert.equal(createHash('sha512').update(exe).digest('base64'),digest);console.log('Installer SHA-512 matches latest.yml');
})().catch(e=>{console.error(e);process.exitCode=1;});

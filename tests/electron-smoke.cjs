const {_electron:electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const root=path.join(__dirname,'..'),dir=path.join(root,'test-results','electron-'+randomUUID());fs.mkdirSync(dir,{recursive:true});
const env={...process.env,DIRECTORIO_PARROQUIAL_DATA_DIR:dir,DIRECTORIO_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
const errors=[];
async function launch(){const app=await electron.launch({args:[root],env,timeout:60000});const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>window.directoryStore&&document.getElementById('statParishes').textContent!=='');return {app,page};}
(async()=>{
  let {app,page}=await launch();
  try{
    const runtime=await app.evaluate(()=>({node:process.versions.node,sqlite:!!process.getBuiltinModule('node:sqlite').DatabaseSync}));assert.equal(runtime.sqlite,true);
    const initial=await page.evaluate(()=>window.directoryStore.snapshot());assert.ok(initial.parishes.length>0);
    const capture=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));
    if(capture)fs.writeFileSync(path.join(dir,'pantalla.png'),Buffer.from(capture,'base64'));
    await page.evaluate(()=>activateTab('parishes'));
    await page.locator('#parishName').fill('Prueba sin internet');await page.locator('#parishAddress').fill('Calle Prueba 98765');await page.locator('#parishColonyMunicipality').fill('Centro, Tepic');await page.locator('#parishPostalCode').fill('00100');await page.locator('#parishState').fill('Nayarit');
    await page.locator('#parishForm button[type=submit]').click();
    assert.ok((await page.evaluate(()=>window.directoryStore.snapshot())).parishes.some(p=>p.name==='Prueba sin internet'&&p.postalCode==='00100'));
    const deleted=initial.parishes[0].id;page.on('dialog',d=>d.accept());await page.evaluate(id=>window.deleteParish(id),deleted);
    await page.evaluate(()=>{const ids=window.directoryStore.snapshot().addresses.slice(0,2).map(a=>a.id);ids.forEach(id=>selectedPrintAddressIds.add(id));window.requestEnvelopePrint=async()=>{};printSelectedAddresses();});
    assert.equal(await page.locator('#printRoot .print-envelope').count(),2);
    const pdf=await app.evaluate(async({BrowserWindow})=>{const b=await BrowserWindow.getAllWindows()[0].webContents.printToPDF({preferCSSPageSize:true,printBackground:true});return b.toString('base64');});
    const buffer=Buffer.from(pdf,'base64');fs.writeFileSync(path.join(dir,'sobres.pdf'),buffer);
    const boxes=[...buffer.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];assert.equal(boxes.length,2);for(const b of boxes){assert.ok(Math.abs(Number(b[1])-95/25.4*72)<1);assert.ok(Math.abs(Number(b[2])-160/25.4*72)<1);}
    await app.close();({app,page}=await launch());const after=await page.evaluate(()=>window.directoryStore.snapshot());assert.ok(!after.parishes.some(p=>p.id===deleted));assert.ok(after.parishes.some(p=>p.name==='Prueba sin internet'));assert.ok(await page.evaluate(()=>window.directoryLocal.request('load').pending>0));
    // Simulate a profile from 1.1.9, with only localStorage and no SQLite yet.
    await page.evaluate(()=>{localStorage.setItem('domicilios_parroquias_v1',JSON.stringify([{id:'old',name:'Perfil anterior',address:'Calle Anterior 37, Tepic',postalCode:'00400',extra:'conservar'}]));localStorage.setItem('domicilios_registros_v1','[]');});
    await app.close();for(const name of ['directory.sqlite','directory.sqlite-wal','directory.sqlite-shm','before-sqlite-migration.json']){const file=path.join(dir,name);if(fs.existsSync(file))fs.unlinkSync(file);}
    ({app,page}=await launch());const migrated=await page.evaluate(()=>window.directoryStore.snapshot());assert.equal(migrated.parishes.length,1);assert.equal(migrated.parishes[0].postalCode,'00400');assert.equal(migrated.parishes[0].extra,'conservar');assert.equal(migrated.addresses.length,0);
    assert.deepEqual(errors,[]);console.log(JSON.stringify({result:'OK',runtime,parishes:after.parishes.length,addresses:after.addresses.length,envelopePages:boxes.length,legacyMigration:'OK',artifacts:dir}));
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

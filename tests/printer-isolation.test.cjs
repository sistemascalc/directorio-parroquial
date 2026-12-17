const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createPrinterService}=require('../printers');

function decodeDataUrl(url){
  const prefix='data:text/html;charset=utf-8;base64,';
  assert.ok(url.startsWith(prefix));
  return Buffer.from(url.slice(prefix.length),'base64').toString('utf8');
}

function makeFixture(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'directorio-printer-'));
  const settings=path.join(dir,'printer-settings.json');
  fs.writeFileSync(settings,JSON.stringify({deviceName:'TEST PRINTER',offsetX:0,offsetY:-12}));
  const mainWindow={
    isDestroyed:()=>false,
    webContents:{getPrintersAsync:async()=>[{name:'TEST PRINTER',displayName:'TEST PRINTER',isDefault:true}]}
  };
  const windows=[];
  const createPrintWindow=()=>{
    const record={url:'',destroyed:false,printCalls:0};
    const window={
      loadURL:async url=>{record.url=url;},
      isDestroyed:()=>record.destroyed,
      destroy:()=>{record.destroyed=true;},
      webContents:{
        executeJavaScript:async()=>1,
        print:(options,callback)=>{record.printCalls++;record.options=options;callback(true,'');}
      }
    };
    record.window=window;
    windows.push(record);
    return window;
  };
  const service=createPrinterService(settings,()=>mainWindow,{createPrintWindow,wait:async()=>{}});
  return {service,windows};
}

test('dos parroquias homónimas generan ventanas y documentos distintos',async()=>{
  const {service,windows}=makeFixture();
  const oro='<!doctype html><html><body><div class="print-envelope">Santo Niño de Atocha · Calle Oro 24</div></body></html>';
  const pinar='<!doctype html><html><body><div class="print-envelope">Santo Niño de Atocha · Av. Pinar 3001</div></body></html>';

  const first=await service.print({jobId:'oro',html:oro});
  const second=await service.print({jobId:'pinar',html:pinar});

  assert.equal(first.success,true);
  assert.equal(second.success,true);
  assert.equal(windows.length,2);
  assert.notEqual(windows[0].window,windows[1].window);
  assert.match(decodeDataUrl(windows[0].url),/Calle Oro 24/);
  assert.doesNotMatch(decodeDataUrl(windows[0].url),/Av\. Pinar 3001/);
  assert.match(decodeDataUrl(windows[1].url),/Av\. Pinar 3001/);
  assert.doesNotMatch(decodeDataUrl(windows[1].url),/Calle Oro 24/);
  assert.equal(windows[0].printCalls,1);
  assert.equal(windows[1].printCalls,1);
  assert.equal(windows[0].destroyed,true);
  assert.equal(windows[1].destroyed,true);
});

test('rechaza imprimir sin un documento de sobre válido',async()=>{
  const {service,windows}=makeFixture();
  const result=await service.print({jobId:'bad',html:'<html>sin sobre</html>'});
  assert.equal(result.success,false);
  assert.equal(result.code,'PRINT_ERROR');
  assert.equal(windows.length,0);
});

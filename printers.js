'use strict';
const fs = require('node:fs');
const path = require('node:path');

function createPrinterService(settingsFile, getWindow, dependencies = {}) {
  let printing = false;
  const wait = dependencies.wait || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const createPrintWindow = dependencies.createPrintWindow || (() => {
    const { BrowserWindow } = require('electron');
    return new BrowserWindow({
      show: false,
      width: 900,
      height: 700,
      backgroundColor: '#ffffff',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    });
  });

  function readLayout(deviceName) {
    const defaults = deviceName === 'Canon GX7000 series' ? { offsetX: -60, offsetY: -12 } : { offsetX: 0, offsetY: -12 };
    try {
      const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      if (saved.deviceName === deviceName && Number.isFinite(saved.offsetX) && Number.isFinite(saved.offsetY) && saved.offsetX >= -60 && saved.offsetX <= 37 && saved.offsetY >= -42 && saved.offsetY <= 0) return {offsetX:saved.offsetX,offsetY:saved.offsetY};
    } catch {}
    return defaults;
  }

  function readName() {
    try {
      const value = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      return typeof value.deviceName === 'string' ? value.deviceName : '';
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Configuración de impresora:', error.message);
      return '';
    }
  }

  async function list() {
    const window = getWindow();
    if (!window || window.isDestroyed?.()) throw Error('La ventana principal no está disponible.');
    const printers = await window.webContents.getPrintersAsync();
    const selected = readName();
    return {
      selected,
      layout: readLayout(selected),
      printers: printers.map(p => ({ name: p.name, displayName: p.displayName || p.name, isDefault: p.isDefault }))
    };
  }

  async function save(deviceName) {
    let layout;
    if (deviceName && typeof deviceName === 'object') {
      layout = {offsetX:deviceName.offsetX,offsetY:deviceName.offsetY};
      deviceName = deviceName.deviceName;
      if (!Number.isFinite(layout.offsetX) || !Number.isFinite(layout.offsetY) || layout.offsetX < -60 || layout.offsetX > 37 || layout.offsetY < -42 || layout.offsetY > 0) throw Error('La posición queda fuera del sobre.');
    }
    const info = await list();
    if (typeof deviceName !== 'string' || !info.printers.some(p => p.name === deviceName)) {
      throw Error('Selecciona una impresora instalada en Windows.');
    }
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile + '.tmp', JSON.stringify({ deviceName, ...(layout || readLayout(deviceName)) }, null, 2));
    fs.renameSync(settingsFile + '.tmp', settingsFile);
    return { deviceName };
  }

  function validatePayload(payload) {
    const html = payload?.html;
    if (typeof html !== 'string' || !html.trim()) throw Error('No hay contenido preparado para imprimir.');
    if (Buffer.byteLength(html, 'utf8') > 5_000_000) throw Error('El trabajo de impresión es demasiado grande.');
    if (!html.includes('class="print-envelope"')) throw Error('El formato del sobre no es válido.');
    return html;
  }

  async function loadPrintDocument(printWindow, html) {
    const url = 'data:text/html;charset=utf-8;base64,' + Buffer.from(html, 'utf8').toString('base64');
    await printWindow.loadURL(url);
    await printWindow.webContents.executeJavaScript(`(async()=>{
      if(document.fonts) await document.fonts.ready;
      await Promise.all([...document.images].map(img=>img.complete?true:new Promise(resolve=>{img.onload=img.onerror=resolve;})));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return document.querySelectorAll('.print-envelope').length;
    })()`, true);
    // Chromium puede conservar la instantánea anterior si el trabajo se dispara
    // inmediatamente. Esta pausa ocurre en una ventana nueva y garantiza un
    // documento independiente para cada sobre.
    await wait(150);
  }

  async function print(payload) {
    if (printing) return { success: false, code: 'BUSY', message: 'Ya se está enviando un trabajo de impresión.' };
    printing = true;
    let printWindow;
    try {
      const html = validatePayload(payload);
      const { printers, selected } = await list();
      if (!selected || !printers.some(p => p.name === selected)) {
        return { success: false, code: 'PRINTER_UNAVAILABLE', message: 'Elige una impresora disponible para la app.' };
      }

      printWindow = createPrintWindow();
      await loadPrintDocument(printWindow, html);

      const result = await new Promise(resolve => {
        printWindow.webContents.print({
          silent: true,
          deviceName: selected,
          printBackground: false,
          color: false,
          copies: 1,
          collate: true,
          pagesPerSheet: 1,
          duplexMode: 'simplex',
          scaleFactor: 100,
          margins: { marginType: 'none' },
          pageSize: { width: 95000, height: 160000 },
          landscape: false
        }, (success, reason) => resolve({
          success,
          code: success ? 'PRINTED' : 'PRINT_FAILED',
          jobId: String(payload?.jobId || ''),
          message: success ? 'Sobres enviados a la impresora.' : `No se pudo imprimir: ${reason || 'revisa la impresora.'}`
        }));
      });

      // Da tiempo a Windows para terminar de consumir la instantánea antes de
      // destruir la ventana aislada del trabajo.
      await wait(300);
      return result;
    } catch (error) {
      return { success: false, code: 'PRINT_ERROR', message: `No se pudo imprimir: ${error.message}` };
    } finally {
      if (printWindow && !printWindow.isDestroyed?.()) printWindow.destroy();
      printing = false;
    }
  }

  return { list, save, print };
}

function registerPrinterHandlers(ipcMain, settingsFile, getWindow) {
  const service = createPrinterService(settingsFile, getWindow);
  function trusted(event) {
    const win = getWindow();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw Error('Solicitud de impresión no autorizada.');
    }
  }
  for (const [channel, action] of [
    ['printers:list', () => service.list()],
    ['printers:save', value => service.save(value)],
    ['printers:print', payload => service.print(payload)]
  ]) {
    ipcMain.handle(channel, (event, value) => { trusted(event); return action(value); });
  }
}

module.exports = { createPrinterService, registerPrinterHandlers };

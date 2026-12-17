'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function createPrinterService(settingsFile, getWindow, dependencies = {}) {
  let printing = false;
  const wait = dependencies.wait || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const createPrintWindow = dependencies.createPrintWindow || (jobId => {
    const { BrowserWindow } = require('electron');
    const partition = 'print-job-' + String(jobId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    return new BrowserWindow({
      show: false,
      width: 900,
      height: 700,
      title: `Sobre ${jobId}`,
      backgroundColor: '#ffffff',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition
      }
    });
  });

  function readLayout(deviceName) {
    const defaults = deviceName === 'Canon GX7000 series' ? { offsetX: -60, offsetY: -12 } : { offsetX: 0, offsetY: -12 };
    try {
      const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      if (saved.deviceName === deviceName && Number.isFinite(saved.offsetX) && Number.isFinite(saved.offsetY) && saved.offsetX >= -60 && saved.offsetX <= 37 && saved.offsetY >= -42 && saved.offsetY <= 0) {
        return { offsetX: saved.offsetX, offsetY: saved.offsetY };
      }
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
      printers: printers.map(printer => ({
        name: printer.name,
        displayName: printer.displayName || printer.name,
        isDefault: printer.isDefault
      }))
    };
  }

  async function save(deviceName) {
    let layout;
    if (deviceName && typeof deviceName === 'object') {
      layout = { offsetX: deviceName.offsetX, offsetY: deviceName.offsetY };
      deviceName = deviceName.deviceName;
      if (!Number.isFinite(layout.offsetX) || !Number.isFinite(layout.offsetY) || layout.offsetX < -60 || layout.offsetX > 37 || layout.offsetY < -42 || layout.offsetY > 0) {
        throw Error('La posición queda fuera del sobre.');
      }
    }
    const info = await list();
    if (typeof deviceName !== 'string' || !info.printers.some(printer => printer.name === deviceName)) {
      throw Error('Selecciona una impresora instalada en Windows.');
    }
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile + '.tmp', JSON.stringify({ deviceName, ...(layout || readLayout(deviceName)) }, null, 2));
    fs.renameSync(settingsFile + '.tmp', settingsFile);
    return { deviceName };
  }

  function validatePayload(payload) {
    const html = payload?.html;
    const jobId = String(payload?.jobId || '').trim();
    if (typeof html !== 'string' || !html.trim()) throw Error('No hay contenido preparado para imprimir.');
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(jobId)) throw Error('El trabajo de impresión no tiene un identificador válido.');
    if (Buffer.byteLength(html, 'utf8') > 5_000_000) throw Error('El trabajo de impresión es demasiado grande.');
    if (!html.includes('class="print-envelope"')) throw Error('El formato del sobre no es válido.');
    return { html, jobId };
  }

  function addUniqueTitle(html, jobId) {
    const title = `<title>Directorio Parroquial · ${jobId}</title>`;
    if (/<title[\s>]/i.test(html)) return html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, title);
    return html.replace(/<head([^>]*)>/i, `<head$1>${title}`);
  }

  async function loadPrintDocument(printWindow, html, jobId) {
    const prepared = addUniqueTitle(html, jobId);
    let temporaryFile = '';

    // En Electron real se usa un archivo distinto por trabajo. Esto evita que
    // Chromium o el controlador de Windows reutilicen la imagen del sobre previo.
    if (typeof printWindow.loadFile === 'function') {
      const folder = path.join(os.tmpdir(), 'directorio-parroquial-print');
      fs.mkdirSync(folder, { recursive: true });
      temporaryFile = path.join(folder, `sobre-${jobId}-${Date.now()}.html`);
      fs.writeFileSync(temporaryFile, prepared, 'utf8');
      await printWindow.loadFile(temporaryFile);
    } else {
      const url = 'data:text/html;charset=utf-8;base64,' + Buffer.from(prepared, 'utf8').toString('base64');
      await printWindow.loadURL(url);
    }

    const loaded = await printWindow.webContents.executeJavaScript(`(async()=>{
      if(document.fonts) await document.fonts.ready;
      await Promise.all([...document.images].map(img=>img.complete?true:new Promise(resolve=>{img.onload=img.onerror=resolve;})));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return {
        count: document.querySelectorAll('.print-envelope').length,
        jobId: document.body.dataset.printJobId || '',
        title: document.title,
        text: document.body.innerText
      };
    })()`, true);

    const count = typeof loaded === 'number' ? loaded : Number(loaded?.count || 0);
    if (count < 1) throw Error('El sobre no terminó de cargarse.');
    if (loaded && typeof loaded === 'object' && loaded.jobId && loaded.jobId !== jobId) {
      throw Error('La impresora recibió un trabajo anterior. Vuelve a intentar.');
    }

    // Pausa en una ventana y partición nuevas para que Windows capture este
    // documento, no el bitmap del trabajo anterior.
    await wait(500);
    return temporaryFile;
  }

  async function print(payload) {
    if (printing) return { success: false, code: 'BUSY', message: 'Ya se está enviando un trabajo de impresión.' };
    printing = true;
    let printWindow;
    let temporaryFile = '';
    try {
      const { html, jobId } = validatePayload(payload);
      const { printers, selected } = await list();
      if (!selected || !printers.some(printer => printer.name === selected)) {
        return { success: false, code: 'PRINTER_UNAVAILABLE', message: 'Elige una impresora disponible para la app.' };
      }

      printWindow = createPrintWindow(jobId);
      temporaryFile = await loadPrintDocument(printWindow, html, jobId);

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
          jobId,
          message: success ? 'Sobre enviado a la impresora.' : `No se pudo imprimir: ${reason || 'revisa la impresora.'}`
        }));
      });

      // Mantiene viva la ventana hasta que el spooler termina de consumir el
      // documento único. Algunos controladores Canon necesitan esta espera.
      await wait(1000);
      return result;
    } catch (error) {
      return { success: false, code: 'PRINT_ERROR', message: `No se pudo imprimir: ${error.message}` };
    } finally {
      if (printWindow && !printWindow.isDestroyed?.()) printWindow.destroy();
      if (temporaryFile) {
        try { fs.rmSync(temporaryFile, { force: true }); } catch {}
      }
      printing = false;
    }
  }

  return { list, save, print };
}

function registerPrinterHandlers(ipcMain, settingsFile, getWindow) {
  const service = createPrinterService(settingsFile, getWindow);
  function trusted(event) {
    const window = getWindow();
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw Error('Solicitud de impresión no autorizada.');
    }
  }
  for (const [channel, action] of [
    ['printers:list', () => service.list()],
    ['printers:save', value => service.save(value)],
    ['printers:print', payload => service.print(payload)]
  ]) {
    ipcMain.handle(channel, (event, value) => {
      trusted(event);
      return action(value);
    });
  }
}

module.exports = { createPrinterService, registerPrinterHandlers };

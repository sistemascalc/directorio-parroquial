'use strict';
const fs = require('node:fs');
const path = require('node:path');

function validSource(v) {
  return v && v.provider === 'github' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(v.owner || '') &&
    /^[A-Za-z0-9_.-]+$/.test(v.repo || '') && !['.', '..'].includes(v.repo);
}
function loadSource(app) {
  const override = path.join(app.getPath('userData'), 'update-source.json');
  const source = JSON.parse(fs.readFileSync(fs.existsSync(override) ? override : path.join(__dirname, 'update-source.json'), 'utf8'));
  return validSource(source) ? {provider:'github', owner:source.owner, repo:source.repo, channel:'latest'} : null;
}
function startUpdates(app, deps = {}) {
  const {ipcMain, powerMonitor, getWindow = () => null, beforeInstall = () => {}} = deps;
  const timers = deps.timers || {setTimeout, setInterval, clearTimeout, clearInterval};
  const now = deps.now || Date.now;
  let state = {phase:'disabled', message:'Actualizaciones disponibles en la app instalada.', currentVersion:app.getVersion?.()};
  let updater, checking = false, ready = false, installing = false, prepared = false, shutdown = false, lastCheck = -Infinity;
  let initial, periodic;
  const emit = next => {
    state = {...state, ...next};
    const w = getWindow();
    if (w && !w.isDestroyed()) w.webContents.send('updates:changed', state);
  };
  const log = message => {
    try {
      const file = path.join(app.getPath('userData'), 'updates.log');
      if (fs.existsSync(file) && fs.statSync(file).size > 1048576) {
        fs.copyFileSync(file, file + '.previous'); fs.truncateSync(file);
      }
      fs.appendFileSync(file, new Date().toISOString() + ' ' + message + '\n');
    } catch {}
  };
  const prepare = () => { if (!prepared) { beforeInstall(); prepared = true; } };
  const check = async ({force = true} = {}) => {
    if (!updater || checking || ready || installing || state.phase === 'downloading' || (!force && now() - lastCheck < 30000)) return state;
    checking = true; lastCheck = now();
    try { await updater.checkForUpdates(); }
    catch (e) { log(e.message); emit({phase:'error', message:'Sin conexión para actualizar. Se reintentará automáticamente.'}); }
    finally { checking = false; }
    return state;
  };
  const install = async () => {
    if (!ready) throw Error('Todavía no hay una actualización descargada.');
    if (installing) return {ok:true};
    prepare(); installing = true;
    setImmediate(() => {
      try { updater.quitAndInstall(true, true); }
      catch (e) { installing = false; log(e.message); emit({phase:'ready', message:'No se pudo instalar. Cierra y vuelve a abrir la aplicación para reintentar.'}); }
    });
    return {ok:true};
  };
  const deferForShutdown = () => { shutdown = true; if (updater) updater.autoInstallOnAppQuit = false; };
  const service = {check, install, deferForShutdown, status:() => state};
  if (ipcMain) {
    for (const [action, fn] of Object.entries({status:() => state, check, wake:() => check({force:false}), install})) {
      ipcMain.handle('updates:' + action, event => {
        const w = getWindow();
        if (!w || event.sender !== w.webContents || event.senderFrame !== w.webContents.mainFrame) throw Error('Solicitud no autorizada.');
        return fn();
      });
    }
  }
  if (!app.isPackaged || (deps.platform || process.platform) !== 'win32') return service;
  try {
    const source = loadSource(app);
    if (!source) throw Error('Falta configurar el repositorio de actualizaciones.');
    const {NsisUpdater} = deps.updaterModule || require('electron-updater');
    updater = new NsisUpdater(source);
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.logger = {info:log, warn:log, error:log, debug:() => {}};
    updater.on('checking-for-update', () => emit({phase:'checking', message:'Buscando actualizaciones…'}));
    updater.on('update-available', info => emit({phase:'downloading', version:info.version, message:'Descargando actualización en segundo plano…'}));
    updater.on('download-progress', progress => emit({phase:'downloading', message:'Descargando actualización: ' + Math.floor(progress.percent) + '%'}));
    updater.on('update-not-available', () => emit({phase:'current', message:'Aplicación actualizada · comprobación automática cada minuto.'}));
    updater.on('update-downloaded', info => {
      ready = true; prepared = false; updater.autoInstallOnAppQuit = !shutdown;
      emit({phase:'ready', version:info.version, message:'Versión ' + info.version + ' lista. Se instalará al cerrar, o puedes reiniciar ahora.'});
    });
    updater.on('error', error => {
      installing = false; log(error.message);
      emit({phase:ready ? 'ready' : 'error', message:ready ? 'Actualización lista para instalar.' : 'Actualización no disponible. Se reintentará automáticamente.'});
    });
    emit({phase:'idle', message:'Actualizaciones automáticas activadas.'});
  } catch (e) { log(e.message); emit({phase:'disabled', message:e.message}); return service; }

  const minutes = Number(process.env.UPDATE_CHECK_INTERVAL_MINUTES);
  const interval = Math.max(1, Number.isFinite(minutes) && minutes > 0 ? minutes : 1) * 60000;
  initial = timers.setTimeout(() => check({force:false}), 3000);
  periodic = timers.setInterval(() => check({force:false}), interval);
  initial.unref?.(); periodic.unref?.();
  app.on('browser-window-focus', () => check({force:false}));
  powerMonitor?.on('resume', () => { shutdown = false; if (ready) updater.autoInstallOnAppQuit = true; check({force:false}); });
  powerMonitor?.on('shutdown', deferForShutdown);
  app.on('before-quit', () => {
    timers.clearTimeout(initial); timers.clearInterval(periodic);
    if (ready && !shutdown) {
      try { prepare(); }
      catch (e) { updater.autoInstallOnAppQuit = false; log('No se instala sin respaldo: ' + e.message); }
    }
  });
  return service;
}
module.exports = {startUpdates, validSource, loadSource};

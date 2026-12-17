'use strict';
(function () {
  const api = window.parishPrinter;
  if (api?.version) api.version().then(version => {
    const label = document.getElementById('appVersion');
    label.textContent = `Versión ${version}`;
    label.hidden = false;
  }).catch(() => {});
  let printing = false;
  let pendingSelection = null;
  const button = document.getElementById('printerSettingsButton');
  const dialog = document.getElementById('printerSettingsDialog');
  const select = document.getElementById('savedPrinter');
  const status = document.getElementById('printerStatus');
  const error = document.getElementById('printerSettingsError');
  const save = document.getElementById('savePrinter');
  const offsetX = document.getElementById('printOffsetX');
  const offsetY = document.getElementById('printOffsetY');
  window.isEnvelopePrinting = () => printing;

  function fitEnvelopes(layout = {offsetX:0,offsetY:-12}) {
    for (const recipient of document.querySelectorAll('#printRoot .print-recipient')) {
      const measure=document.createElement('div');
      measure.style.cssText='position:fixed;left:-10000px;top:0;visibility:hidden;width:58mm;line-height:1.2;color:#111;overflow-wrap:anywhere';
      measure.style.fontFamily=getComputedStyle(document.body).fontFamily;
      measure.innerHTML=recipient.innerHTML;
      for(const child of measure.children) {
        const name=child.className;
        if(name==='print-name') child.style.cssText+=';font-size:11pt;font-weight:900;text-transform:uppercase;margin-bottom:2mm';
        if(name==='print-address') child.style.cssText+=';font-size:10pt;font-weight:800;white-space:pre-line';
      }
      if(measure.firstElementChild) measure.firstElementChild.style.cssText+=';font-size:11pt!important;text-transform:none!important;margin-bottom:1mm!important';
      document.body.append(measure);
      const maximum=42*96/25.4;
      const height=measure.getBoundingClientRect().height || 1;
      const scale=Math.min(1,maximum/height);
      measure.remove();
      recipient.style.setProperty('transform',`scale(${scale})`,'important');
      recipient.style.setProperty('left', `${60+layout.offsetX}mm`, 'important');
      recipient.style.setProperty('top', `${42+layout.offsetY}mm`, 'important');
    }
  }

  function createJobId(){
    if(window.crypto?.randomUUID) return window.crypto.randomUUID();
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function buildPrintDocument(jobId){
    const root=document.getElementById('printRoot');
    const envelopes=[...root.querySelectorAll('.print-envelope')];
    if(!envelopes.length) throw Error('No hay sobres preparados para imprimir.');
    const bodyFont=getComputedStyle(document.body).fontFamily || 'Arial, sans-serif';
    const content=envelopes.map(node=>node.outerHTML).join('');
    return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="print-job-id" content="${jobId}">
<style>
@page{size:95mm 160mm;margin:0}
*{box-sizing:border-box}
html,body{width:95mm;margin:0;padding:0;background:#fff;color:#111;font-family:${bodyFont}}
.print-envelope{display:block;position:relative;width:95mm;height:160mm;margin:0;padding:0;border:0;overflow:hidden;background:#fff;break-after:page;page-break-after:always}
.print-envelope:last-child{break-after:auto;page-break-after:auto}
.print-canvas{position:absolute;left:95mm;top:0;width:160mm;height:95mm;transform:rotate(90deg);transform-origin:top left}
.print-recipient{position:absolute;width:58mm;line-height:1.2;overflow-wrap:anywhere;transform-origin:top left;color:#111}
.print-name{font-size:11pt;font-weight:900;text-transform:uppercase;margin-bottom:2mm}
.print-address{white-space:pre-line;font-size:10pt;font-weight:800}
</style>
</head>
<body data-print-job-id="${jobId}">${content}</body>
</html>`;
  }

  async function refreshLabel() {
    if (!api) { button.hidden = true; return; }
    try {
      const { printers, selected } = await api.list();
      const printer = printers.find(p => p.name === selected);
      status.textContent = printer ? `Impresora: ${printer.displayName}` : selected ? 'La impresora guardada no está disponible.' : 'Elige una impresora una sola vez.';
    } catch { status.textContent = 'No se pudo consultar la impresora.'; }
  }

  async function choosePrinter() {
    if (dialog.open) return false;
    error.textContent = '';
    const { printers, selected, layout } = await api.list();
    select.replaceChildren();
    for (const printer of printers) {
      const option = document.createElement('option');
      option.value = printer.name;
      option.textContent = printer.displayName;
      select.append(option);
    }
    if (printers.some(p => p.name === selected)) select.value = selected;
    else {
      const systemDefault = printers.find(p => p.isDefault);
      if (systemDefault) select.value = systemDefault.name;
    }
    save.disabled = !printers.length;
    const initial = select.value === selected && layout ? layout : {offsetX: select.value === 'Canon GX7000 series' ? -60 : 0, offsetY:-12};
    offsetX.value = initial.offsetX / 10;
    offsetY.value = initial.offsetY / 10;
    if (!printers.length) error.textContent = 'No hay impresoras instaladas. Añade una en la configuración de Windows y vuelve a intentar.';
    dialog.showModal();
    return new Promise(resolve => { pendingSelection = resolve; });
  }

  dialog.addEventListener('close', () => {
    if (pendingSelection) { pendingSelection(dialog.returnValue === 'saved'); pendingSelection = null; }
  });
  document.getElementById('cancelPrinter').addEventListener('click', () => dialog.close('cancelled'));
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      await api.save({deviceName:select.value,offsetX:Number(offsetX.value)*10,offsetY:Number(offsetY.value)*10});
      dialog.close('saved');
      refreshLabel();
    } catch (e) { error.textContent = e.message; }
    finally { save.disabled = select.options.length === 0; }
  });
  button.addEventListener('click', () => choosePrinter().catch(e => showToast(e.message)));
  select.addEventListener('change', () => {offsetX.value=select.value === 'Canon GX7000 series' ? -6 : 0;offsetY.value=-1.2;});

  window.requestEnvelopePrint = async function () {
    if (printing) return;
    if (!api) { fitEnvelopes(); window.print(); return; }
    printing = true;
    try {
      let info = await api.list();
      if (!info.selected || !info.printers.some(p => p.name === info.selected)) {
        if (!await choosePrinter()) return;
        info = await api.list();
      }
      if (document.fonts) await document.fonts.ready;
      fitEnvelopes(info.layout);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

      const jobId=createJobId();
      const html=buildPrintDocument(jobId);
      const result = await api.print({jobId,html});
      showToast(result.message);
      if (result.code === 'PRINTER_UNAVAILABLE') refreshLabel();
    } catch (e) { showToast(`No se pudo imprimir: ${e.message}`); }
    finally { printing = false; }
  };
  refreshLabel();
})();

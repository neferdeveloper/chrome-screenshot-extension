'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const elements = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
  const { scroller, sheet, view, stage } = elements;
  const viewContext = view.getContext('2d');
  const JPEG_QUALITY = 0.92;
  const ZOOM_STEP = 1.25;
  const STAGE_PADDING = 102;  // .scroller iç boşluğu: solda cetvel, sağda kenar
  const CROP_DURATION = 300;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let image = null;
  let fileName = 'screenshot';
  let unit = 1;          // Çizgi ve yazı boyutlarının görüntü genişliğine göre katsayısı
  let zoom = 1;          // Görüntü pikseli başına CSS pikseli
  let fitsWidth = true;
  let history = [];      // Her adım: { operations, crop }
  let step = 0;
  let savedStep = null;  // En son indirilen veya kopyalanan adım
  let draft = null;
  let drag = null;
  let textInput = null;
  let renderPending = false;
  let transition = null; // Kırpmadan sonra eski görünümden yenisine geçiş
  let usesKeyboard = false;
  // Vurgulama ve karartma kendi renklerini hatırlar; diğer araçlar aynı rengi paylaşır.
  const colors = { shared: '#e5383b', highlight: '#ffd23f', fill: '#111419' };

  const getTool = () => document.querySelector('input[name="tool"]:checked').value;
  const getColorKey = () => (getTool() in colors ? getTool() : 'shared');
  const getColor = () => colors[getColorKey()];
  const getThickness = () => getWeight() * unit;
  const getWeight = () => Number(document.querySelector('input[name="thickness"]:checked').value);
  const getFormat = () => document.querySelector('input[name="format"]:checked').value;
  const current = () => history[step];

  function setStatus(message, isError = false) {
    document.body.dataset.state = isError ? 'error' : 'ready';
    elements.status.textContent = message;
  }

  // ========== GÖRÜNÜM ==========
  // Yalnızca ekrandaki bölge çizilir; çok uzun sayfalarda ikinci bir dev tuval gerekmez.
  function requestRender() {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => { renderPending = false; renderView(); });
  }

  function renderView() {
    if (!image) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(stage.clientWidth * ratio);
    const height = Math.round(stage.clientHeight * ratio);
    if (width * height > 24_000_000 || width > 32767 || height > 32767) return;
    if (view.width !== width || view.height !== height) { view.width = width; view.height = height; }
    const { crop, operations } = current();
    const stageRect = stage.getBoundingClientRect();
    const sheetRect = sheet.getBoundingClientRect();
    let scale = zoom * ratio;
    // Tam piksele oturan başlangıç, %100 yakınlıkta net görüntü verir.
    let left = Math.round((sheetRect.left - stageRect.left) * ratio);
    let top = Math.round((sheetRect.top - stageRect.top) * ratio);
    if (transition) {
      const progress = Math.min(1, (performance.now() - transition.start) / CROP_DURATION);
      const rest = (1 - progress) ** 4;
      scale += (transition.scale - scale) * rest;
      left += (transition.left - left) * rest;
      top += (transition.top - top) * rest;
      if (progress === 1) transition = null; else requestRender();
    }

    viewContext.setTransform(1, 0, 0, 1, 0, 0);
    viewContext.clearRect(0, 0, width, height);
    viewContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    ruler.draw(viewContext, { origin: top / ratio, pixelScale: scale / ratio, total: crop.height, width: width / ratio, height: height / ratio, ratio });
    viewContext.setTransform(1, 0, 0, 1, 0, 0);
    viewContext.save();
    viewContext.shadowColor = 'rgba(4, 28, 22, .5)';
    viewContext.shadowBlur = 14 * ratio;
    viewContext.shadowOffsetY = 4 * ratio;
    viewContext.fillStyle = '#f7faf8';
    viewContext.fillRect(left, Math.max(-60, top), crop.width * scale, Math.min(height + 60, top + crop.height * scale) - Math.max(-60, top));
    viewContext.restore();
    viewContext.setTransform(scale, 0, 0, scale, left - crop.x * scale, top - crop.y * scale);
    viewContext.save();
    viewContext.beginPath();
    viewContext.rect(crop.x, crop.y, crop.width, crop.height);
    viewContext.clip();
    const visibleTop = Math.max(crop.y, Math.floor(crop.y - top / scale));
    const visibleBottom = Math.min(crop.y + crop.height, Math.ceil(crop.y + (height - top) / scale));
    if (visibleBottom > visibleTop) {
      viewContext.imageSmoothingQuality = 'high';
      const visibleHeight = visibleBottom - visibleTop;
      viewContext.drawImage(image, crop.x, visibleTop, crop.width, visibleHeight, crop.x, visibleTop, crop.width, visibleHeight);
    }
    for (const operation of operations) drawing.render(viewContext, operation, image);
    if (draft?.type === 'crop') renderCropDraft(crop, scale);
    else if (draft) drawing.render(viewContext, draft, image);
    viewContext.restore();
  }

  function renderCropDraft(crop, scale) {
    const { rect } = draft;
    viewContext.beginPath();
    viewContext.rect(crop.x, crop.y, crop.width, crop.height);
    viewContext.rect(rect.x, rect.y, rect.width, rect.height);
    viewContext.fillStyle = 'rgba(20, 89, 74, .7)';
    viewContext.fill('evenodd');
    for (const [color, width] of [['#0c211b', 5], ['#ffd84a', 2.5]]) {
      viewContext.strokeStyle = color;
      viewContext.lineWidth = width * (window.devicePixelRatio || 1) / scale;
      viewContext.strokeRect(rect.x, rect.y, rect.width, rect.height);
    }
  }

  function updateLayout() {
    const { crop } = current();
    const ratio = window.devicePixelRatio || 1;
    if (fitsWidth) zoom = Math.min(1 / ratio, Math.max(0.05, (stage.clientWidth - STAGE_PADDING - 16) / crop.width));
    sheet.style.width = `${crop.width * zoom}px`;
    sheet.style.height = `${crop.height * zoom}px`;
    elements.zoomValue.textContent = `%${Math.round(zoom * ratio * 100)}`;
    elements.dimensions.textContent = `${crop.width.toLocaleString('tr-TR')} × ${crop.height.toLocaleString('tr-TR')} px`;
    requestRender();
  }

  function setZoom(value) {
    const centerX = (scroller.scrollLeft + scroller.clientWidth / 2) / zoom;
    const centerY = (scroller.scrollTop + scroller.clientHeight / 2) / zoom;
    fitsWidth = false;
    zoom = Math.min(8, Math.max(0.05, value));
    updateLayout();
    scroller.scrollLeft = centerX * zoom - scroller.clientWidth / 2;
    scroller.scrollTop = centerY * zoom - scroller.clientHeight / 2;
  }

  // ========== GEÇMİŞ ==========
  function commit(change) {
    if (step >= 128) { setStatus('Duzenleme gecmisi sinirina ulasildi.', true); return; }
    history = [...history.slice(0, step + 1), { ...current(), ...change }];
    step++;
    if (savedStep !== null && savedStep >= step) savedStep = null;
    afterHistoryChange();
  }

  function addOperation(operation) {
    commit({ operations: [...current().operations, operation] });
  }

  function moveHistory(offset) {
    closeTextInput(true);
    const next = step + offset;
    if (!history[next]) return;
    step = next;
    afterHistoryChange();
  }

  function afterHistoryChange() {
    transition = null;
    elements.undo.disabled = step === 0;
    elements.redo.disabled = step === history.length - 1;
    updateLayout();
  }

  // ========== ÇİZİM ==========
  function getPoint(event) {
    const { crop } = current();
    const rect = sheet.getBoundingClientRect();
    return drawing.clampPoint({
      x: crop.x + (event.clientX - rect.left) / zoom,
      y: crop.y + (event.clientY - rect.top) / zoom
    }, crop);
  }

  function createDraft(tool, start, end) {
    const color = getColor();
    const width = 4 * getThickness();
    if (tool === 'arrow') return { type: tool, from: start, to: end, color, width };
    if (tool === 'pen') return { type: tool, points: [start], color, width };
    const rect = drawing.rectFromPoints(start, end);
    if (tool === 'mosaic') return { type: tool, rect, block: 14 * Math.max(1, getWeight()) * unit };
    return { type: tool, rect, color, width };
  }

  sheet.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !image || event.target === textInput) return;
    if (textInput) return closeTextInput(true);
    const start = getPoint(event);
    if (getTool() === 'text') {
      event.preventDefault();
      return openTextInput(start);
    }
    sheet.setPointerCapture(event.pointerId);
    drag = { tool: getTool(), start };
    draft = createDraft(drag.tool, start, start);
    requestRender();
  });

  // Tıklamanın varsayılan odak değişimi yeni açılan metin kutusunu hemen kapatmasın.
  sheet.addEventListener('mousedown', event => {
    if (textInput && event.target !== textInput) event.preventDefault();
  });

  sheet.addEventListener('pointermove', event => {
    if (!drag) return;
    if (drag.tool === 'pen') {
      for (const item of event.getCoalescedEvents?.() || [event]) { if (draft.points.length >= 8192) break; draft.points.push(getPoint(item)); }
    } else {
      draft = createDraft(drag.tool, drag.start, getPoint(event));
    }
    requestRender();
  });

  sheet.addEventListener('pointerup', () => {
    if (!drag) return;
    const operation = draft;
    cancelDrag();
    if (!drawing.isMeaningful(operation, 4 / zoom)) return;
    if (operation.type === 'crop') {
      applyCrop(drawing.snapRect(operation.rect, current().crop));
    } else {
      addOperation(operation);
    }
  });
  sheet.addEventListener('pointercancel', cancelDrag);

  // Kalan parça, çizildiği yerden yeni yerine büyüyerek oturur.
  function applyCrop(crop) {
    const ratio = window.devicePixelRatio || 1;
    const previous = current().crop;
    const stageRect = stage.getBoundingClientRect();
    const sheetRect = sheet.getBoundingClientRect();
    const from = {
      scale: zoom * ratio,
      left: (sheetRect.left - stageRect.left + (crop.x - previous.x) * zoom) * ratio,
      top: (sheetRect.top - stageRect.top + (crop.y - previous.y) * zoom) * ratio
    };
    commit({ crop });
    if (!reducedMotion) transition = { ...from, start: performance.now() };
    setStatus('Kırpıldı. Geri almak için Ctrl+Z.');
  }

  function cancelDrag() {
    drag = draft = null;
    requestRender();
  }

  // ========== METİN ==========
  function openTextInput(point) {
    const { crop } = current();
    const size = Math.round(24 * getThickness());
    textInput = document.createElement('textarea');
    textInput.className = 'text-input';
    textInput.rows = 1;
    textInput.maxLength = 2000;
    textInput.setAttribute('aria-label', 'Eklenecek metin');
    textInput.dataset.x = point.x;
    textInput.dataset.y = point.y - size * drawing.TEXT_LINE_HEIGHT / 2;
    textInput.dataset.size = size;
    textInput.style.left = `${(point.x - crop.x) * zoom}px`;
    textInput.style.top = `${(textInput.dataset.y - crop.y) * zoom}px`;
    textInput.style.fontSize = `${size * zoom}px`;
    textInput.style.color = getColor();
    textInput.addEventListener('blur', () => closeTextInput(true));
    textInput.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') closeTextInput(false);
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); closeTextInput(true); }
    });
    sheet.append(textInput);
    textInput.focus();
    setStatus('Enter ekler, Shift+Enter alt satıra geçer, Esc vazgeçer.');
  }

  function closeTextInput(save) {
    if (!textInput) return;
    const input = textInput;
    textInput = null;
    const operation = { type: 'text', x: Number(input.dataset.x), y: Number(input.dataset.y), size: Number(input.dataset.size), text: input.value, color: getComputedStyle(input).color };
    input.remove();
    setStatus('');
    if (save && drawing.isMeaningful(operation)) addOperation(operation);
  }

  // ========== DIŞA AKTARMA ==========
  function renderResult(background) {
    const { crop, operations } = current();
    const canvas = document.createElement('canvas');
    canvas.width = crop.width;
    canvas.height = crop.height;
    const context = canvas.getContext('2d');
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.translate(-crop.x, -crop.y);
    context.drawImage(image, 0, 0);
    for (const operation of operations) drawing.render(context, operation, image);
    return canvas;
  }

  function toBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => canvas.toBlob(blob => {
      if (blob) resolve(blob); else reject(new Error('Görüntü oluşturulamadı'));
    }, type, quality));
  }

  function createPdf(canvas) {
    // PDF sayfa boyutu sınırlıdır; uzun görüntüler sayfalara bölünür.
    const pageHeight = canvas.height > 15000 ? 11000 : canvas.height;
    let pdf = null;
    for (let y = 0; y < canvas.height; y += pageHeight) {
      const height = Math.min(pageHeight, canvas.height - y);
      const page = document.createElement('canvas');
      page.width = canvas.width;
      page.height = height;
      page.getContext('2d').drawImage(canvas, 0, y, canvas.width, height, 0, 0, canvas.width, height);
      const orientation = canvas.width > height ? 'l' : 'p';
      if (pdf) pdf.addPage([canvas.width, height], orientation);
      else pdf = new jspdf.jsPDF({ orientation, unit: 'px', format: [canvas.width, height], hotfixes: ['px_scaling'], compress: true });
      pdf.addImage(page.toDataURL('image/png'), 'PNG', 0, 0, canvas.width, height, undefined, 'FAST');
    }
    return pdf.output('blob');
  }

  async function createFile(format) {
    if (format === 'png') return toBlob(renderResult(), 'image/png');
    const canvas = renderResult('#2a2a2a');
    return format === 'pdf' ? createPdf(canvas) : toBlob(canvas, 'image/jpeg', JPEG_QUALITY);
  }

  const labelTimers = new Map();

  // Sonuç, basılan düğmenin üzerinde görünür ve kısa süre sonra eski adına döner.
  function setLabel(button, text, revertTo) {
    clearTimeout(labelTimers.get(button));
    button.classList.add('is-changing');
    labelTimers.set(button, setTimeout(() => {
      button.firstElementChild.textContent = text;
      button.classList.remove('is-changing');
      if (revertTo) labelTimers.set(button, setTimeout(() => setLabel(button, revertTo), 1800));
    }, 110));
  }

  async function exportImage(button, progress, done, task) {
    if (!image || button.disabled) return;
    closeTextInput(true);
    const exportedStep = step;
    elements.copy.disabled = elements.download.disabled = true;
    setStatus(progress);
    try {
      await task();
      savedStep = exportedStep;
      setStatus(done.status);
      setLabel(button, done.label, button === elements.copy ? 'Kopyala' : 'İndir');
    } catch (error) {
      setStatus(`İşlem tamamlanamadı: ${error.message}`, true);
    } finally {
      elements.copy.disabled = elements.download.disabled = false;
    }
  }

  function copyImage() {
    return exportImage(elements.copy, 'Kopyalanıyor', { status: 'Panoya kopyalandı.', label: 'Kopyalandı' }, () =>
      navigator.clipboard.write([new ClipboardItem({ 'image/png': createFile('png') })]));
  }

  function downloadImage() {
    const format = getFormat();
    return exportImage(elements.download, 'Dosya hazırlanıyor', { status: 'Dosya indirmeye gönderildi.', label: 'İndirildi' }, async () => {
      // Tarayıcı, uzun sürebilen işlemden önce durum metnini çizebilsin.
      await new Promise(resolve => setTimeout(resolve, 30));
      const url = URL.createObjectURL(await createFile(format));
      try {
        await chrome.downloads.download({ url, filename: `${fileName}.${format === 'jpeg' ? 'jpg' : format}` });
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    });
  }

  // ========== DENETİMLER ==========
  function syncTool() {
    const tool = getTool();
    sheet.dataset.tool = tool;
    document.querySelector(`input[name="color"][value="${getColor()}"]`).checked = true;
    elements.colors.disabled = tool === 'crop' || tool === 'mosaic';
    elements.weights.disabled = ['crop', 'highlight', 'fill'].includes(tool);
    // Klavyeyle araç değiştirirken işaret beklemeden yer değiştirir.
    placeToolMarker(usesKeyboard);
  }

  function placeToolMarker(instant) {
    const label = document.querySelector('.tool:has(:checked)');
    elements.toolMarker.classList.toggle('is-instant', instant);
    elements.toolMarker.style.transform = `translateY(${label.offsetTop}px)`;
  }

  window.addEventListener('resize', () => placeToolMarker(true));

  document.addEventListener('keydown', () => { usesKeyboard = true; }, true);
  document.addEventListener('pointerdown', () => { usesKeyboard = false; }, true);

  elements.tools.addEventListener('change', () => { closeTextInput(true); syncTool(); });
  elements.colors.addEventListener('change', event => { colors[getColorKey()] = event.target.value; });
  elements.undo.addEventListener('click', () => moveHistory(-1));
  elements.redo.addEventListener('click', () => moveHistory(1));
  elements.copy.addEventListener('click', copyImage);
  elements.download.addEventListener('click', downloadImage);
  elements.zoomIn.addEventListener('click', () => image && setZoom(zoom * ZOOM_STEP));
  elements.zoomOut.addEventListener('click', () => image && setZoom(zoom / ZOOM_STEP));
  elements.zoomFit.addEventListener('click', () => { if (image) { fitsWidth = true; updateLayout(); } });
  scroller.addEventListener('scroll', requestRender, { passive: true });
  scroller.addEventListener('wheel', event => {
    if (!event.ctrlKey || !image) return;
    event.preventDefault();
    closeTextInput(true);
    setZoom(event.deltaY < 0 ? zoom * ZOOM_STEP : zoom / ZOOM_STEP);
  }, { passive: false });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drag) return cancelDrag();
    if (!(event.ctrlKey || event.metaKey) || event.altKey || !image) return;
    const actions = {
      z: () => moveHistory(event.shiftKey ? 1 : -1),
      y: () => moveHistory(1),
      c: copyImage,
      s: downloadImage
    };
    const action = actions[event.key.toLowerCase()];
    if (!action || (event.shiftKey && event.key.toLowerCase() !== 'z')) return;
    event.preventDefault();
    action();
  });

  // Düzenleyicideki görüntü henüz dosyaya yazılmamıştır; yanlışlıkla kapatmaya karşı uyar.
  window.addEventListener('beforeunload', event => {
    if (image && savedStep !== step) event.preventDefault();
  });

  // ========== AÇILIŞ ==========
  async function start() {
    const id = new URLSearchParams(location.search).get('id');
    const record = id && await captureStore.get(id);
    if (!record) {
      elements.notice.hidden = false;
      document.querySelectorAll('button, input').forEach(control => { control.disabled = true; });
      return setStatus('');
    }
    const [bitmap, preferences] = await Promise.all([
      createImageBitmap(record.blob),
      chrome.storage.local.get(['formatPng', 'formatJpeg', 'formatPdf']),
      document.fonts.load("700 24px 'National Park'"),
      document.fonts.load("400 11px 'National Park'")
    ]);
    const format = preferences.formatPng !== false ? 'png' : preferences.formatJpeg ? 'jpeg' : 'pdf';
    document.querySelector(`input[name="format"][value="${format}"]`).checked = true;
    if (!Number.isInteger(bitmap.width) || !Number.isInteger(bitmap.height) || bitmap.width < 1 || bitmap.height < 1 ||
        bitmap.width > 32767 || bitmap.height > 32767 || bitmap.width * bitmap.height > 48_000_000) {
      bitmap.close();
      throw new Error('Goruntu boyutu siniri asildi');
    }
    image = bitmap;
    fileName = record.name;
    document.title = `${record.name} · Görüntü düzenleyici`;
    unit = Math.max(1, image.width / 1400);
    history = [{ operations: [], crop: { x: 0, y: 0, width: image.width, height: image.height } }];
    syncTool();
    updateLayout();
    new ResizeObserver(updateLayout).observe(stage);
    // İlk kare çizildikten sonra görüntü mata yerleşir.
    renderView();
    setStatus('Düzenle, sonra kopyala veya indir.');
  }

  start().catch(error => setStatus(`Görüntü açılamadı: ${error.message}`, true));
}, { once: true });

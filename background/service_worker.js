// Service Worker - Chrome Ekran Görüntüsü Uzantısı
// GoFullPage 8.6 referansından ilham alınarak geliştirildi

'use strict';

// Configuration constants
const CONFIG = {
  MAX_CAPTURES: 50,
  WARN_THRESHOLD: 30,
  CAPTURE_TIMEOUT: 120000,    // 2 minutes
  MIN_CAPTURE_INTERVAL: 1050,
  RETRY_DELAY: 1500,
  MAX_RETRIES: 3,
  MESSAGES: {
    RESTRICTED_URL: 'Bu sayfada çalışmaz',
    TIMEOUT_ERROR: 'Zaman aşımı - Şimdiye kadar yakalananlar kaydediliyor',
    MAX_CAPTURES_REACHED: 'Maksimum yakalama limitine ulaşıldı',
    CAPTURE_STOPPED: 'Yakalama durduruldu',
    PARTIAL_SAVE: 'Kısmi sonuç kaydediliyor...'
  }
};

// ========== YAKALAMA DURUMU ==========
let captureState = {
  isCapturing: false,
  settling: false,
  kind: null,
  captures: [],
  totalHeight: 0,
  viewportHeight: 0,
  viewportWidth: 0,
  formats: ['png'],
  downloadMerged: true,
  downloadIndividual: false,
  tabId: null,
  dpr: 1
};

function resetState() {
  captureState = {
    isCapturing: false,
    settling: false,
    kind: null,
    captures: [],
    totalHeight: 0,
    viewportHeight: 0,
    viewportWidth: 0,
    formats: ['png'],
    downloadMerged: true,
    downloadIndividual: false,
    tabId: null,
    dpr: 1
  };
}

// ========== RATE LIMIT & TIMEOUT ==========
let lastCaptureTime = 0;
let captureTimeoutId = null;
let captureSnapshot = null;

async function safeCapture() {
  // Chrome captureVisibleTab: max 2 çağrı/saniye
  const now = Date.now();
  const wait = Math.max(0, CONFIG.MIN_CAPTURE_INTERVAL - (now - lastCaptureTime));
  if (wait > 0) await sleep(wait);

  for (let i = 0; i < CONFIG.MAX_RETRIES; i++) {
    try {
      const result = await chrome.tabs.captureVisibleTab(null, { format: 'png' });
      lastCaptureTime = Date.now();
      return result;
    } catch (err) {
      if (err.message && err.message.includes('MAX_CAPTURE') && i < CONFIG.MAX_RETRIES - 1) {
        await sleep(CONFIG.RETRY_DELAY);
      } else {
        throw err;
      }
    }
  }
}

// ========== MESAJ DİNLEYİCİ ==========
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === 'getCaptureState') {
    sendResponse(captureSnapshot);
    return;
  }
  if (msg.action === 'captureFullPage' || msg.action === 'captureArea') {
    const start = msg.action === 'captureFullPage' ? startFullPage : startArea;
    start(msg).then(sendResponse);
    return true;
  }
  if (msg.action === 'captureViewport') {
    onViewport(msg, sender);
  } else if (msg.action === 'areaSelected') {
    onAreaSelected(msg, sender);
  } else if (msg.action === 'selectionCancelled') {
    if (!captureState.isCapturing || captureState.kind !== 'area' || sender.tab?.id !== captureState.tabId) return;
    resetState();
    notify('selectionCancelled', {});
  } else if (msg.action === 'stopCapture') {
    handleStopCapture().then(sendResponse);
    return true;
  } else if (msg.action === 'maxCapturesReached') {
    handleMaxCapturesReached(msg);
  } else if (msg.action === 'captureWarning') {
    handleCaptureWarning(msg);
  }
});

// ========== KISITLI URL ==========
function isRestricted(url) {
  if (!url) return true;
  return /^(chrome|chrome-extension|edge|about|devtools):/.test(url) ||
    url.includes('chrome.google.com/webstore') ||
    url.includes('chromewebstore.google.com');
}

// ========== TAM SAYFA ==========
async function startFullPage(msg) {
  if (captureState.isCapturing || captureState.settling) return { success: false, error: 'Önce devam eden yakalamayı tamamla.' };
  resetState();
  const state = captureState;
  const isCurrent = () => captureState === state && state.isCapturing;
  state.isCapturing = true;
  state.kind = 'full';
  try {
    captureState.formats = msg.formats || ['png'];
    captureState.downloadMerged = typeof msg.downloadMerged === 'boolean' ? msg.downloadMerged : true;
    captureState.downloadIndividual = msg.downloadIndividual || false;

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
    if (!tab) throw new Error('Sekme bulunamadı');
    captureState.tabId = tab.id;

    if (isRestricted(tab.url)) {
      notify('captureError', { error: CONFIG.MESSAGES.RESTRICTED_URL });
      resetState();
      return { success: false, error: CONFIG.MESSAGES.RESTRICTED_URL };
    }

    notify('captureProgress', { status: 'capturing', progress: 0 });

    // Start timeout
    startCaptureTimeout();

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content/content.js']
    });
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };

    await chrome.tabs.sendMessage(tab.id, { action: 'startScroll' });
    return { success: true };
  } catch (err) {
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
    notify('captureError', { error: err.message });
    clearCaptureTimeout();
    resetState();
    return { success: false, error: err.message };
  }
}

// ========== TIMEOUT YÖNETİMİ ==========
function startCaptureTimeout() {
  clearCaptureTimeout();
  captureTimeoutId = setTimeout(() => {
    handleCaptureTimeout();
  }, CONFIG.CAPTURE_TIMEOUT);
}

function clearCaptureTimeout() {
  if (captureTimeoutId) {
    clearTimeout(captureTimeoutId);
    captureTimeoutId = null;
  }
}

function resetCaptureTimeout() {
  if (captureState.isCapturing) {
    startCaptureTimeout();
  }
}

async function finishFullPage(kind) {
  const state = captureState;
  if (!state.isCapturing || state.kind !== 'full') return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
  // Stop accepting late frames but do not allow another job to reset this one.
  state.isCapturing = false;
  state.settling = true;
  clearCaptureTimeout();
  const { tabId } = state;
  const hasFrames = state.captures.length > 0;
  notify('captureProgress', { status: 'processing', ...(kind !== 'done' && hasFrames ? { message: CONFIG.MESSAGES.PARTIAL_SAVE } : {}) });
  try {
    if (tabId) {
      try { await chrome.tabs.sendMessage(tabId, { action: 'restoreScroll' }); } catch (_) {}
    }
    if (hasFrames) await stitchAndSave();
    else notify('captureError', { error: kind === 'timeout' ? CONFIG.MESSAGES.TIMEOUT_ERROR : CONFIG.MESSAGES.CAPTURE_STOPPED });
    return { success: true };
  } catch (error) {
    notify('captureError', { error: error.message });
    return { success: false, error: error.message };
  } finally {
    if (captureState === state) resetState();
  }
}

async function handleCaptureTimeout() { await finishFullPage('timeout'); }
async function handleStopCapture() { return finishFullPage('stopped'); }
// ========== MAX CAPTURES HANDLER ==========
async function handleMaxCapturesReached(msg) {
  console.warn('[Screenshot] Max captures reached:', msg.captureIndex);
  notify('captureProgress', {
    status: 'processing',
    message: CONFIG.MESSAGES.MAX_CAPTURES_REACHED
  });
  // onViewport will handle the final stitching when isLast=true
}

// ========== CAPTURE WARNING HANDLER ==========
function handleCaptureWarning(msg) {
  console.warn('[Screenshot] Warning threshold reached:', msg.captureIndex);
  notify('captureWarning', {
    captureIndex: msg.captureIndex,
    estimatedTotal: msg.estimatedTotal,
    message: `Sayfa çok uzun (tahmini ${msg.estimatedTotal} viewport). Maksimum ${CONFIG.MAX_CAPTURES} viewport yakalanacak.`
  });
}

// ========== ALAN SEÇİMİ ==========
async function startArea(msg) {
  if (captureState.isCapturing || captureState.settling) return { success: false, error: 'Önce devam eden yakalamayı tamamla.' };
  resetState();
  const state = captureState;
  const isCurrent = () => captureState === state && state.isCapturing;
  state.isCapturing = true;
  state.kind = 'area';
  try {
    captureState.formats = msg.formats || ['png'];
    captureState.downloadMerged = typeof msg.downloadMerged === 'boolean' ? msg.downloadMerged : true;
    captureState.downloadIndividual = msg.downloadIndividual || false;

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
    if (!tab) throw new Error('Sekme bulunamadı');
    captureState.tabId = tab.id;

    if (isRestricted(tab.url)) {
      notify('captureError', { error: 'Bu sayfada çalışmaz' });
      resetState();
      return { success: false, error: CONFIG.MESSAGES.RESTRICTED_URL };
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content/content.js']
    });
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };

    await chrome.tabs.sendMessage(tab.id, { action: 'startSelection', mode: msg.mode });
    if (isCurrent()) notify('captureProgress', { status: 'selecting' });
    return { success: true };
  } catch (err) {
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
    notify('captureError', { error: err.message });
    resetState();
    return { success: false, error: err.message };
  }
}

// ========== VIEWPORT YAKALAMA ==========
async function onViewport(msg, sender) {
  const activeState = captureState;
  try {
    // Check if capture was stopped
    if (!activeState.isCapturing || activeState.kind !== 'full' || sender.tab?.id !== activeState.tabId) {
      console.log('[Screenshot] Viewport message ignored - capture stopped');
      return;
    }
    
    captureState.totalHeight = msg.totalHeight;
    captureState.viewportHeight = msg.viewportHeight;
    captureState.viewportWidth = msg.viewportWidth;
    captureState.dpr = msg.devicePixelRatio || 1;

    const dataUrl = await safeCapture();
    if (captureState !== activeState || !activeState.isCapturing) return;

    captureState.captures.push({
      dataUrl,
      scrollY: msg.scrollY,
      index: msg.captureIndex,
      dpr: msg.devicePixelRatio || 1
    });

    notify('captureProgress', {
      status: 'capturing',
      progress: msg.progress || 0,
      captureIndex: msg.captureIndex,
      totalCaptures: Math.ceil(captureState.totalHeight / captureState.viewportHeight)
    });

    // Reset timeout on each successful capture
    resetCaptureTimeout();

    const tabId = sender.tab ? sender.tab.id : captureState.tabId;

    if (msg.isLast) {
      await finishFullPage('done');
    } else {
      await chrome.tabs.sendMessage(tabId, { action: 'scrollNext' });
    }
  } catch (err) {
    if (captureState !== activeState || !activeState.isCapturing) return;
    activeState.isCapturing = false;
    activeState.settling = true;
    clearCaptureTimeout();
    notify('captureError', { error: err.message });
    try { await chrome.tabs.sendMessage(activeState.tabId, { action: 'restoreScroll' }); } catch (_) {}
    if (captureState === activeState) resetState();
  }
}

// ========== ALAN SEÇİMİ HANDLER ==========
async function onAreaSelected(msg, sender) {
  const state = captureState;
  if (!state.isCapturing || state.kind !== 'area' || sender.tab?.id !== state.tabId) return;
  state.isCapturing = false;
  state.settling = true;
  try {
    notify('captureProgress', { status: 'processing' });

    const dataUrl = await safeCapture();
    const blob = await (await fetch(dataUrl)).blob();
    const img = await createImageBitmap(blob);

    const dpr = msg.devicePixelRatio || 1;
    const b = msg.bounds;
    const sx = Math.round(b.x * dpr);
    const sy = Math.round(b.y * dpr);
    const sw = Math.round(b.width * dpr);
    const sh = Math.round(b.height * dpr);

    const canvas = new OffscreenCanvas(sw, sh);
    const ctx = canvas.getContext('2d');

    // Serbest çizim için clip path kullan
    if (msg.path && msg.path.length > 2) {
      console.log('[Screenshot] Using clip path for freeform selection');
      
      // PDF için koyu gri background (transparent desteklenmediği için)
      const formats = captureState.formats || ['png'];
      if (formats.includes('pdf')) {
        ctx.fillStyle = '#2a2a2a';  // Koyu gri
        ctx.fillRect(0, 0, sw, sh);
      }
      
      ctx.save();
      ctx.beginPath();
      
      // Path'i çiz (bounds'a göre normalize et)
      const firstPoint = msg.path[0];
      ctx.moveTo((firstPoint.x - b.x) * dpr, (firstPoint.y - b.y) * dpr);
      
      for (let i = 1; i < msg.path.length; i++) {
        const point = msg.path[i];
        ctx.lineTo((point.x - b.x) * dpr, (point.y - b.y) * dpr);
      }
      
      ctx.closePath();
      ctx.clip();
      
      // Clipped area'ya çiz
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      ctx.restore();
    } else {
      // Dikdörtgen seçim için normal crop
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    }
    
    img.close();
    await saveCapture(canvas);
  } catch (err) {
    notify('captureError', { error: err.message });
    resetState();
  }
}

// ========== BİRLEŞTİRME ==========
async function stitchAndSave() {
  const { captures, totalHeight, viewportHeight, dpr, downloadMerged } = captureState;
  if (!captures.length) { resetState(); return; }
  if (!downloadMerged) return saveCapture(null);
  captures.sort((a, b) => a.index - b.index);
  const firstImage = await loadCaptureImage(captures[0].dataUrl);
  const lastCapture = captures[captures.length - 1];
  const height = captures.length === 1 ? firstImage.height
    : Math.min(Math.round((lastCapture.scrollY + viewportHeight) * dpr), Math.round(totalHeight * dpr));
  const canvas = new OffscreenCanvas(firstImage.width, height);
  const context = canvas.getContext('2d');
  let coveredBottom = 0;
  for (let index = 0; index < captures.length; index++) {
    const image = index === 0 ? firstImage : await loadCaptureImage(captures[index].dataUrl);
    try {
      const destinationY = Math.round(captures[index].scrollY * dpr);
      const sourceY = Math.max(0, coveredBottom - destinationY);
      const drawHeight = Math.min(image.height - sourceY, height - destinationY - sourceY);
      if (drawHeight > 0) {
        context.drawImage(image, 0, sourceY, image.width, drawHeight, 0, destinationY + sourceY, image.width, drawHeight);
        coveredBottom = destinationY + sourceY + drawHeight;
      }
    } finally {
      image.close();
    }
  }
  await saveCapture(canvas);
}

async function loadCaptureImage(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  return createImageBitmap(blob);
}

// ========== OFFSCREEN DOCUMENT ==========
let offscreenCreation = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!offscreenCreation) {
    offscreenCreation = chrome.offscreen.createDocument({
      url: 'offscreen/offscreen.html',
      reasons: ['BLOBS'],
      justification: 'Ekran görüntülerinden PDF ve ZIP dosyaları oluşturma'
    }).finally(() => { offscreenCreation = null; });
  }
  await offscreenCreation;
}

// ========== KAYDET (PNG + PDF) ==========
async function saveCapture(canvas) {
  const formats = captureState.formats || ['png'];
  const downloadMerged = captureState.downloadMerged;
  const downloadIndividual = captureState.downloadIndividual;
  
  const errors = [];
  let mergedSuccess = false;
  let zipSuccess = false;
  let pngDownloaded = false;
  let pdfDownloaded = false;

  // BİRLEŞTİRİLMİŞ DOSYA KAYDET
  if (downloadMerged) {
    try {
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const pngUrl = await blobToDataUrl(blob);

      // PNG kaydet
      if (formats.includes('png')) {
        try {
          const filename = makeName('png');
          console.log('[Screenshot] Downloading merged PNG:', filename);
          
          await chrome.downloads.download({
            url: pngUrl,
            filename: filename
          });
          pngDownloaded = true;
          console.log('[Screenshot] Merged PNG downloaded successfully');
        } catch (pngErr) {
          console.error('[Screenshot] Merged PNG download error:', pngErr);
          errors.push('PNG indirme hatası: ' + pngErr.message);
        }
      }

      // PDF kaydet — ÇOK SAYFALI DESTEK
      if (formats.includes('pdf')) {
        try {
          console.log('[Screenshot] Starting merged PDF creation...');
          await ensureOffscreen();

          const MAX_PAGE_HEIGHT = 15000;
          
          if (canvas.height > MAX_PAGE_HEIGHT) {
            console.log('[Screenshot] Creating multi-page PDF (height:', canvas.height, ')');
            await createMultiPagePdfFromCanvas(canvas);
            pdfDownloaded = true;
          } else {
            console.log('[Screenshot] Creating single-page PDF (width:', canvas.width, 'height:', canvas.height, ')');
            const pdfDataUrl = await createSinglePagePdf(pngUrl, canvas.width, canvas.height);
            console.log('[Screenshot] PDF created, downloading...');
            
            const pdfFilename = makeName('pdf');
            await chrome.downloads.download({
              url: pdfDataUrl,
              filename: pdfFilename
            });
            pdfDownloaded = true;
            console.log('[Screenshot] Merged PDF downloaded successfully');
          }
        } catch (pdfErr) {
          console.error('[Screenshot] Merged PDF error:', pdfErr);
          console.error('[Screenshot] PDF error stack:', pdfErr.stack);
          errors.push('PDF oluşturma hatası: ' + pdfErr.message);
        }
      }
      
      mergedSuccess = pngDownloaded || pdfDownloaded;
    } catch (err) {
      console.error('[Screenshot] Merged save error:', err);
      errors.push('Birleştirilmiş: ' + err.message);
    }
  }

  // TEK TEK İNDİRME - ZIP OLUŞTUR (bağımsız)
  if (downloadIndividual && captureState.captures.length > 0) {
    try {
      console.log('[Screenshot] Creating ZIP with individual captures');
      await createIndividualZip();
      zipSuccess = true;
    } catch (zipErr) {
      console.error('[Screenshot] ZIP creation error:', zipErr);
      errors.push('ZIP: ' + zipErr.message);
    }
  }

  // Başarı bildirimi
  if (mergedSuccess || zipSuccess) {
    notify('captureComplete', { success: true, warning: errors.join(' · ') });
  } else {
    notify('captureError', { error: errors.join(' · ') || 'Kaydedilecek bir çıktı bulunamadı. Yeniden yakalamayı dene.' });
  }
  
  resetState();
}


// ========== YARDIMCILAR ==========
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function notify(action, data) {
  if (['captureProgress', 'captureComplete', 'captureError', 'selectionCancelled'].includes(action)) {
    captureSnapshot = { action, ...data };
  }
  // Sadece popup'a mesaj gönder — offscreen document'a gereksiz broadcast yapma
  // Popup yoksa hata sessizce yutulur
  chrome.runtime.sendMessage({ action, ...data }).catch(() => {});
}

function makeName(ext) {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const filename = `screenshot_${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.${ext}`;
  console.log('[Screenshot] Generated filename:', filename);
  return filename;
}

function makeNameIndexed(ext, index, total) {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const indexStr = String(index).padStart(String(total).length, '0');
  const filename = `screenshot_${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}_${indexStr}.${ext}`;
  return filename;
}

function blobToDataUrl(blob) {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = fail;
    r.readAsDataURL(blob);
  });
}

// ========== TEK SAYFA PDF OLUŞTUR ==========
function createSinglePagePdf(pngDataUrl, width, height) {
  return requestOffscreen({ action: 'createPdf', pngDataUrl, width, height });
}

const TRANSFER_CHUNK_SIZE = 1024 * 1024;

function postChunkedRequest(port, payload) {
  const data = JSON.stringify(payload);
  const totalChunks = Math.ceil(data.length / TRANSFER_CHUNK_SIZE);
  port.postMessage({ action: 'requestStart', totalChunks });
  for (let index = 0; index < totalChunks; index++) {
    port.postMessage({ action: 'requestChunk', index, data: data.slice(index * TRANSFER_CHUNK_SIZE, (index + 1) * TRANSFER_CHUNK_SIZE) });
  }
}

function createResultReceiver(finish) {
  let chunks = null;
  let received = 0;
  return message => {
    if (message.success === false) return finish(new Error(message.error || 'Dosya oluşturulamadı'));
    if (message.action === 'resultStart' && Number.isInteger(message.totalChunks) && message.totalChunks > 0) {
      chunks = new Array(message.totalChunks);
      received = 0;
      return;
    }
    if (message.action !== 'resultChunk') return;
    if (!chunks || !Number.isInteger(message.index) || message.index < 0 || message.index >= chunks.length || typeof message.data !== 'string') {
      return finish(new Error('Geçersiz dosya aktarımı'));
    }
    if (chunks[message.index] !== undefined) return;
    chunks[message.index] = message.data;
    if (++received === chunks.length) finish(null, chunks.join(''));
  };
}

function requestOffscreen(payload) {
  return new Promise((resolve, reject) => {
    let port;
    let timeoutId;
    let settled = false;
    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      try { port?.disconnect(); } catch (_) {}
      if (error) reject(error); else resolve(result);
    }
    function resetTimeout() {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => finish(new Error('Dosya oluşturma zaman aşımı')), 120000);
    }
    try {
      port = chrome.runtime.connect({ name: 'exportData' });
      const receive = createResultReceiver(finish);
      port.onDisconnect.addListener(() => finish(new Error(chrome.runtime.lastError?.message || 'Dosya aktarımı kesildi')));
      port.onMessage.addListener(message => {
        if (settled) return;
        resetTimeout();
        receive(message);
      });
      resetTimeout();
      postChunkedRequest(port, payload);
    } catch (error) {
      finish(error);
    }
  });
}

// ========== ÇOK SAYFALI PDF OLUŞTUR ==========
async function createMultiPagePdfFromCanvas(canvas) {
  const PAGE_HEIGHT = 11000;
  const totalPages = Math.ceil(canvas.height / PAGE_HEIGHT);
  
  console.log('[Screenshot] Splitting into', totalPages, 'pages');
  
  const pageDataUrls = [];
  for (let i = 0; i < totalPages; i++) {
    const startY = i * PAGE_HEIGHT;
    const pageH = Math.min(PAGE_HEIGHT, canvas.height - startY);
    
    const pageCanvas = new OffscreenCanvas(canvas.width, pageH);
    const ctx = pageCanvas.getContext('2d');
    
    ctx.drawImage(canvas, 0, startY, canvas.width, pageH, 0, 0, canvas.width, pageH);
    
    const pageBlob = await pageCanvas.convertToBlob({ type: 'image/png' });
    const pageDataUrl = await blobToDataUrl(pageBlob);
    pageDataUrls.push({ dataUrl: pageDataUrl, width: canvas.width, height: pageH });
  }
  
  const pdfDataUrl = await createMultiPagePdf(pageDataUrls);
  
  const pdfFilename = makeName('pdf');
  console.log('[Screenshot] Downloading multi-page PDF:', pdfFilename);
  
  await chrome.downloads.download({
    url: pdfDataUrl,
    filename: pdfFilename
  });
}

// ========== ÇOK SAYFALI PDF PORT İLETİŞİMİ ==========
function createMultiPagePdf(pages) {
  return requestOffscreen({ action: 'createMultiPagePdf', pages });
}

// ========== TEK TEK DOSYALARI ZIP İÇİNDE İNDİR ==========
async function createIndividualZip() {
  const { captures, formats } = captureState;
  if (!captures.length) return;

  await ensureOffscreen();
  await sleep(100);

  const files = [];
  for (let i = 0; i < captures.length; i++) {
    const cap = captures[i];
    const pngDataUrl = cap.dataUrl;
    
    if (formats.includes('png')) {
      files.push({
        name: makeNameIndexed('png', i + 1, captures.length),
        data: pngDataUrl,
        type: 'png'
      });
    }
    
    if (formats.includes('pdf')) {
      try {
        const blob = await (await fetch(pngDataUrl)).blob();
        const image = await createImageBitmap(blob);
        const { width, height } = image;
        image.close();
        const pdfDataUrl = await createSinglePagePdf(pngDataUrl, width, height);
        console.log('[Screenshot] Individual PDF', i + 1, 'created successfully');
        files.push({
          name: makeNameIndexed('pdf', i + 1, captures.length),
          data: pdfDataUrl,
          type: 'pdf'
        });
        // Kısa bekleme - offscreen document'ın hazır olması için
        await sleep(300);
      } catch (pdfErr) {
        console.error('[Screenshot] PDF creation failed for capture', i + 1, ':', pdfErr);
        console.error('[Screenshot] PDF error stack:', pdfErr.stack);
        // PDF oluşturulamazsa sadece PNG'yi ekle, devam et
        if (!formats.includes('png')) {
          // Sadece PDF seçiliyse ve başarısız olursa, hata fırlat
          throw new Error('PDF oluşturulamadı: ' + pdfErr.message);
        }
      }
    }
  }

  if (files.length === 0) {
    throw new Error('ZIP için dosya oluşturulamadı');
  }

  const zipDataUrl = await createZipFile(files);
  
  const zipFilename = makeZipName();
  console.log('[Screenshot] Downloading ZIP:', zipFilename, '(', files.length, 'files)');
  
  await chrome.downloads.download({
    url: zipDataUrl,
    filename: zipFilename
  });
}

// ========== ZIP DOSYASI OLUŞTUR ==========
function createZipFile(files) {
  return requestOffscreen({ action: 'createZip', files });
}

function makeZipName() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const filename = `screenshots_${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.zip`;
  return filename;
}

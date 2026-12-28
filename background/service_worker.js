// Service Worker - Chrome Ekran Görüntüsü Uzantısı
// GoFullPage 8.6 referansından ilham alınarak geliştirildi

'use strict';

// Configuration constants
const CONFIG = {
  MAX_CAPTURES: 50,
  MAX_DIMENSION: 32767,
  MAX_FRAME_PIXELS: 24_000_000,
  MAX_CANVAS_PIXELS: 48_000_000,
  MAX_TOTAL_PIXELS: 96_000_000,
  MAX_FRAME_CHARS: 24 * 1024 * 1024,
  MAX_TOTAL_CHARS: 96 * 1024 * 1024,
  MAX_PATH_POINTS: 8192,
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
    LIMIT: 'G\u00f6r\u00fcnt\u00fc boyutu veya bellek s\u0131n\u0131r\u0131 a\u015f\u0131ld\u0131.',
    TAB_CHANGED: 'Yakalama iptal edildi: sekme veya pencere de\u011fi\u015fti.',
    INVALID: 'Ge\u00e7ersiz yakalama iste\u011fi.',
    PARTIAL_SAVE: 'Kısmi sonuç kaydediliyor...'
  }
};

// ========== YAKALAMA DURUMU ==========
let captureState = newState();

function newState() { return {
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
  windowId: null,
  jobId: null,
  documentId: null,
  invalidated: false,
  framePending: false,
  totalPixels: 0,
  totalChars: 0,
  dpr: 1
}; }

function resetState() { captureState = newState(); }

function finite(n, min, max) {
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
}

function pixelBudget(width, height, budget = CONFIG.MAX_CANVAS_PIXELS) {
  return Number.isInteger(width) && Number.isInteger(height) &&
    finite(width, 1, CONFIG.MAX_DIMENSION) && finite(height, 1, CONFIG.MAX_DIMENSION) &&
    width * height <= budget;
}

function isPopup(sender) {
  return sender?.id === chrome.runtime.id && !sender.tab &&
    sender.url === chrome.runtime.getURL('popup/popup.html');
}

function isCaptureSender(sender, msg, state) {
  return sender?.id === chrome.runtime.id && sender.frameId === 0 &&
    sender.tab?.id === state.tabId && sender.tab.windowId === state.windowId &&
    (!state.documentId || sender.documentId === state.documentId) && msg.jobId === state.jobId;
}

function validStart(msg) {
  return (msg.formats === undefined || (Array.isArray(msg.formats) && msg.formats.length >= 1 &&
    msg.formats.length <= 2 && new Set(msg.formats).size === msg.formats.length &&
    msg.formats.every(f => f === 'png' || f === 'pdf'))) &&
    (msg.downloadMerged === undefined || typeof msg.downloadMerged === 'boolean') &&
    (msg.downloadIndividual === undefined || typeof msg.downloadIndividual === 'boolean') &&
    (msg.action !== 'captureArea' || msg.mode === undefined || ['rectangle', 'freeform'].includes(msg.mode)) &&
    (msg.downloadMerged !== false || msg.downloadIndividual === true);
}

function validViewport(msg, state) {
  return Number.isInteger(msg.captureIndex) && msg.captureIndex === state.captures.length &&
    finite(msg.captureIndex, 0, CONFIG.MAX_CAPTURES - 1) && !state.framePending &&
    finite(msg.totalHeight, 1, 1_000_000_000) &&
    finite(msg.viewportWidth, 1, CONFIG.MAX_DIMENSION) && finite(msg.viewportHeight, 1, CONFIG.MAX_DIMENSION) &&
    finite(msg.scrollY, 0, msg.totalHeight) &&
    (msg.captureIndex === 0 || msg.scrollY >= state.captures.at(-1).scrollY) &&
    (msg.captureIndex === 0 || (msg.devicePixelRatio === state.dpr &&
      msg.viewportHeight === state.viewportHeight && msg.viewportWidth === state.viewportWidth &&
      msg.totalHeight === state.totalHeight)) &&
    finite(msg.devicePixelRatio, 0.25, 8) && typeof msg.isLast === 'boolean' && finite(msg.progress, 0, 100);
}

function validArea(msg) {
  const b = msg.bounds;
  const dpr = msg.devicePixelRatio ?? 1;
  return b && finite(dpr, 0.25, 8) && finite(b.x, 0, CONFIG.MAX_DIMENSION) &&
    finite(b.y, 0, CONFIG.MAX_DIMENSION) && finite(b.width, 1, CONFIG.MAX_DIMENSION) &&
    finite(b.height, 1, CONFIG.MAX_DIMENSION) &&
    pixelBudget(Math.round(b.width * dpr), Math.round(b.height * dpr), CONFIG.MAX_FRAME_PIXELS) &&
    (msg.path == null || (Array.isArray(msg.path) && msg.path.length >= 3 &&
      msg.path.length <= CONFIG.MAX_PATH_POINTS && msg.path.every(point =>
        point && finite(point.x, b.x, b.x + b.width) && finite(point.y, b.y, b.y + b.height))));
}

async function assertCaptureTarget(state) {
  const check = () => {
    if (state !== captureState || state.invalidated || (!state.isCapturing && !state.framePending))
      throw new Error(CONFIG.MESSAGES.TAB_CHANGED);
  };
  check();
  const win = await chrome.windows.get(state.windowId);
  const [tab] = await chrome.tabs.query({ active: true, windowId: state.windowId });
  check();
  if (!win.focused || tab?.id !== state.tabId || tab.windowId !== state.windowId)
    throw new Error(CONFIG.MESSAGES.TAB_CHANGED);
}

function control(state, action, details = {}) {
  return chrome.tabs.sendMessage(state.tabId, { action, jobId: state.jobId, ...details },
    state.documentId ? { documentId: state.documentId } : { frameId: 0 });
}

async function abortCapture(state, error = CONFIG.MESSAGES.TAB_CHANGED) {
  if (captureState !== state || state.invalidated) return;
  state.invalidated = true;
  state.isCapturing = false;
  state.settling = true;
  clearCaptureTimeout();
  notify('captureError', { error });
  if (state.tabId != null) {
    try { await control(state, 'cancelCapture'); } catch (_) {}
  }
  if (captureState === state) resetState();
}

function invalidateIf(predicate) {
  const state = captureState;
  if (state.tabId != null && (state.isCapturing || state.framePending) && predicate(state)) {
    void abortCapture(state);
  }
}
chrome.tabs.onActivated.addListener(({ tabId, windowId }) =>
  invalidateIf(state => windowId === state.windowId && tabId !== state.tabId));
chrome.tabs.onRemoved.addListener(tabId => invalidateIf(state => tabId === state.tabId));
chrome.tabs.onUpdated.addListener((tabId, changes) =>
  invalidateIf(state => tabId === state.tabId && (changes.status === 'loading' || changes.url !== undefined)));
chrome.windows.onFocusChanged.addListener(windowId => invalidateIf(state => windowId !== state.windowId));

// ========== RATE LIMIT & TIMEOUT ==========
let lastCaptureTime = 0;
let captureTimeoutId = null;
let captureSnapshot = null;

async function safeCapture(state) {
  // Chrome captureVisibleTab: max 2 çağrı/saniye
  const now = Date.now();
  const wait = Math.max(0, CONFIG.MIN_CAPTURE_INTERVAL - (now - lastCaptureTime));
  if (wait > 0) await sleep(wait);

  for (let i = 0; i < CONFIG.MAX_RETRIES; i++) {
    try {
      await assertCaptureTarget(state);
      const result = await chrome.tabs.captureVisibleTab(state.windowId, { format: 'png' });
      lastCaptureTime = Date.now();
      await assertCaptureTarget(state);
      if (typeof result !== 'string' || !result.startsWith('data:image/png;base64,') ||
          result.length > CONFIG.MAX_FRAME_CHARS) throw new Error(CONFIG.MESSAGES.LIMIT);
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
  if (!msg || typeof msg.action !== 'string') return;
  if (['getCaptureState', 'captureFullPage', 'captureArea', 'stopCapture'].includes(msg.action)) {
    if (!isPopup(sender)) return;
    if (msg.action === 'getCaptureState') { sendResponse(captureSnapshot); return; }
    if (msg.action === 'stopCapture') { handleStopCapture().then(sendResponse); return true; }
    if (!validStart(msg)) { sendResponse({ success: false, error: CONFIG.MESSAGES.INVALID }); return; }
    const start = msg.action === 'captureFullPage' ? startFullPage : startArea;
    start(msg).then(sendResponse);
    return true;
  }
  const state = captureState;
  if (!state.isCapturing || !isCaptureSender(sender, msg, state)) return;
  if (msg.action === 'captureViewport' && state.kind === 'full') {
    if (state.framePending || msg.captureIndex !== state.captures.length) return;
    if (!validViewport(msg, state)) { void abortCapture(state, CONFIG.MESSAGES.INVALID); return; }
    void onViewport(msg, sender);
  } else if (msg.action === 'areaSelected' && state.kind === 'area') {
    if (!validArea(msg)) { void abortCapture(state, CONFIG.MESSAGES.INVALID); return; }
    void onAreaSelected(msg, sender);
  } else if (msg.action === 'selectionCancelled' && state.kind === 'area') {
    clearCaptureTimeout();
    resetState();
    notify('selectionCancelled', {});
  } else if (msg.action === 'maxCapturesReached' && state.kind === 'full' &&
      msg.captureIndex === CONFIG.MAX_CAPTURES) {
    void handleMaxCapturesReached(msg);
  } else if (msg.action === 'captureWarning' && state.kind === 'full' &&
      msg.captureIndex === CONFIG.WARN_THRESHOLD && Number.isInteger(msg.estimatedTotal) &&
      finite(msg.estimatedTotal, 1, 1_000_000_000)) {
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
    if (!Number.isInteger(tab.id) || !Number.isInteger(tab.windowId)) throw new Error(CONFIG.MESSAGES.INVALID);
    state.tabId = tab.id;
    state.windowId = tab.windowId;
    state.jobId = crypto.randomUUID();
    await assertCaptureTarget(state);

    if (isRestricted(tab.url)) {
      notify('captureError', { error: CONFIG.MESSAGES.RESTRICTED_URL });
      resetState();
      return { success: false, error: CONFIG.MESSAGES.RESTRICTED_URL };
    }

    notify('captureProgress', { status: 'capturing', progress: 0 });

    // Start timeout
    startCaptureTimeout();

    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content/content.js']
    });
    state.documentId = injected[0]?.documentId ?? null;
    await assertCaptureTarget(state);
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };

    await control(state, 'startScroll');
    return isCurrent() ? { success: true } : { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
  } catch (err) {
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
    await abortCapture(state, err.message);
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
  state.framePending = false;
  clearCaptureTimeout();
  const { tabId } = state;
  const hasFrames = state.captures.length > 0;
  notify('captureProgress', { status: 'processing', ...(kind !== 'done' && hasFrames ? { message: CONFIG.MESSAGES.PARTIAL_SAVE } : {}) });
  try {
    if (tabId) {
      try { await control(state, 'restoreScroll'); } catch (_) {}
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

async function handleCaptureTimeout() {
  if (captureState.kind === 'area') return abortCapture(captureState, CONFIG.MESSAGES.TIMEOUT_ERROR);
  await finishFullPage('timeout');
}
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
    if (!Number.isInteger(tab.id) || !Number.isInteger(tab.windowId)) throw new Error(CONFIG.MESSAGES.INVALID);
    state.tabId = tab.id;
    state.windowId = tab.windowId;
    state.jobId = crypto.randomUUID();
    await assertCaptureTarget(state);

    if (isRestricted(tab.url)) {
      notify('captureError', { error: 'Bu sayfada çalışmaz' });
      resetState();
      return { success: false, error: CONFIG.MESSAGES.RESTRICTED_URL };
    }

    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content/content.js']
    });
    state.documentId = injected[0]?.documentId ?? null;
    await assertCaptureTarget(state);
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };

    startCaptureTimeout();
    await control(state, 'startSelection', { mode: msg.mode ?? 'rectangle' });
    if (isCurrent()) notify('captureProgress', { status: 'selecting' });
    return isCurrent() ? { success: true } : { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
  } catch (err) {
    if (!isCurrent()) return { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
    await abortCapture(state, err.message);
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
    
    activeState.framePending = true;
    const dataUrl = await safeCapture(activeState);
    if (captureState !== activeState || !activeState.isCapturing) return;
    const img = await loadCaptureImage(dataUrl);
    const { width, height } = img;
    img.close();
    if (captureState !== activeState || !activeState.isCapturing) return;
    await assertCaptureTarget(activeState);
    const combinedHeight = Math.round(Math.min(msg.totalHeight, msg.scrollY + msg.viewportHeight) * msg.devicePixelRatio);
    const limitReached = !pixelBudget(width, height, CONFIG.MAX_FRAME_PIXELS) ||
      (activeState.downloadMerged && !pixelBudget(width, Math.max(height, combinedHeight))) ||
      activeState.totalPixels + width * height > CONFIG.MAX_TOTAL_PIXELS ||
      activeState.totalChars + dataUrl.length > CONFIG.MAX_TOTAL_CHARS;
    activeState.framePending = false;
    if (limitReached) {
      if (activeState.captures.length) return finishFullPage('limit');
      throw new Error(CONFIG.MESSAGES.LIMIT);
    }
    activeState.totalHeight = msg.totalHeight;
    activeState.viewportHeight = msg.viewportHeight;
    activeState.viewportWidth = msg.viewportWidth;
    activeState.dpr = msg.devicePixelRatio;
    activeState.totalPixels += width * height;
    activeState.totalChars += dataUrl.length;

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

    if (msg.isLast || activeState.captures.length === CONFIG.MAX_CAPTURES) {
      await finishFullPage(msg.isLast ? 'done' : 'limit');
    } else {
      await control(activeState, 'scrollNext');
    }
  } catch (err) {
    if (captureState !== activeState || !activeState.isCapturing) return;
    await abortCapture(activeState, err.message);
  }
}

// ========== ALAN SEÇİMİ HANDLER ==========
async function onAreaSelected(msg, sender) {
  const state = captureState;
  if (!state.isCapturing || state.kind !== 'area' || sender.tab?.id !== state.tabId) return;
  state.isCapturing = false;
  state.settling = true;
  state.framePending = true;
  clearCaptureTimeout();
  let img;
  try {
    notify('captureProgress', { status: 'processing' });

    const dataUrl = await safeCapture(state);
    img = await loadCaptureImage(dataUrl);
    if (captureState !== state || state.invalidated) return;
    await assertCaptureTarget(state);
    state.framePending = false;

    const dpr = msg.devicePixelRatio || 1;
    const b = msg.bounds;
    const sx = Math.round(b.x * dpr);
    const sy = Math.round(b.y * dpr);
    const sw = Math.round(b.width * dpr);
    const sh = Math.round(b.height * dpr);

    if (!pixelBudget(sw, sh, CONFIG.MAX_FRAME_PIXELS) ||
        sx < 0 || sy < 0 || sx + sw > img.width + 1 || sy + sh > img.height + 1)
      throw new Error(CONFIG.MESSAGES.LIMIT);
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
    
    if (captureState === state) await saveCapture(canvas);
  } catch (err) {
    if (captureState === state && !state.invalidated) await abortCapture(state, err.message);
  } finally {
    img?.close();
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
  if (!pixelBudget(firstImage.width, height)) { firstImage.close(); throw new Error(CONFIG.MESSAGES.LIMIT); }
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
  const img = await createImageBitmap(blob);
  if (!pixelBudget(img.width, img.height, CONFIG.MAX_FRAME_PIXELS)) {
    img.close();
    throw new Error(CONFIG.MESSAGES.LIMIT);
  }
  return img;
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
    if (blob.size > 96 * 1024 * 1024) return fail(new Error(CONFIG.MESSAGES.LIMIT));
    r.onload = () => typeof r.result === 'string' && r.result.length <= MAX_TRANSFER_CHARS ? ok(r.result) : fail(new Error(CONFIG.MESSAGES.LIMIT));
    r.onerror = fail;
    r.readAsDataURL(blob);
  });
}

// ========== TEK SAYFA PDF OLUŞTUR ==========
function createSinglePagePdf(pngDataUrl, width, height) {
  return requestOffscreen({ action: 'createPdf', pngDataUrl, width, height });
}

const TRANSFER_CHUNK_SIZE = 1024 * 1024;
const MAX_TRANSFER_CHARS = 128 * TRANSFER_CHUNK_SIZE;
const MAX_TRANSFER_CHUNKS = MAX_TRANSFER_CHARS / TRANSFER_CHUNK_SIZE;

function postChunkedRequest(port, payload) {
  const data = JSON.stringify(payload);
  if (data.length > MAX_TRANSFER_CHARS) throw new Error(CONFIG.MESSAGES.LIMIT);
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
    if (!message || typeof message !== 'object') return finish(new Error(CONFIG.MESSAGES.INVALID));
    if (message.success === false) return finish(new Error(message.error || 'Dosya oluşturulamadı'));
    if (message.action === 'resultStart') {
      if (chunks || !Number.isInteger(message.totalChunks) || !finite(message.totalChunks, 1, MAX_TRANSFER_CHUNKS)) return finish(new Error(CONFIG.MESSAGES.LIMIT));
      chunks = new Array(message.totalChunks);
      received = 0;
      return;
    }
    if (message.action !== 'resultChunk') return;
    if (!chunks || !Number.isInteger(message.index) || message.index < 0 || message.index >= chunks.length || typeof message.data !== 'string' || message.data.length > TRANSFER_CHUNK_SIZE) {
      return finish(new Error('Geçersiz dosya aktarımı'));
    }
    if (chunks[message.index] !== undefined) return;
    chunks[message.index] = message.data;
    if (++received === chunks.length) {
      const result = chunks.join('');
      if (!/^data:application\/(?:pdf|zip);base64,/.test(result)) return finish(new Error(CONFIG.MESSAGES.INVALID));
      finish(null, result);
    }
  };
}

function requestOffscreen(payload) {
  return new Promise((resolve, reject) => {
    let port;
    let timeoutId, deadlineId;
    let settled = false;
    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      clearTimeout(deadlineId);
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
      deadlineId = setTimeout(() => finish(new Error(CONFIG.MESSAGES.TIMEOUT_ERROR)), 180000);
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
    if (pageDataUrls.reduce((size, page) => size + page.dataUrl.length, 0) + pageDataUrl.length > CONFIG.MAX_TOTAL_CHARS)
      throw new Error(CONFIG.MESSAGES.LIMIT);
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
  let fileChars = 0;
  function addFile(file) {
    if (fileChars + file.data.length > CONFIG.MAX_TOTAL_CHARS) throw new Error(CONFIG.MESSAGES.LIMIT);
    fileChars += file.data.length;
    files.push(file);
  }
  for (let i = 0; i < captures.length; i++) {
    const cap = captures[i];
    const pngDataUrl = cap.dataUrl;
    
    if (formats.includes('png')) {
      addFile({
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
        addFile({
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

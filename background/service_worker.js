// Service Worker - Chrome Ekran Görüntüsü Uzantısı
// GoFullPage 8.6 referansından ilham alınarak geliştirildi

'use strict';

importScripts('../utils/capture-store.js');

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
  CAPTURE_TIMEOUT: 120000,    // 2 minutes
  MIN_CAPTURE_INTERVAL: 550,  // Chrome saniyede en fazla 2 yakalamaya izin verir
  RETRY_DELAY: 1100,
  MAX_RETRIES: 3,
  JPEG_QUALITY: 0.92,
  PREVIEW_WIDTH: 400,
  // Chrome'un tuval sınırları: kenar başına 65535 piksel, toplam 16384² piksel
  MAX_CANVAS_EDGE: 32767,
  MAX_CANVAS_AREA: 48_000_000,
  MESSAGES: {
    LIMIT: 'G\u00f6r\u00fcnt\u00fc boyutu veya bellek s\u0131n\u0131r\u0131 a\u015f\u0131ld\u0131.',
    INVALID: 'Ge\u00e7ersiz yakalama iste\u011fi.',
    BUSY: 'Önce devam eden yakalamayı tamamla.',
    RESTRICTED_URL: 'Bu sayfada çalışmaz',
    NO_ACCESS: 'Bu sayfaya erişilemiyor. Sayfayı yenileyip tekrar dene.',
    TIMEOUT_ERROR: 'Zaman aşımı: sayfa yanıt vermedi',
    TIMEOUT_PARTIAL: 'Zaman aşımı: yalnızca yakalanan bölümler kaydedildi',
    TAB_CHANGED: 'Yakalama sırasında başka sekmeye geçildi',
    CAPTURE_STOPPED: 'Yakalama durduruldu',
    PARTIAL_SAVE: 'Kısmi sonuç kaydediliyor...',
    OPENED_EDITOR: 'Görüntü düzenleyicide açıldı',
    PANEL_SAVED: 'Sayfanın içinde kayan bölüm indirmeye gönderildi'
  }
};

const FORMATS = ['png', 'jpeg', 'pdf'];

// ========== YAKALAMA DURUMU ==========
function createState() {
  return {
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
    openEditor: false,
    transparent: false,
    isPanel: false,
    warning: '',
    host: '',
    tabId: null,
    windowId: null,
    documentId: null,
    jobId: null,
    invalidated: false,
    framePending: false,
    totalPixels: 0,
    totalChars: 0,
    dpr: 1
  };
}

let captureState = createState();

function resetState() {
  captureState = createState();
}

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
    msg.formats.length <= 3 && new Set(msg.formats).size === msg.formats.length &&
    msg.formats.every(f => FORMATS.includes(f)))) &&
    (msg.downloadMerged === undefined || typeof msg.downloadMerged === 'boolean') &&
    (msg.downloadIndividual === undefined || typeof msg.downloadIndividual === 'boolean') &&
    (msg.action !== 'captureArea' || msg.mode === undefined || ['rectangle', 'freeform'].includes(msg.mode)) &&
    (msg.openEditor === undefined || typeof msg.openEditor === 'boolean') &&
    (msg.downloadMerged !== false || msg.downloadIndividual === true || msg.openEditor === true);
}

function validViewport(msg, state) {
  return Number.isInteger(msg.captureIndex) && msg.captureIndex === state.captures.length &&
    finite(msg.captureIndex, 0, CONFIG.MAX_CAPTURES - 1) && !state.framePending &&
    finite(msg.totalHeight, 1, 1_000_000_000) &&
    finite(msg.viewportWidth, 1, CONFIG.MAX_DIMENSION) && finite(msg.viewportHeight, 1, CONFIG.MAX_DIMENSION) &&
    finite(msg.scrollY, 0, msg.totalHeight) &&
    (msg.captureIndex === 0 ? msg.scrollY <= msg.viewportHeight :
      msg.scrollY >= state.captures.at(-1).scrollY && msg.scrollY <= state.captures.at(-1).scrollY + msg.viewportHeight + 2) &&
    (msg.clip == null || validBounds(msg.clip, msg.devicePixelRatio)) &&
    (msg.captureIndex === 0 || (msg.devicePixelRatio === state.dpr &&
      msg.viewportHeight === state.viewportHeight && msg.viewportWidth === state.viewportWidth)) &&
    finite(msg.devicePixelRatio, 0.25, 8) && typeof msg.isLast === 'boolean' && finite(msg.progress, 0, 100);
}

function validBounds(b, dpr) {
  return b && finite(dpr, 0.25, 8) && finite(b.x, 0, CONFIG.MAX_DIMENSION) &&
    finite(b.y, 0, CONFIG.MAX_DIMENSION) && finite(b.width, 1, CONFIG.MAX_DIMENSION) &&
    finite(b.height, 1, CONFIG.MAX_DIMENSION) &&
    pixelBudget(Math.round(b.width * dpr), Math.round(b.height * dpr), CONFIG.MAX_FRAME_PIXELS);
}

function validArea(msg) {
  const b = msg.bounds;
  const dpr = msg.devicePixelRatio ?? 1;
  return validBounds(b, dpr) &&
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

// captureVisibleTab pencerede o an görünen sekmeyi çeker; hedef sekme değilse kare kullanılamaz.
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
const CAPTURE_ACTIONS = { captureFullPage: 'full', captureVisible: 'visible', captureArea: 'area' };

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.action !== 'string') return;
  if (['getCaptureState', 'stopCapture'].includes(msg.action) || Object.hasOwn(CAPTURE_ACTIONS, msg.action)) {
    if (!isPopup(sender)) return;
    if (msg.action === 'getCaptureState') {
      const isActive = captureState.isCapturing || captureState.settling;
      sendResponse(captureSnapshot && { ...captureSnapshot, ...(isActive ? { frames: captureState.captures.map(toPreviewFrame) } : {}) });
      if (!isActive) clearBadge();
      return;
    }
    if (msg.action === 'stopCapture') { handleStopCapture().then(sendResponse); return true; }
    if (!validStart(msg)) { sendResponse({ success: false, error: CONFIG.MESSAGES.INVALID }); return; }
    startCapture(CAPTURE_ACTIONS[msg.action], msg).then(sendResponse);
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
      msg.captureIndex === CONFIG.MAX_CAPTURES - 1) {
    state.warning = CONFIG.MESSAGES.LIMIT;
  } else if (msg.action === 'captureWarning' && state.kind === 'full' &&
      msg.captureIndex === 1 && Number.isInteger(msg.estimatedTotal) && finite(msg.estimatedTotal, 1, 1_000_000_000)) {
    handleCaptureWarning(msg);
  }
});

// ========== KLAVYE KISAYOLLARI ==========
const COMMANDS = { 'capture-full': 'full', 'capture-visible': 'visible', 'capture-area': 'area' };

chrome.commands.onCommand.addListener(async command => {
  if (!Object.hasOwn(COMMANDS, command)) return;
  const saved = await chrome.storage.local.get(['formatPng', 'formatJpeg', 'formatPdf', 'downloadMerged', 'downloadIndividual', 'openEditor', 'selectionMode']);
  const formats = [saved.formatPng !== false && 'png', saved.formatJpeg && 'jpeg', saved.formatPdf && 'pdf'].filter(Boolean);
  await startCapture(COMMANDS[command], { ...saved, formats, mode: saved.selectionMode });
});

chrome.runtime.onStartup.addListener(() => { captureStore.purge().catch(() => {}); });

// ========== KISITLI URL ==========
function isRestricted(url) {
  if (!url) return true;
  return /^(chrome|chrome-extension|chrome-search|edge|about|devtools|view-source):/.test(url) ||
    url.includes('chrome.google.com/webstore') ||
    url.includes('chromewebstore.google.com');
}

function getHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').replace(/[^a-z0-9.-]/gi, '-').slice(0, 60);
  } catch (_) {
    return '';
  }
}

// Chrome'un İngilizce erişim hatalarını kullanıcıya anlaşılır biçimde iletir.
function describeError(error) {
  const message = error?.message || String(error);
  return /cannot access|cannot be scripted|missing host permission|activeTab|error page/i.test(message)
    ? CONFIG.MESSAGES.NO_ACCESS : message;
}

// ========== YAKALAMAYI BAŞLAT ==========
async function startCapture(kind, msg) {
  if (captureState.isCapturing || captureState.settling) return { success: false, error: CONFIG.MESSAGES.BUSY };
  resetState();
  const state = captureState;
  const isCurrent = () => captureState === state && state.isCapturing;
  const stopped = { success: false, error: CONFIG.MESSAGES.CAPTURE_STOPPED };
  state.isCapturing = true;
  state.kind = kind;
  try {
    const formats = FORMATS.filter(format => msg.formats?.includes(format));
    if (formats.length) state.formats = formats;
    state.openEditor = msg.openEditor === true;
    // Bölümlere ayırma yalnızca tam sayfada anlamlıdır.
    if (kind === 'full') {
      state.downloadIndividual = msg.downloadIndividual === true;
      state.downloadMerged = msg.downloadMerged !== false || !state.downloadIndividual;
    }

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!isCurrent()) return stopped;
    if (!tab) throw new Error('Sekme bulunamadı');
    if (!Number.isInteger(tab.id) || !Number.isInteger(tab.windowId)) throw new Error(CONFIG.MESSAGES.INVALID);
    state.tabId = tab.id;
    state.windowId = tab.windowId;
    state.jobId = crypto.randomUUID();
    await assertCaptureTarget(state);
    if (isRestricted(tab.url)) throw new Error(CONFIG.MESSAGES.RESTRICTED_URL);
    state.host = getHost(tab.url);

    if (kind === 'visible') return await captureVisibleArea(state);
    if (kind === 'full') {
      notify('captureProgress', { status: 'capturing', progress: 0 });
      startCaptureTimeout();
    }

    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content/content.js']
    });
    state.documentId = injected[0]?.documentId ?? null;
    await assertCaptureTarget(state);
    if (!isCurrent()) return stopped;
    if (kind === 'area') startCaptureTimeout();
    await control(state, kind === 'full' ? 'startScroll' : 'startSelection',
      kind === 'area' ? { mode: ['rectangle', 'freeform'].includes(msg.mode) ? msg.mode : 'rectangle' } : {});
    if (!isCurrent()) return stopped;
    if (kind === 'area' && isCurrent()) notify('captureProgress', { status: 'selecting' });
    return { success: true };
  } catch (err) {
    if (captureState !== state) return stopped;
    const error = describeError(err);
    await abortCapture(state, error);
    return { success: false, error };
  }
}

// ========== GÖRÜNEN ALAN ==========
async function captureVisibleArea(state) {
  state.isCapturing = false;
  state.settling = true;
  state.framePending = true;
  notify('captureProgress', { status: 'processing' });
  let image;
  try {
    image = await loadCaptureImage(await safeCapture(state));
    await assertCaptureTarget(state);
    state.framePending = false;
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d').drawImage(image, 0, 0);
    return await saveSingle(canvas);
  } finally {
    image?.close();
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
    if (hasFrames) {
      if (kind === 'timeout') state.warning = CONFIG.MESSAGES.TIMEOUT_PARTIAL;
      await stitchAndSave();
    }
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

// ========== CAPTURE WARNING HANDLER ==========
function handleCaptureWarning(msg) {
  notify('captureWarning', {
    captureIndex: msg.captureIndex,
    estimatedTotal: msg.estimatedTotal,
    message: `Sayfa çok uzun (yaklaşık ${msg.estimatedTotal} bölüm). İlk ${CONFIG.MAX_CAPTURES} bölüm yakalanacak.`
  });
}

// ========== VIEWPORT YAKALAMA ==========
async function onViewport(msg, sender) {
  const state = captureState;
  state.framePending = true;
  try {
    let dataUrl = await safeCapture(state);
    if (msg.clip) dataUrl = await cropCapture(dataUrl, msg.clip, msg.devicePixelRatio);
    if (state !== captureState || !state.isCapturing) return;
    const img = await loadCaptureImage(dataUrl);
    const { width, height } = img;
    img.close();
    await assertCaptureTarget(state);
    const limitReached = state.totalPixels + width * height > CONFIG.MAX_TOTAL_PIXELS ||
      state.totalChars + dataUrl.length > CONFIG.MAX_TOTAL_CHARS;
    if (limitReached) {
      state.framePending = false;
      if (!state.captures.length) throw new Error(CONFIG.MESSAGES.LIMIT);
      state.warning = CONFIG.MESSAGES.LIMIT;
      return finishFullPage('limit');
    }
    const preview = await createPreview(dataUrl);
    if (state !== captureState || !state.isCapturing) return;
    await assertCaptureTarget(state);
    state.framePending = false;
    state.totalHeight = msg.totalHeight;
    state.viewportHeight = msg.viewportHeight;
    state.viewportWidth = msg.viewportWidth;
    state.dpr = msg.devicePixelRatio;
    state.isPanel ||= !!msg.clip;
    state.totalChars += dataUrl.length;
    state.totalPixels += width * height;
    const capture = { dataUrl, preview, scrollY: msg.scrollY, index: msg.captureIndex };
    state.captures.push(capture);
    notify('captureProgress', {
      status: 'capturing',
      progress: msg.progress,
      captureIndex: msg.captureIndex,
      frame: toPreviewFrame(capture),
      totalCaptures: Math.min(CONFIG.MAX_CAPTURES, Math.ceil(state.totalHeight / state.viewportHeight))
    });
    resetCaptureTimeout();
    if (msg.isLast || state.captures.length === CONFIG.MAX_CAPTURES) {
      if (!msg.isLast) state.warning = CONFIG.MESSAGES.LIMIT;
      await finishFullPage(msg.isLast ? 'done' : 'limit');
    } else {
      await control(state, 'scrollNext');
    }
  } catch (err) {
    if (state !== captureState || !state.isCapturing) return;
    state.framePending = false;
    if (state.captures.length && err.message !== CONFIG.MESSAGES.TAB_CHANGED) {
      state.warning = describeError(err);
      return finishFullPage('stopped');
    }
    await abortCapture(state, describeError(err));
  }
}

// Paneldeki şerit için küçük kopya; tam boy kareler mesajla taşınmaz.
async function createPreview(dataUrl) {
  let image;
  try {
    image = await loadCaptureImage(dataUrl);
    const scale = Math.min(1, CONFIG.PREVIEW_WIDTH / image.width, 1200 / image.height);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const preview = await canvasToDataUrl(canvas, 'jpeg');
    return preview.length <= 1024 * 1024 ? preview : null;
  } catch (_) { return null; }
  finally { image?.close(); }
}

function toPreviewFrame({ preview, scrollY }) {
  const { viewportWidth, viewportHeight, totalHeight, dpr } = captureState;
  return { image: preview, top: scrollY, height: viewportHeight, pageWidth: viewportWidth, pageHeight: totalHeight, dpr };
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
    img = await loadCaptureImage(await safeCapture(state));
    await assertCaptureTarget(state);
    state.framePending = false;

    const dpr = msg.devicePixelRatio || 1;
    const b = msg.bounds;
    const sx = Math.round(b.x * dpr);
    const sy = Math.round(b.y * dpr);
    const sw = Math.round(b.width * dpr);
    const sh = Math.round(b.height * dpr);

    if (!pixelBudget(sw, sh, CONFIG.MAX_FRAME_PIXELS) ||
        sx < 0 || sy < 0 || sx + sw > img.width + 1 || sy + sh > img.height + 1) throw new Error(CONFIG.MESSAGES.LIMIT);
    const canvas = new OffscreenCanvas(sw, sh);
    const ctx = canvas.getContext('2d');

    // Serbest çizim için clip path kullan
    if (msg.path && msg.path.length > 2) {
      state.transparent = true;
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
    
    if (captureState === state) await saveSingle(canvas);
  } catch (err) {
    if (captureState === state && !state.invalidated) await abortCapture(state, describeError(err));
  } finally { img?.close(); }
}

// ========== BİRLEŞTİRME ==========
async function stitchAndSave() {
  const result = createResult();
  if (captureState.downloadMerged || captureState.openEditor) {
    try {
      await stitchCaptures((canvas, part, total) => saveCanvas(canvas, result, part, total));
    } catch (error) {
      console.error('[Screenshot] Stitch error:', error);
      result.errors.push('Birleştirilmiş: ' + error.message);
    }
  }
  if (captureState.downloadIndividual) {
    try {
      result.downloadId = await createIndividualZip();
      result.files.push('ZIP');
      result.saved = true;
    } catch (error) {
      console.error('[Screenshot] ZIP creation error:', error);
      result.errors.push('ZIP: ' + error.message);
    }
  }
  reportResult(result);
}

// Kareleri sırayla açıp birleştirir. Tuval sınırını aşan sayfalar birden fazla parçaya bölünür.
async function stitchCaptures(onCanvas) {
  const { captures, totalHeight, viewportHeight, dpr } = captureState;
  captures.sort((a, b) => a.index - b.index);
  const firstImage = await loadCaptureImage(captures[0].dataUrl);
  const width = firstImage.width;
  const lastCapture = captures[captures.length - 1];
  const height = captures.length === 1 ? firstImage.height
    : Math.min(Math.round((lastCapture.scrollY + viewportHeight) * dpr), Math.round(totalHeight * dpr));
  if (!Number.isInteger(height) || height < 1 || height * width > CONFIG.MAX_TOTAL_PIXELS) {
    firstImage.close();
    throw new Error(CONFIG.MESSAGES.LIMIT);
  }
  const partHeight = Math.min(CONFIG.MAX_CANVAS_EDGE, Math.floor(CONFIG.MAX_CANVAS_AREA / width));
  const total = Math.ceil(height / partHeight);
  let part = 0;
  let canvas = new OffscreenCanvas(width, Math.min(partHeight, height));
  let context = canvas.getContext('2d');
  let coveredBottom = 0;

  for (let index = 0; index < captures.length; index++) {
    const image = index === 0 ? firstImage : await loadCaptureImage(captures[index].dataUrl);
    try {
      const top = Math.round(captures[index].scrollY * dpr);
      const bottom = Math.min(top + image.height, height);
      let y = Math.max(top, coveredBottom);
      while (y < bottom) {
        const partTop = part * partHeight;
        const drawHeight = Math.min(bottom, partTop + canvas.height) - y;
        if (drawHeight <= 0) {
          await onCanvas(canvas, part, total);
          part++;
          canvas = new OffscreenCanvas(width, Math.min(partHeight, height - part * partHeight));
          context = canvas.getContext('2d');
          continue;
        }
        context.drawImage(image, 0, y - top, image.width, drawHeight, 0, y - partTop, image.width, drawHeight);
        y += drawHeight;
      }
      coveredBottom = Math.max(coveredBottom, bottom);
    } finally {
      image.close();
    }
  }
  await onCanvas(canvas, part, total);
}

async function cropCapture(dataUrl, clip, dpr) {
  const image = await loadCaptureImage(dataUrl);
  try {
    const [x, y, width, height] = [clip.x, clip.y, clip.width, clip.height].map(value => Math.round(value * dpr));
    if (!pixelBudget(width, height, CONFIG.MAX_FRAME_PIXELS) || x < 0 || y < 0 ||
        x + width > image.width + 1 || y + height > image.height + 1) throw new Error(CONFIG.MESSAGES.LIMIT);
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(image, x, y, width, height, 0, 0, width, height);
    return await canvasToDataUrl(canvas, 'png');
  } finally {
    image.close();
  }
}

async function loadCaptureImage(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > CONFIG.MAX_FRAME_CHARS)
    throw new Error(CONFIG.MESSAGES.LIMIT);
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

// ========== KAYDET ==========
function createResult() {
  return { saved: false, openedEditor: false, errors: [], files: [], width: 0, height: 0, downloadId: null };
}

async function saveSingle(canvas) {
  const result = createResult();
  await saveCanvas(canvas, result);
  return reportResult(result);
}

async function saveCanvas(canvas, result, part = 0, total = 1) {
  const { formats, openEditor, transparent } = captureState;
  result.width = canvas.width;
  result.height += canvas.height;
  const suffix = total > 1 ? String(part + 1).padStart(String(total).length, '0') : '';
  if (openEditor) {
    try {
      await openInEditor(canvas, suffix);
      result.saved = result.openedEditor = true;
      return;
    } catch (error) {
      console.error('[Screenshot] Editor error:', error);
      result.errors.push('Düzenleyici açılamadı: ' + error.message);
    }
  }

  // JPG ve PDF saydamlık taşımaz; serbest çizimin dışında kalan alan koyu gri olur. PNG saydam kalır.
  const opaque = transparent && formats.some(format => format !== 'png') ? flattenCanvas(canvas) : canvas;
  let pngUrl = null;
  for (const format of formats) {
    try {
      let url;
      if (format === 'jpeg') {
        url = await canvasToDataUrl(opaque, 'jpeg');
      } else if (format === 'png') {
        url = pngUrl = await canvasToDataUrl(canvas, 'png');
      } else {
        url = await createPdfFromCanvas(opaque, opaque === canvas ? pngUrl : null);
      }
      result.downloadId = await chrome.downloads.download({ url, filename: makeName(format, suffix) });
      if (part === 0) result.files.push(formatLabel(format));
      result.saved = true;
    } catch (error) {
      console.error(`[Screenshot] ${format} save error:`, error);
      result.errors.push(`${formatLabel(format)} kaydedilemedi: ${error.message}`);
    }
  }
}

async function openInEditor(canvas, suffix) {
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  await captureStore.purge().catch(() => {});
  const id = await captureStore.put({ blob, name: makeName('', suffix) });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`editor/editor.html?id=${id}`) });
}

function flattenCanvas(canvas) {
  const flat = new OffscreenCanvas(canvas.width, canvas.height);
  const context = flat.getContext('2d');
  context.fillStyle = '#2a2a2a';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(canvas, 0, 0);
  return flat;
}

function reportResult({ saved, openedEditor, errors, ...output }) {
  const message = openedEditor ? CONFIG.MESSAGES.OPENED_EDITOR : captureState.isPanel ? CONFIG.MESSAGES.PANEL_SAVED : '';
  const problems = [captureState.warning, ...errors].filter(Boolean).join('. ');
  resetState();
  if (saved) {
    notify('captureComplete', { success: true, warning: problems, openedEditor, output, ...(message ? { message } : {}) });
    return { success: true };
  }
  const error = problems || 'Kaydedilecek bir çıktı bulunamadı. Yeniden yakalamayı dene.';
  notify('captureError', { error });
  return { success: false, error };
}

// ========== YARDIMCILAR ==========
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function notify(action, data) {
  if (['captureProgress', 'captureComplete', 'captureError', 'selectionCancelled'].includes(action)) {
    captureSnapshot = { action, ...data };
    updateBadge(captureSnapshot);
  }
  // Sadece popup'a mesaj gönder — offscreen document'a gereksiz broadcast yapma
  // Popup yoksa hata sessizce yutulur
  chrome.runtime.sendMessage({ action, ...data }).catch(() => {});
}

// ========== SİMGE ROZETİ ==========
// Panel kapalıyken (kısayolla yakalama gibi) ilerlemeyi ve sonucu simge üzerinde gösterir.
let badgeTimeoutId = null;

function setBadge(text, color, title = '', textColor = '#ffffff') {
  clearTimeout(badgeTimeoutId);
  // Boş başlık, manifest'teki uzantı adına döner.
  const updates = [chrome.action.setBadgeText({ text }), chrome.action.setTitle({ title })];
  if (color) updates.push(chrome.action.setBadgeBackgroundColor({ color }), chrome.action.setBadgeTextColor({ color: textColor }));
  Promise.all(updates).catch(() => {});
}

function clearBadge() { setBadge(''); }

function updateBadge({ action, status, progress, error, warning }) {
  if (action === 'captureError') return setBadge('!', '#b3261e', error);
  if (action === 'captureComplete') {
    if (warning) return setBadge('!', '#8a5a00', warning);
    setBadge('✓', '#1f7a45');
    badgeTimeoutId = setTimeout(clearBadge, 4000);
    return;
  }
  if (action === 'captureProgress' && status === 'capturing') return setBadge(`${Math.min(100, progress || 0)}%`, '#ffd84a', '', '#0c211b');
  if (action === 'captureProgress' && status === 'processing') return setBadge('…', '#ffd84a', '', '#0c211b');
  clearBadge();
}

// ========== DOSYA ADLARI ==========
function formatLabel(format) { return format === 'jpeg' ? 'JPG' : format.toUpperCase(); }

function makeName(format, suffix = '', prefix = 'screenshot') {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const time = `${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  const base = [prefix, captureState.host, date, time, suffix].filter(Boolean).join('_');
  return format ? `${base}.${format === 'jpeg' ? 'jpg' : format}` : base;
}

async function canvasToDataUrl(canvas, format) {
  return blobToDataUrl(await canvas.convertToBlob({
    type: `image/${format}`,
    ...(format === 'jpeg' ? { quality: CONFIG.JPEG_QUALITY } : {})
  }));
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

// ========== PDF OLUŞTUR ==========
async function createPdfFromCanvas(canvas, pngUrl) {
  const MAX_PAGE_HEIGHT = 15000;
  const PAGE_HEIGHT = 11000;
  await ensureOffscreen();
  if (canvas.height <= MAX_PAGE_HEIGHT) {
    return createSinglePagePdf(pngUrl || await canvasToDataUrl(canvas, 'png'), canvas.width, canvas.height);
  }
  const pages = [];
  for (let startY = 0; startY < canvas.height; startY += PAGE_HEIGHT) {
    const height = Math.min(PAGE_HEIGHT, canvas.height - startY);
    const page = new OffscreenCanvas(canvas.width, height);
    page.getContext('2d').drawImage(canvas, 0, startY, canvas.width, height, 0, 0, canvas.width, height);
    const dataUrl = await canvasToDataUrl(page, 'png');
    if (pages.reduce((sum, item) => sum + item.dataUrl.length, 0) + dataUrl.length > CONFIG.MAX_TOTAL_CHARS)
      throw new Error(CONFIG.MESSAGES.LIMIT);
    pages.push({ dataUrl, width: canvas.width, height });
  }
  return requestOffscreen({ action: 'createMultiPagePdf', pages });
}

// ========== TEK TEK DOSYALARI ZIP İÇİNDE İNDİR ==========
async function createIndividualZip() {
  const { captures, formats } = captureState;
  await ensureOffscreen();

  const files = [];
  let fileChars = 0;
  for (let i = 0; i < captures.length; i++) {
    const pngUrl = captures[i].dataUrl;
    const suffix = String(i + 1).padStart(String(captures.length).length, '0');
    const add = (format, data) => {
      if (fileChars + data.length > CONFIG.MAX_TOTAL_CHARS) throw new Error(CONFIG.MESSAGES.LIMIT);
      fileChars += data.length;
      files.push({ name: makeName(format, suffix), data, type: format });
    };
    if (formats.includes('png')) add('png', pngUrl);
    if (formats.length === 1 && formats[0] === 'png') continue;

    const image = await loadCaptureImage(pngUrl);
    const { width, height } = image;
    try {
      if (formats.includes('jpeg')) {
        const canvas = new OffscreenCanvas(width, height);
        canvas.getContext('2d').drawImage(image, 0, 0);
        add('jpeg', await canvasToDataUrl(canvas, 'jpeg'));
      }
    } finally {
      image.close();
    }
    if (formats.includes('pdf')) add('pdf', await createSinglePagePdf(pngUrl, width, height));
  }

  const url = await requestOffscreen({ action: 'createZip', files });
  return chrome.downloads.download({ url, filename: makeName('zip', '', 'screenshots') });
}

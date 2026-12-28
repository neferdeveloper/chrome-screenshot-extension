// İçerik Betiği - Chrome Ekran Görüntüsü Uzantısı
// GoFullPage 8.6 referansından ilham alınarak geliştirildi

if (!window.__ssExtLoaded) {
window.__ssExtLoaded = true;

(function() {
  'use strict';

  // Configuration constants
  const CONFIG = {
    MAX_CAPTURES: 50,
    WARN_THRESHOLD: 30,
    SCROLL_DELAY: 400,
    FREEZE_DELAY: 600,
    MAX_PATH_POINTS: 8192
  };

  let jobId = null;
  function sendCapture(message, expected = jobId) {
    if (expected && jobId === expected) chrome.runtime.sendMessage({ ...message, jobId: expected }).catch(() => {});
  }

  var scrollState = {
    isCapturing: false,
    originalScrollY: 0,
    originalScrollX: 0,
    currentScrollY: 0,
    totalHeight: 0,
    viewportHeight: 0,
    viewportWidth: 0,
    captureIndex: 0
  };

  var freezeStyleEl = null;
  var scrollbarStyleEl = null;
  var hiddenStyleEl = null;
  var captureMarks = new Map();
  const FIXED_ATTRIBUTE = 'data-nfr-capture-fixed';
  const STICKY_ATTRIBUTE = 'data-nfr-capture-sticky';

  // ========== STYLE ENJEKTE ==========
  function injectStyle(id, css) {
    var el = document.getElementById(id);
    if (el) el.remove();
    el = document.createElement('style');
    el.id = id;
    el.textContent = css;
    (document.head || document.documentElement).appendChild(el);
    return el;
  }

  function removeEl(el) {
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function markCaptureElement(element, attribute) {
    if (captureMarks.has(element)) return;
    captureMarks.set(element, { attribute, originalValue: element.getAttribute(attribute) });
    element.setAttribute(attribute, '');
  }

  function scanAndMark() {
    for (const element of document.querySelectorAll('*')) {
      if (captureMarks.has(element)) continue;
      const position = getComputedStyle(element).position;
      if (position === 'fixed') markCaptureElement(element, FIXED_ATTRIBUTE);
      if (position === 'sticky') markCaptureElement(element, STICKY_ATTRIBUTE);
    }
  }

  function updateCaptureStyles() {
    const stickyRule = `[${STICKY_ATTRIBUTE}] { position: relative !important; inset: auto !important; }`;
    const fixedRule = scrollState.captureIndex > 0
      ? `[${FIXED_ATTRIBUTE}] { opacity: 0 !important; pointer-events: none !important; }` : '';
    hiddenStyleEl.textContent = stickyRule + fixedRule;
  }

  function freezePage() {
    scrollbarStyleEl = injectStyle('__ss-scrollbar',
      'html::-webkit-scrollbar, body::-webkit-scrollbar { width: 0 !important; height: 0 !important; }' +
      'html, body { scrollbar-width: none !important; }');
    freezeStyleEl = injectStyle('__ss-freeze',
      '*, *::before, *::after { animation-play-state: paused !important; transition: none !important; scroll-behavior: auto !important; }');
    scanAndMark();
    hiddenStyleEl = injectStyle('__ss-hidden', '');
    updateCaptureStyles();
  }

  function unfreezePage() {
    [freezeStyleEl, scrollbarStyleEl, hiddenStyleEl].forEach(removeEl);
    freezeStyleEl = scrollbarStyleEl = hiddenStyleEl = null;
    for (const [element, { attribute, originalValue }] of captureMarks) {
      if (originalValue === null) element.removeAttribute(attribute);
      else element.setAttribute(attribute, originalValue);
    }
    captureMarks.clear();
  }

  // ========== SCROLL CAPTURE ==========
  function startScrollCapture() {
    scrollState.isCapturing = true;
    scrollState.originalScrollY = window.scrollY;
    scrollState.originalScrollX = window.scrollX;
    scrollState.viewportHeight = window.innerHeight;
    scrollState.viewportWidth = window.innerWidth;
    scrollState.currentScrollY = 0;
    scrollState.captureIndex = 0;

    // Sayfayı dondur
    freezePage();

    // Measure after sticky elements return to their normal document positions.
    scrollState.totalHeight = Math.max(
      document.body.scrollHeight || 0,
      document.documentElement.scrollHeight || 0
    );

    // En üste git
    window.scrollTo(0, 0);

    // İlk yakalama — sayfa stabilize olsun
    const expected = jobId;
    setTimeout(function() {
      if (expected !== jobId) return;
      requestCapture(scrollState.totalHeight <= scrollState.viewportHeight);
    }, CONFIG.FREEZE_DELAY);
  }

  function requestCapture(isLast) {
    if (!scrollState.isCapturing) return;
    scanAndMark();
    updateCaptureStyles();
    const expected = jobId;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (expected !== jobId || !scrollState.isCapturing) return;
      const numCaptures = Math.ceil(scrollState.totalHeight / scrollState.viewportHeight);
      sendCapture({
        action: 'captureViewport',
        scrollY: Math.round(window.scrollY),
        totalHeight: scrollState.totalHeight,
        viewportHeight: scrollState.viewportHeight,
        viewportWidth: scrollState.viewportWidth,
        devicePixelRatio: window.devicePixelRatio || 1,
        captureIndex: scrollState.captureIndex,
        isLast,
        progress: Math.round(((scrollState.captureIndex + 1) / numCaptures) * 100)
      });
    }));
  }

  function scrollToNext() {
    if (!scrollState.isCapturing) return;
    scrollState.captureIndex++;

    // MAX CAPTURE LIMIT CHECK
    if (scrollState.captureIndex >= CONFIG.MAX_CAPTURES) {
      console.warn('[Screenshot] Max capture limit reached:', CONFIG.MAX_CAPTURES);
      sendCapture({
        action: 'maxCapturesReached',
        captureIndex: scrollState.captureIndex
      });
      // Force last capture
      requestCapture(true);
      return;
    }

    // WARNING THRESHOLD CHECK
    if (scrollState.captureIndex === CONFIG.WARN_THRESHOLD) {
      console.warn('[Screenshot] Warning threshold reached:', CONFIG.WARN_THRESHOLD);
      sendCapture({
        action: 'captureWarning',
        captureIndex: scrollState.captureIndex,
        totalHeight: scrollState.totalHeight,
        estimatedTotal: Math.ceil(scrollState.totalHeight / scrollState.viewportHeight)
      });
    }

    scrollState.currentScrollY += scrollState.viewportHeight;
    var maxScroll = scrollState.totalHeight - scrollState.viewportHeight;
    const expected = jobId;

    if (scrollState.currentScrollY >= maxScroll) {
      window.scrollTo(0, maxScroll);
      setTimeout(function() { if (expected === jobId) requestCapture(true); }, CONFIG.SCROLL_DELAY);
    } else {
      window.scrollTo(0, scrollState.currentScrollY);
      setTimeout(function() { if (expected === jobId) requestCapture(false); }, CONFIG.SCROLL_DELAY);
    }
  }

  function restoreScroll() {
    scrollState.isCapturing = false;
    unfreezePage();
    window.scrollTo(scrollState.originalScrollX, scrollState.originalScrollY);
  }

  // ========== ALAN SEÇİMİ ==========
  var selOverlay = null, selBox = null, selCanvas = null, selCtx = null;
  var selPath = [], selMode = 'rectangle', selStartX = 0, selStartY = 0, selActive = false;

  function startSelection(mode) {
    selMode = mode || 'rectangle';
    removeSelection();
    selOverlay = document.createElement('div');
    selOverlay.id = '__ss-overlay';
    selOverlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;z-index:999999;cursor:crosshair;background:rgba(0,0,0,0.2);';
    if (selMode === 'rectangle') {
      selBox = document.createElement('div');
      selBox.id = '__ss-selection';
      selBox.style.cssText = 'position:fixed;border:2px dashed #4A90D9;background:rgba(74,144,217,0.15);display:none;z-index:1000000;pointer-events:none;';
      document.body.appendChild(selBox);
      selOverlay.addEventListener('mousedown', onRectDown);
    } else {
      selCanvas = document.createElement('canvas');
      selCanvas.width = window.innerWidth;
      selCanvas.height = window.innerHeight;
      selCanvas.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;z-index:1000000;cursor:crosshair;';
      selCtx = selCanvas.getContext('2d');
      selCtx.strokeStyle = '#4A90D9'; selCtx.lineWidth = 2; selCtx.lineCap = 'round';
      selPath = [];
      selCanvas.addEventListener('mousedown', onFreeDown);
      selOverlay.appendChild(selCanvas);
    }
    document.addEventListener('keydown', onEsc);
    document.body.appendChild(selOverlay);
  }

  function removeSelection() {
    document.removeEventListener('mousemove', onRectMove);
    document.removeEventListener('mouseup', onRectUp);
    document.removeEventListener('mousemove', onFreeMove);
    document.removeEventListener('mouseup', onFreeUp);
    if (selOverlay) { selOverlay.remove(); selOverlay = null; }
    if (selBox) { selBox.remove(); selBox = null; }
    if (selCanvas) { selCanvas.remove(); selCanvas = null; selCtx = null; }
    selPath = []; selActive = false;
    document.removeEventListener('keydown', onEsc);
  }

  function onEsc(e) { if (e.key === 'Escape') { removeSelection(); sendCapture({ action: 'selectionCancelled' }); } }

  function onRectDown(e) {
    selActive = true; selStartX = e.clientX; selStartY = e.clientY;
    selBox.style.display = 'block'; selBox.style.left = e.clientX+'px'; selBox.style.top = e.clientY+'px'; selBox.style.width = '0'; selBox.style.height = '0';
    document.addEventListener('mousemove', onRectMove);
    document.addEventListener('mouseup', onRectUp);
  }
  function onRectMove(e) {
    if (!selActive) return;
    selBox.style.left = Math.min(e.clientX, selStartX)+'px'; selBox.style.top = Math.min(e.clientY, selStartY)+'px';
    selBox.style.width = Math.abs(e.clientX-selStartX)+'px'; selBox.style.height = Math.abs(e.clientY-selStartY)+'px';
  }
  function onRectUp(e) {
    selActive = false; document.removeEventListener('mousemove', onRectMove); document.removeEventListener('mouseup', onRectUp);
    var x=Math.min(e.clientX,selStartX), y=Math.min(e.clientY,selStartY), w=Math.abs(e.clientX-selStartX), h=Math.abs(e.clientY-selStartY);
    removeSelection();
    if (w<5||h<5) { sendCapture({ action: 'selectionCancelled' }); return; }
    const expected = jobId;
    setTimeout(function() { if (jobId !== expected) return; sendCapture({ action:'areaSelected', bounds:{x:x,y:y,width:w,height:h}, path:null, devicePixelRatio:window.devicePixelRatio||1 }); }, 150);
  }

  function onFreeDown(e) {
    selActive = true; selPath = [{x:e.clientX,y:e.clientY}]; selCtx.beginPath(); selCtx.moveTo(e.clientX,e.clientY);
    document.addEventListener('mousemove', onFreeMove); document.addEventListener('mouseup', onFreeUp);
  }
  function onFreeMove(e) { if (!selActive || selPath.length >= CONFIG.MAX_PATH_POINTS) return; selPath.push({x:e.clientX,y:e.clientY}); selCtx.lineTo(e.clientX,e.clientY); selCtx.stroke(); }
  function onFreeUp() {
    selActive = false; document.removeEventListener('mousemove', onFreeMove); document.removeEventListener('mouseup', onFreeUp);
    var p = selPath.slice(); if (p.length<3) { removeSelection(); sendCapture({ action: 'selectionCancelled' }); return; }
    var xs=p.map(function(v){return v.x}), ys=p.map(function(v){return v.y});
    var b = { x:Math.min.apply(null,xs), y:Math.min.apply(null,ys), width:Math.max.apply(null,xs)-Math.min.apply(null,xs), height:Math.max.apply(null,ys)-Math.min.apply(null,ys) };
    removeSelection();
    if (b.width<5||b.height<5) { sendCapture({ action: 'selectionCancelled' }); return; }
    const expected = jobId;
    setTimeout(function() { if (jobId !== expected) return; sendCapture({ action:'areaSelected', bounds:b, path:p, devicePixelRatio:window.devicePixelRatio||1 }); }, 150);
  }

  // ========== MESAJ DİNLEYİCİ ==========
  chrome.runtime.onMessage.addListener(function(msg, sender) {
    if (sender?.id !== chrome.runtime.id || sender.tab || !msg || typeof msg.jobId !== 'string') return;
    if (msg.action === 'startScroll' || msg.action === 'startSelection') {
      if (scrollState.isCapturing) restoreScroll();
      removeSelection();
      jobId = msg.jobId;
      if (msg.action === 'startScroll') startScrollCapture();
      else startSelection(msg.mode);
      return;
    }
    if (jobId !== msg.jobId) return;
    if (msg.action === 'scrollNext') scrollToNext();
    else if (msg.action === 'restoreScroll' || msg.action === 'cancelCapture') {
      if (scrollState.isCapturing) restoreScroll();
      removeSelection();
      jobId = null;
    }
  });

})();
} // __ssExtLoaded guard

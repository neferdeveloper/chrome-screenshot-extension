// İçerik Betiği - Chrome Ekran Görüntüsü Uzantısı
// GoFullPage 8.6 referansından ilham alınarak geliştirildi

if (!window.__ssExtLoaded) {
window.__ssExtLoaded = true;

(function() {
  'use strict';

  // Configuration constants
  const CONFIG = {
    MAX_CAPTURES: 50,
    SCROLL_DELAY: 400,
    FREEZE_DELAY: 600,
    IMAGE_TIMEOUT: 1500,       // Geç yüklenen görseller için en uzun bekleme
    MIN_GROWTH_VIEWPORTS: 10,  // Sonsuz akışlarda yakalamanın uzamasını sınırlar
    PAGE_SCROLL_RATIO: 0.25,   // Sayfa ekranın bu oranından fazla kayıyorsa sayfanın kendisi yakalanır
    MIN_PANEL_RATIO: 0.3,      // Ekranda bundan az yer kaplayan kayan paneller sayılmaz
    OVERLAY_GRID: 32
  };

  const MAX_PATH_POINTS = 8192;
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
    heightLimit: 0,
    session: 0,
    viewportHeight: 0,
    viewportWidth: 0,
    captureIndex: 0,
    panel: null
  };

  var freezeStyleEl = null;
  var scrollbarStyleEl = null;
  var hiddenStyleEl = null;
  var captureMarks = new Map();
  const FIXED_ATTRIBUTE = 'data-nfr-capture-fixed';
  const STICKY_ATTRIBUTE = 'data-nfr-capture-sticky';
  const PANEL_ATTRIBUTE = 'data-nfr-capture-panel';
  const OVERLAY_ATTRIBUTE = 'data-nfr-capture-overlay';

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
    if (scrollState.panel) markPanelOverlays(scrollState.panel);
    for (const element of document.querySelectorAll('*')) {
      // Kayan paneli taşıyan öğeler gizlenirse panel de kaybolur.
      if (captureMarks.has(element) || scrollState.panel?.ancestors.has(element)) continue;
      const position = getComputedStyle(element).position;
      if (position === 'fixed') markCaptureElement(element, FIXED_ATTRIBUTE);
      if (position === 'sticky') markCaptureElement(element, STICKY_ATTRIBUTE);
    }
  }

  function updateCaptureStyles() {
    const stickyRule = `[${STICKY_ATTRIBUTE}] { position: relative !important; inset: auto !important; }`;
    const fixedRule = scrollState.captureIndex > 0
      ? `[${FIXED_ATTRIBUTE}] { opacity: 0 !important; pointer-events: none !important; }` : '';
    const overlayRule = `[${OVERLAY_ATTRIBUTE}] { opacity: 0 !important; pointer-events: none !important; }`;
    hiddenStyleEl.textContent = stickyRule + fixedRule + overlayRule;
  }

  function freezePage() {
    scrollbarStyleEl = injectStyle('__ss-scrollbar',
      `html::-webkit-scrollbar, body::-webkit-scrollbar, [${PANEL_ATTRIBUTE}]::-webkit-scrollbar { width: 0 !important; height: 0 !important; }` +
      `html, body, [${PANEL_ATTRIBUTE}] { scrollbar-width: none !important; }`);
    freezeStyleEl = injectStyle('__ss-freeze',
      '*, *::before, *::after { animation-play-state: paused !important; transition: none !important; scroll-behavior: auto !important; scroll-snap-type: none !important; }');
    if (scrollState.panel) markCaptureElement(scrollState.panel.element, PANEL_ATTRIBUTE);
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

  // ========== KAYAN PANEL ==========
  // Web posta ve sohbet gibi sitelerde sayfa değil, içindeki bir panel kayar.
  function* walkElements(root) {
    for (const element of root.querySelectorAll('*')) {
      yield element;
      if (element.shadowRoot) yield* walkElements(element.shadowRoot);
    }
  }

  // Panelin kenarlık ve kaydırma çubuğu dışındaki, ekranda görünen bölümü.
  // Sınırlar fiziksel piksele içeri doğru yuvarlanır; kesirli ölçekte kenarlık görüntüye sızmaz.
  function getPanelRect(element) {
    const dpr = window.devicePixelRatio || 1;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const border = side => parseFloat(style[`border${side}Width`]) || 0;
    const left = rect.left + border('Left');
    const top = rect.top + border('Top');
    // clientWidth/clientHeight tam sayıya yuvarlanır; yalnızca kaydırma çubuğunu dışarıda bırakmak için kullanılır.
    const right = Math.min(rect.right - border('Right'), left + element.clientWidth + 0.5, window.innerWidth);
    const bottom = Math.min(rect.bottom - border('Bottom'), top + element.clientHeight + 0.5, window.innerHeight);
    const inward = value => Math.ceil(value * dpr - 0.01) / dpr;
    const outward = value => Math.floor(value * dpr + 0.01) / dpr;
    const x = inward(Math.max(0, left));
    const y = inward(Math.max(0, top));
    return { x, y, width: Math.max(0, outward(right) - x), height: Math.max(0, outward(bottom) - y) };
  }

  function findPanel() {
    const root = document.scrollingElement || document.documentElement;
    const pageOverflow = Math.max(0, root.scrollHeight - window.innerHeight);
    if (pageOverflow >= window.innerHeight * CONFIG.PAGE_SCROLL_RATIO) return null;
    let best = null;
    let bestArea = 0;
    for (const element of walkElements(document)) {
      if (element === root || element.scrollHeight - element.clientHeight <= Math.max(40, pageOverflow)) continue;
      if (!/auto|scroll|overlay/.test(getComputedStyle(element).overflowY)) continue;
      if (element.checkVisibility && !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const { width, height } = getPanelRect(element);
      if (width < window.innerWidth * CONFIG.MIN_PANEL_RATIO || height < window.innerHeight * CONFIG.MIN_PANEL_RATIO) continue;
      if (width * height > bestArea) {
        best = element;
        bestArea = width * height;
      }
    }
    if (!best) return null;
    const ancestors = new Set();
    for (let node = best.parentNode; node; node = node.parentNode || node.host) ancestors.add(node);
    return { element: best, ancestors, originalTop: best.scrollTop, wasAtEnd: best.scrollHeight - best.clientHeight - best.scrollTop < 2, origin: 0, reversed: false, knownHeight: best.scrollHeight, size: null };
  }

  // Eklenti panelindeki önizleme için sayfanın (veya kayan panelin) ölçüsü. Sayfada hiçbir şeyi değiştirmez.
  function measurePage() {
    const dpr = window.devicePixelRatio || 1;
    const panel = findPanel();
    if (!panel) {
      return { width: window.innerWidth, height: Math.max(measureHeight(), window.innerHeight), viewportHeight: window.innerHeight, scrollY: window.scrollY, dpr };
    }
    const { element } = panel;
    const clip = getPanelRect(element);
    const range = element.scrollHeight - element.clientHeight;
    return { width: clip.width, height: range + clip.height, viewportHeight: clip.height, scrollY: element.scrollTop < 0 ? range + element.scrollTop : element.scrollTop, dpr, clip };
  }

  // Panelin üstünde duran düğme ve başlıklar her karede tekrar edeceği için gizlenir.
  function markPanelOverlays({ element, ancestors }) {
    const root = element.getRootNode();
    const { x, y, width, height } = getPanelRect(element);
    const step = CONFIG.OVERLAY_GRID;
    for (let pointY = y + 4; pointY < y + height; pointY += step) {
      for (let pointX = x + 4; pointX < x + width; pointX += step) {
        for (const item of root.elementsFromPoint(pointX, pointY)) {
          if (element.contains(item) || ancestors.has(item)) break;
          markCaptureElement(item, OVERLAY_ATTRIBUTE);
        }
      }
    }
  }

  function scrollPanelToStart(panel) {
    panel.element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    // Aşağıdan yukarı dizilen sohbetlerde (column-reverse) scrollTop başa doğru eksiye iner.
    panel.element.scrollTop = -1e9;
    panel.origin = panel.element.scrollTop;
    panel.reversed = panel.origin < 0;
    panel.knownHeight = panel.element.scrollHeight;
    const { width, height } = getPanelRect(panel.element);
    panel.size = { width, height };
  }

  // Üste eklenen eski içerik (ör. geçmiş mesajlar) scrollTop değerini kaydırır ama ekrandaki yer değişmez.
  function syncPanelPosition() {
    const { panel } = scrollState;
    if (!panel) return;
    const drift = panel.element.scrollTop - (panel.origin + scrollState.currentScrollY);
    const growth = panel.element.scrollHeight - panel.knownHeight;
    if (drift > 1 && growth >= drift - 2) {
      panel.origin += drift;
      panel.originalTop += drift;
    } else if (drift < -1) scrollState.currentScrollY += drift;
    panel.knownHeight = panel.element.scrollHeight;
  }

  function getScrollY() {
    const { panel } = scrollState;
    return panel ? panel.element.scrollTop - panel.origin : window.scrollY;
  }

  function setScrollY(value) {
    const { panel } = scrollState;
    if (!panel) return window.scrollTo(0, value);
    panel.element.scrollTop = panel.origin + value;
    // Tarayıcı konumu fiziksel piksele yuvarlar; sonraki kayma hesabı gerçekleşen değere dayanır.
    scrollState.currentScrollY = getScrollY();
  }

  // ========== SCROLL CAPTURE ==========
  function measureHeight() {
    const { panel } = scrollState;
    if (panel) {
      const end = panel.reversed ? 0 : panel.element.scrollHeight - panel.element.clientHeight;
      return end - panel.origin + scrollState.viewportHeight;
    }
    return Math.max(document.body.scrollHeight || 0, document.documentElement.scrollHeight || 0);
  }

  // Kaydırdıkça yüklenen içerik sayfayı uzatabilir veya kısaltabilir. Uzama heightLimit ile sınırlıdır.
  function updateTotalHeight() {
    const previous = scrollState.totalHeight;
    scrollState.totalHeight = Math.min(measureHeight(), scrollState.heightLimit);
    return scrollState.totalHeight > previous;
  }

  // Durdurulan bir yakalamanın gecikmeli adımları yeni yakalamaya karışmaz.
  function schedule(callback, delay) {
    const session = scrollState.session;
    setTimeout(() => { if (scrollState.isCapturing && scrollState.session === session) callback(); }, delay);
  }

  // Ekrandaki görseller inene kadar (en fazla IMAGE_TIMEOUT) bekler.
  function whenImagesReady(callback) {
    const pending = Array.from(document.images).filter(image => {
      if (image.complete) return false;
      const rect = image.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    });
    if (!pending.length) return callback();
    let remaining = pending.length;
    let finished = false;
    const finish = () => { if (!finished) { finished = true; schedule(callback, 0); } };
    const settle = () => { if (--remaining === 0) finish(); };
    pending.forEach(image => {
      image.addEventListener('load', settle, { once: true });
      image.addEventListener('error', settle, { once: true });
    });
    schedule(finish, CONFIG.IMAGE_TIMEOUT);
  }

  function startScrollCapture() {
    scrollState.isCapturing = true;
    scrollState.session++;
    scrollState.originalScrollY = window.scrollY;
    scrollState.originalScrollX = window.scrollX;
    scrollState.viewportHeight = window.innerHeight;
    scrollState.viewportWidth = window.innerWidth;
    scrollState.currentScrollY = 0;
    scrollState.captureIndex = 0;
    scrollState.panel = findPanel();

    // Sayfayı dondur
    freezePage();

    // En üste git
    if (scrollState.panel) {
      scrollPanelToStart(scrollState.panel);
      scrollState.viewportHeight = scrollState.panel.size.height;
      scrollState.viewportWidth = scrollState.panel.size.width;
    } else {
      window.scrollTo(0, 0);
    }

    // Measure after sticky elements return to their normal document positions.
    scrollState.totalHeight = measureHeight();
    scrollState.heightLimit = scrollState.totalHeight +
      Math.max(scrollState.totalHeight, CONFIG.MIN_GROWTH_VIEWPORTS * scrollState.viewportHeight);

    // İlk yakalama — sayfa stabilize olsun
    schedule(function() {
      whenImagesReady(() => {
        syncPanelPosition();
        updateTotalHeight();
        requestCapture(scrollState.totalHeight <= scrollState.viewportHeight);
      });
    }, CONFIG.FREEZE_DELAY);
  }

  function requestCapture(isLast) {
    if (!scrollState.isCapturing) return;
    const session = scrollState.session;
    scanAndMark();
    updateCaptureStyles();
    const { panel } = scrollState;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!scrollState.isCapturing || scrollState.session !== session) return;
      const numCaptures = Math.min(CONFIG.MAX_CAPTURES, Math.ceil(scrollState.totalHeight / scrollState.viewportHeight));
      sendCapture({
        action: 'captureViewport',
        scrollY: getScrollY(),
        ...(panel ? { clip: { ...getPanelRect(panel.element), ...panel.size } } : {}),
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

    syncPanelPosition();
    updateTotalHeight();
    const estimatedTotal = Math.ceil(scrollState.totalHeight / scrollState.viewportHeight);
    if (scrollState.captureIndex === 1 && estimatedTotal > CONFIG.MAX_CAPTURES) {
      sendCapture({ action: 'captureWarning', captureIndex: 1, estimatedTotal });
    }

    const previousScrollY = scrollState.currentScrollY;
    scrollState.currentScrollY += scrollState.viewportHeight;
    const maxScroll = Math.max(0, scrollState.totalHeight - scrollState.viewportHeight);
    const reachedEnd = scrollState.currentScrollY >= maxScroll;
    const reachedLimit = scrollState.captureIndex >= CONFIG.MAX_CAPTURES - 1;
    if (reachedLimit && !reachedEnd) {
      sendCapture({ action: 'maxCapturesReached', captureIndex: scrollState.captureIndex });
    }

    scrollState.currentScrollY = Math.min(scrollState.currentScrollY, maxScroll);
    setScrollY(scrollState.currentScrollY);
    schedule(function() {
      whenImagesReady(() => {
        syncPanelPosition();
        const hasGrown = updateTotalHeight();
        // Kaydırmaya direnen bir panelde aynı kareyi sınıra kadar tekrarlama.
        const isStuck = scrollState.panel && scrollState.currentScrollY <= previousScrollY;
        requestCapture(reachedLimit || isStuck || (reachedEnd && !hasGrown));
      });
    }, CONFIG.SCROLL_DELAY);
  }

  function restoreScroll() {
    scrollState.isCapturing = false;
    const { panel } = scrollState;
    scrollState.panel = null;
    unfreezePage();
    panel?.element.scrollTo({ top: panel.wasAtEnd && !panel.reversed ? panel.element.scrollHeight : panel.originalTop, behavior: 'instant' });
    window.scrollTo(scrollState.originalScrollX, scrollState.originalScrollY);
  }

  // ========== ALAN SEÇİMİ ==========
  const OVERLAY_Z_INDEX = 2147483646;
  const SHADE = 'rgba(9,48,39,.58)';
  const MARK = '#ffd84a';
  const INK = '#0c211b';
  const LABEL_STYLE = 'all:initial;position:absolute;padding:5px 10px 6px;border-radius:5px;background:' + MARK + ';color:' + INK + ';font:600 13px/1.3 "Segoe UI",sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;';
  var selSize = null, selHint = null;
  var selOverlay = null, selBox = null, selCanvas = null, selCtx = null;
  var selPath = [], selMode = 'rectangle', selStartX = 0, selStartY = 0, selActive = false;

  function startSelection(mode) {
    selMode = mode || 'rectangle';
    removeSelection();
    selOverlay = document.createElement('div');
    selOverlay.id = '__ss-overlay';
    selOverlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;z-index:' + OVERLAY_Z_INDEX + ';cursor:crosshair;background:' + SHADE + ';user-select:none;';
    const hint = document.createElement('div');
    hint.textContent = (selMode === 'rectangle' ? 'Alanı sürükleyerek seç' : 'Alanın çevresini çiz') + ', vazgeçmek için Esc';
    hint.style.cssText = LABEL_STYLE + 'top:20px;left:50%;transform:translateX(-50%);z-index:1;padding:8px 14px 9px;font-size:15px;';
    selOverlay.appendChild(hint);
    selHint = hint;
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      selOverlay.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
      hint.animate?.([{ transform: 'translate(-50%, -100%)' }, { transform: 'translate(-50%, 0)' }], { duration: 260, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    }
    if (selMode === 'rectangle') {
      selBox = document.createElement('div');
      selBox.id = '__ss-selection';
      selBox.style.cssText = 'position:fixed;outline:2px solid ' + MARK + ';box-shadow:0 0 0 4px ' + INK + ',0 0 0 200vmax ' + SHADE + ';display:none;z-index:' + (OVERLAY_Z_INDEX + 1) + ';pointer-events:none;box-sizing:border-box;';
      selSize = document.createElement('div');
      selBox.appendChild(selSize);
      document.body.appendChild(selBox);
      selOverlay.addEventListener('mousedown', onRectDown);
    } else {
      selCanvas = document.createElement('canvas');
      selCanvas.width = Math.round(window.innerWidth * (window.devicePixelRatio || 1));
      selCanvas.height = Math.round(window.innerHeight * (window.devicePixelRatio || 1));
      selCanvas.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;cursor:crosshair;';
      selCtx = selCanvas.getContext('2d');
      selPath = [];
      selCanvas.addEventListener('mousedown', onFreeDown);
      selOverlay.appendChild(selCanvas);
    }
    document.addEventListener('keydown', onEsc, true);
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
    selSize = selHint = null;
    document.removeEventListener('keydown', onEsc, true);
  }

  function onEsc(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); removeSelection(); sendCapture({ action: 'selectionCancelled' }); } }

  function showSize(width, height, top) {
    const dpr = window.devicePixelRatio || 1;
    selSize.textContent = Math.round(width * dpr) + ' × ' + Math.round(height * dpr) + ' px';
    selSize.style.cssText = LABEL_STYLE + 'left:-2px;' + (top > 44 ? 'bottom:calc(100% + 10px);' : 'top:8px;margin-left:10px;');
  }

  function onRectDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    selActive = true; selStartX = e.clientX; selStartY = e.clientY;
    // Karartma artık kutunun gölgesinden gelir; seçilen alanın içi olduğu gibi görünür.
    selOverlay.style.background = 'transparent';
    selHint.style.display = 'none';
    selBox.style.display = 'block'; selBox.style.left = e.clientX+'px'; selBox.style.top = e.clientY+'px'; selBox.style.width = '0'; selBox.style.height = '0';
    document.addEventListener('mousemove', onRectMove);
    document.addEventListener('mouseup', onRectUp);
  }
  function onRectMove(e) {
    if (!selActive) return;
    selBox.style.left = Math.min(e.clientX, selStartX)+'px'; selBox.style.top = Math.min(e.clientY, selStartY)+'px';
    selBox.style.width = Math.abs(e.clientX-selStartX)+'px'; selBox.style.height = Math.abs(e.clientY-selStartY)+'px';
    showSize(Math.abs(e.clientX-selStartX), Math.abs(e.clientY-selStartY), Math.min(e.clientY, selStartY));
  }
  function onRectUp(e) {
    selActive = false; document.removeEventListener('mousemove', onRectMove); document.removeEventListener('mouseup', onRectUp);
    var x=Math.min(e.clientX,selStartX), y=Math.min(e.clientY,selStartY), w=Math.abs(e.clientX-selStartX), h=Math.abs(e.clientY-selStartY);
    removeSelection();
    if (w<5||h<5) { sendCapture({ action: 'selectionCancelled' }); return; }
    const expected = jobId;
    setTimeout(function() { if (jobId !== expected) return; sendCapture({ action:'areaSelected', bounds:{x:x,y:y,width:w,height:h}, path:null, devicePixelRatio:window.devicePixelRatio||1 }); }, 150);
  }

  function drawFreeform() {
    const dpr = window.devicePixelRatio || 1;
    const path = new Path2D();
    selPath.forEach(point => path.lineTo(point.x, point.y));
    selCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    selCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    selCtx.fillStyle = SHADE;
    selCtx.fillRect(0, 0, window.innerWidth, window.innerHeight);
    selCtx.globalCompositeOperation = 'destination-out';
    selCtx.fillStyle = '#000';
    selCtx.fill(path);
    selCtx.globalCompositeOperation = 'source-over';
    selCtx.lineCap = selCtx.lineJoin = 'round';
    for (const [color, width] of [[INK, 6], [MARK, 3]]) {
      selCtx.strokeStyle = color;
      selCtx.lineWidth = width;
      selCtx.stroke(path);
    }
  }

  function onFreeDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    selActive = true; selPath = [{x:e.clientX,y:e.clientY}];
    selOverlay.style.background = 'transparent';
    selHint.style.display = 'none';
    drawFreeform();
    document.addEventListener('mousemove', onFreeMove); document.addEventListener('mouseup', onFreeUp);
  }
  function onFreeMove(e) { if (!selActive || selPath.length >= MAX_PATH_POINTS) return; selPath.push({x:e.clientX,y:e.clientY}); drawFreeform(); }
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
  chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
    if (sender?.id !== chrome.runtime.id || sender.tab || !msg) return;
    if (msg.action === 'measurePage') { sendResponse(measurePage()); return; }
    if (typeof msg.jobId !== 'string') return;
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

'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const panel = document.querySelector('.panel');
  const elements = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
  const commands = Array.from(document.querySelectorAll('.command'));
  const settings = Array.from(document.querySelectorAll('input'));
  const formatKeys = { png: 'formatPng', jpeg: 'formatJpeg', pdf: 'formatPdf' };
  const checkboxKeys = [...Object.values(formatKeys), 'openEditor'];
  const savedKeys = [...checkboxKeys, 'downloadMerged', 'downloadIndividual', 'selectionMode'];
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const stage = createStage(elements.stage, { reducedMotion });
  const marker = createMarker();
  let page = null;
  let canCapture = true;
  let isBusy = false;
  let isStopping = false;
  let statusRevision = 0;
  let hasChangedSettings = false;
  let downloadId = null;
  let previewEpoch = 0;
  function invalidatePreview() { previewEpoch++; }
  globalThis.chrome?.tabs?.onActivated?.addListener(invalidatePreview);
  globalThis.chrome?.tabs?.onUpdated?.addListener((id, changes) => { if (changes.status === 'loading' || changes.url) invalidatePreview(); });
  globalThis.chrome?.windows?.onFocusChanged?.addListener(invalidatePreview);


  function getMessage(key) {
    return chrome.i18n.getMessage(key) || key;
  }

  function setStatus(state, message = '') {
    panel.dataset.state = state;
    elements.statusText.textContent = message;
    elements.measure.hidden = Boolean(message);
  }

  function showWarning(message = '') {
    elements.warningText.textContent = message;
  }

  function showView(name) {
    for (const view of ['setup', 'progress', 'result']) elements[view].hidden = view !== name;
  }

  function setBusy(busy) {
    isBusy = busy;
    commands.forEach(button => { button.disabled = busy || !canCapture; });
    settings.forEach(input => { input.disabled = busy; });
  }

  // ========== KOMUTLAR ==========
  function createMarker() {
    const element = document.createElement('div');
    element.className = 'marker';
    element.setAttribute('aria-hidden', 'true');
    for (const button of commands) {
      const row = document.createElement('div');
      row.className = 'command';
      row.append(...Array.from(button.childNodes, node => node.cloneNode(true)));
      element.append(row);
    }
    elements.commands.append(element);
    return element;
  }

  // Fareyle gezinirken kayar; klavyeyle gezinirken beklemeden yer değiştirir.
  function highlight(button, { instant = false } = {}) {
    const index = commands.indexOf(button);
    marker.classList.toggle('is-instant', instant);
    marker.style.setProperty('--focus-row', index);
    marker.style.clipPath = `inset(calc(var(--row) * ${index}) 0 calc(var(--row) * ${commands.length - 1 - index}) 0 round 0 7px 7px 0)`;
    stage.setMode(button.dataset.mode, { instant });
    updateMeasure();
  }

  function getHighlighted() {
    return commands.find(button => button.dataset.mode === stage.mode) || commands[0];
  }

  function updateMeasure() {
    if (!page) return;
    const { mode } = stage;
    const format = value => Math.round(value * page.dpr).toLocaleString('tr-TR');
    if (mode === 'full') elements.measure.textContent = `Çıktı ${format(page.width)} × ${format(page.height)} px`;
    else if (mode === 'visible') elements.measure.textContent = `Çıktı ${format(page.width)} × ${format(page.viewportHeight)} px`;
    else elements.measure.textContent = mode === 'rectangle' ? 'Alanı sayfanın üstünde sürükleyeceksin' : 'Alanın çevresini sayfada çizeceksin';
  }

  // ========== AYARLAR ==========
  function getFormats() {
    return Object.keys(formatKeys).filter(format => elements[formatKeys[format]].checked);
  }

  function getLayout() {
    const { value } = document.querySelector('input[name="layout"]:checked');
    return { downloadMerged: value !== 'individual', downloadIndividual: value !== 'merged' };
  }

  function saveSettings(extra = {}) {
    if (!globalThis.chrome?.runtime?.id) return;
    const values = Object.fromEntries(checkboxKeys.map(key => [key, elements[key].checked]));
    chrome.storage.local.set({ ...values, ...getLayout(), ...extra }, () => {
      if (chrome.runtime.lastError) showWarning('Ayarlar kaydedilemedi, bu seferlik kullanılacak.');
    });
  }

  function handleSettingChange(event) {
    hasChangedSettings = true;
    showWarning();
    if (!getFormats().length) {
      event.target.checked = true;
      showWarning('En az bir dosya türü seçili kalmalı.');
    }
    saveSettings();
  }

  // ========== YAKALAMA ==========
  function updateProgress(message) {
    const percent = Math.round(Math.min(100, Math.max(0, Number(message.progress) || 0)));
    const current = Number.isFinite(message.captureIndex) ? message.captureIndex + 1 : 0;
    elements.progressBar.setAttribute('aria-valuenow', String(percent));
    elements.progressCount.textContent = String(current);
    elements.progressTotal.textContent = message.totalCaptures ? `/ ${message.totalCaptures} ekran` : 'ekran';
    if (!isStopping) elements.progressNote.textContent = current ? 'Ekranlar tek şeritte birleşiyor' : 'Sayfa hazırlanıyor';
  }

  async function addFrames(frames) {
    for (const frame of frames.slice(0, 50)) {
      try {
        if (!frame || typeof frame.image !== 'string' || !frame.image.startsWith('data:image/jpeg;base64,') ||
            frame.image.length > 1024 * 1024) continue;
        const bitmap = await createImageBitmap(await (await fetch(frame.image)).blob());
        if (bitmap.width > 400 || bitmap.height > 1200) { bitmap.close(); continue; }
        stage.addFrame({ ...frame, bitmap });
      } catch (_) { /* Önizleme karesi açılamazsa yakalama etkilenmez. */ }
    }
  }

  function finishCapture(state, message) {
    isStopping = false;
    setBusy(false);
    elements.btnStop.disabled = false;
    showView('setup');
    setStatus(state, message);
  }

  function showResult(message) {
    finishCapture('complete');
    showView('result');
    elements.resultTitle.textContent = message.openedEditor ? 'Düzenleyicide açıldı' : 'Kaydedildi';
    const { width, height, files } = message.output || {};
    elements.resultDetail.textContent = [
      width && `${width.toLocaleString('tr-TR')} × ${height.toLocaleString('tr-TR')} px`,
      files?.join(', ')
    ].filter(Boolean).join('\n') || message.message || getMessage('statusComplete');
    downloadId = message.output?.downloadId ?? null;
    elements.btnShow.hidden = downloadId === null;
    setStatus('complete');
    elements.measure.hidden = true;
    stage.finish();
    elements.resultTitle.focus({ preventScroll: true });
  }

  function handleMessage(message, { isInitial = false } = {}) {
    const { action, status } = message;
    if (!['captureProgress', 'captureComplete', 'captureError', 'captureWarning', 'selectionCancelled'].includes(action)) return;
    statusRevision++;
    if (action === 'captureWarning') return showWarning(message.message);
    if (action === 'captureComplete') {
      if (message.warning) showWarning(message.warning);
      // Panel sonradan açıldıysa yeni yakalamanın önüne geçme; sonucu yalnızca bildir.
      if (isInitial) return finishCapture('complete', message.message || getMessage('statusComplete'));
      return showResult(message);
    }
    if (action === 'captureError') return finishCapture('error', message.error || getMessage('errorCapture'));
    if (action === 'selectionCancelled') return finishCapture('ready');

    setBusy(true);
    if (message.frames || message.frame) addFrames(message.frames || [message.frame]);
    if (status === 'selecting') {
      showView('setup');
      return setStatus('selecting', 'Sayfada bir alan seç.');
    }
    if (status === 'processing') {
      elements.btnStop.disabled = true;
      elements.measure.hidden = true;
      elements.progressNote.textContent = message.message || getMessage('statusProcessing');
      panel.dataset.state = 'processing';
      return;
    }
    showView('progress');
    elements.btnStop.disabled = isStopping;
    if (isStopping) return;
    setStatus('capturing');
    elements.measure.hidden = true;
    updateProgress(message);
  }

  async function startCapture(button) {
    const { mode } = button.dataset;
    const isArea = mode === 'rectangle' || mode === 'freeform';
    const action = isArea ? 'captureArea' : mode === 'full' ? 'captureFullPage' : 'captureVisible';
    statusRevision++;
    showWarning();
    isStopping = false;
    setBusy(true);
    if (isArea) saveSettings({ selectionMode: mode });
    if (mode === 'full') {
      showView('progress');
      elements.btnStop.disabled = false;
      setStatus('capturing');
      elements.measure.hidden = true;
      updateProgress({ progress: 0 });
    } else {
      setStatus('capturing', getMessage('statusCapturing'));
    }
    try {
      const response = await chrome.runtime.sendMessage({
        action,
        formats: getFormats(),
        openEditor: elements.openEditor.checked,
        ...(mode === 'full' ? getLayout() : {}),
        ...(isArea ? { mode } : {})
      });
      if (response?.success === false) throw new Error(response.error);
      if (isArea) window.close();
    } catch (error) {
      finishCapture('error', error.message || getMessage('errorCapture'));
    }
  }

  async function stopCapture() {
    isStopping = true;
    elements.btnStop.disabled = true;
    elements.progressNote.textContent = 'Yakalanan ekranlar kaydediliyor';
    setStatus('stopping');
    try {
      await chrome.runtime.sendMessage({ action: 'stopCapture' });
    } catch (error) {
      isStopping = false;
      elements.btnStop.disabled = false;
      setStatus('capturing');
      showWarning('Durdurma isteği iletilemedi. Tekrar dene.');
    }
  }

  // ========== ÖNİZLEME ==========
  function block(message) {
    canCapture = false;
    setBusy(isBusy);
    elements.stageNote.textContent = message;
    elements.stageNote.hidden = false;
  }

  async function loadPreview() {
    const epoch = ++previewEpoch;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    const validTarget = async () => {
      const win = await chrome.windows.get(tab.windowId);
      const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
      return !isBusy && epoch === previewEpoch && win.focused && active?.id === tab.id && active.windowId === tab.windowId;
    };
    let image;
    try {
      if (!await validTarget()) throw new Error('tab changed');
      try { elements.pageName.textContent = new URL(tab.url).hostname.replace(/^www\./, ''); } catch (_) {}
      const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 });
      if (!await validTarget() || typeof url !== 'string' || !url.startsWith('data:image/jpeg;base64,') ||
          url.length > 24 * 1024 * 1024) throw new Error('invalid preview');
      image = await createImageBitmap(await (await fetch(url)).blob());
      if (image.width * image.height > 24_000_000 || image.width > 32767 || image.height > 32767)
        throw new Error('preview too large');
      let measured;
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/content.js'] });
        measured = await chrome.tabs.sendMessage(tab.id, { action: 'measurePage' }, { frameId: 0 });
      } catch (_) {}
      if (!await validTarget()) throw new Error('tab changed');
      if (!measured) {
        const dpr = window.devicePixelRatio || 1;
        measured = { width: image.width / dpr, height: image.height / dpr, viewportHeight: image.height / dpr, scrollY: 0, dpr };
      }
      if (!Number.isFinite(measured.dpr) || measured.dpr <= 0 || measured.dpr > 8 ||
          ![measured.width, measured.height, measured.viewportHeight].every(n => Number.isFinite(n) && n > 0 && n <= 1e9) ||
          !Number.isFinite(measured.scrollY)) throw new Error('invalid measurements');
      if (measured.clip) {
        const { x, y, width, height } = measured.clip;
        const [sx, sy, sw, sh] = [x, y, width, height].map(value => Math.round(value * measured.dpr));
        if (![sx, sy, sw, sh].every(Number.isFinite) || sx < 0 || sy < 0 || sw < 1 || sh < 1 ||
            sx + sw > image.width + 1 || sy + sh > image.height + 1) throw new Error('invalid clip');
        const original = image;
        image = await createImageBitmap(original, sx, sy, sw, sh);
        original.close();
      }
      if (!await validTarget()) throw new Error('tab changed');
      page = measured;
      stage.setPage(page, image);
      image = null;
      updateMeasure();
    } catch (_) {
      if (!isBusy && epoch === previewEpoch) block('Chrome bu sayfan\u0131n g\u00f6r\u00fcnt\u00fcs\u00fcn\u00fc almaya izin vermiyor. Eklentiyi normal bir web sitesinde a\u00e7.');
    } finally {
      image?.close();
    }
  }

  // ========== BAŞLANGIÇ ==========
  document.querySelectorAll('[data-i18n]').forEach(element => {
    const text = globalThis.chrome?.i18n?.getMessage(element.dataset.i18n);
    if (text) element.textContent = text;
  });

  commands.forEach(button => {
    button.addEventListener('pointerenter', () => {
      if (button.disabled) return;
      // Enter her zaman sarı satırı çalıştırsın: fare başka satıra geçince eski klavye odağı bırakılır.
      if (commands.includes(document.activeElement) && document.activeElement !== button) document.activeElement.blur();
      highlight(button);
    });
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) highlight(button, { instant: true }); });
    button.addEventListener('pointerdown', () => marker.classList.add('is-pressed'));
    button.addEventListener('click', () => startCapture(button));
  });
  document.addEventListener('pointerup', () => marker.classList.remove('is-pressed'));
  elements.commands.addEventListener('keydown', event => {
    const offset = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!offset) return;
    event.preventDefault();
    commands[(commands.indexOf(document.activeElement) + offset + commands.length) % commands.length].focus();
  });
  settings.forEach(input => input.addEventListener('change', handleSettingChange));
  elements.btnStop.addEventListener('click', stopCapture);
  elements.btnShow.addEventListener('click', () => chrome.downloads.show(downloadId));
  elements.btnAgain.addEventListener('click', () => {
    showView('setup');
    showWarning();
    setStatus('ready');
    updateMeasure();
    stage.setMode('full');
    highlight(commands[0], { instant: true });
    commands[0].focus();
  });

  if (!globalThis.chrome?.runtime?.id) {
    canCapture = false;
    setBusy(false);
    return setStatus('preview', 'Yakalamak için Chrome uzantısı olarak aç.');
  }

  // Kullanıcı kısayolları Chrome'da değiştirebilir; panel her zaman geçerli olanı gösterir.
  chrome.commands.getAll(list => {
    for (const { name, shortcut } of list) {
      if (!shortcut) continue;
      const label = shortcut.replace('ÜstKrktr', 'Shift');
      commands.forEach((button, index) => {
        // Alan kısayolu son kullanılan seçim biçimini açar; panelde ilk alan komutunda gösterilir.
        if (button.dataset.command !== name || button.dataset.mode === 'freeform') return;
        button.setAttribute('aria-keyshortcuts', label);
        marker.children[index].querySelector('kbd').textContent = label;
      });
    }
  });

  chrome.storage.local.get(savedKeys, data => {
    if (chrome.runtime.lastError) return showWarning('Kayıtlı ayarlar okunamadı, varsayılanlar kullanılıyor.');
    if (isBusy || hasChangedSettings) return;
    checkboxKeys.forEach(key => { if (typeof data[key] === 'boolean') elements[key].checked = data[key]; });
    if (!getFormats().length) elements.formatPng.checked = true;
    const layout = data.downloadIndividual === true ? (data.downloadMerged === false ? 'individual' : 'both') : 'merged';
    document.querySelector(`input[name="layout"][value="${layout}"]`).checked = true;
  });

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender?.id === chrome.runtime.id && !sender.tab &&
        (!sender.url || sender.url === chrome.runtime.getURL('background/service_worker.js'))) handleMessage(message);
  });
  const initialRevision = statusRevision;
  chrome.runtime.sendMessage({ action: 'getCaptureState' }).then(snapshot => {
    if (snapshot?.action && statusRevision === initialRevision) handleMessage(snapshot, { isInitial: true });
  }).catch(() => {}).then(() => {
    // Süren yakalamanın saniyelik çekim hakkını önizleme için harcama.
    if (!isBusy) return loadPreview();
  }).catch(() => {});

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !isBusy) window.close();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!isBusy && canCapture) getHighlighted().click();
    }
  });
}, { once: true });

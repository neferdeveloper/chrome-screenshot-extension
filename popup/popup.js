'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const panel = document.querySelector('.panel');
  const elements = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
  const settings = Array.from(document.querySelectorAll('input'));
  const checkboxKeys = ['formatPng', 'formatPdf', 'downloadMerged', 'downloadIndividual'];
  let isBusy = false;
  let isStopping = false;
  let statusRevision = 0;
  let hasChangedSettings = false;

  function getMessage(key) {
    return chrome.i18n.getMessage(key) || key;
  }

  function setStatus(state, message) {
    panel.dataset.state = state;
    elements.statusText.textContent = message;
  }

  function setBusy(busy) {
    isBusy = busy;
    elements.btnFullPage.disabled = busy;
    elements.btnAreaSelect.disabled = busy;
    settings.forEach(input => { input.disabled = busy; });
  }

  function showWarning(message = '') {
    elements.warningMessage.hidden = !message;
    elements.warningText.textContent = message;
  }

  function getSelectionMode() {
    return document.querySelector('input[name="selectionMode"]:checked').value;
  }

  function normalizeSettings() {
    if (!elements.formatPng.checked && !elements.formatPdf.checked) elements.formatPng.checked = true;
    if (!elements.downloadMerged.checked && !elements.downloadIndividual.checked) elements.downloadMerged.checked = true;
    elements.exportSummary.textContent = getFormats().join(' + ').toUpperCase();
  }

  function getFormats() {
    return ['png', 'pdf'].filter(format => elements[`format${format === 'png' ? 'Png' : 'Pdf'}`].checked);
  }

  function saveSettings() {
    if (!globalThis.chrome?.runtime?.id) return;
    const values = Object.fromEntries(checkboxKeys.map(key => [key, elements[key].checked]));
    chrome.storage.local.set({ ...values, selectionMode: getSelectionMode() }, () => {
      if (chrome.runtime.lastError) showWarning('Ayarlar kaydedilemedi. Seçimlerin bu oturumda kullanılacak.');
    });
  }

  function handleSettingChange(event) {
    hasChangedSettings = true;
    const changed = event.target;
    const group = changed.id.startsWith('format') ? ['formatPng', 'formatPdf'] : ['downloadMerged', 'downloadIndividual'];
    if (changed.type === 'checkbox' && !group.some(key => elements[key].checked)) {
      changed.checked = true;
      showWarning('En az bir dosya biçimi ve bir indirme seçeneği seçili kalmalı.');
    } else {
      showWarning();
    }
    normalizeSettings();
    saveSettings();
  }

  function updateProgress(message) {
    const percent = Math.round(Math.min(100, Math.max(0, Number(message.progress) || 0)));
    const current = Number.isFinite(message.captureIndex) ? message.captureIndex + 1 : 0;
    elements.progressFill.style.width = `${percent}%`;
    elements.progressBar.setAttribute('aria-valuenow', String(percent));
    elements.progressValue.textContent = `%${percent}`;
    elements.captureInfoText.textContent = current && message.totalCaptures
      ? `${current} / ${message.totalCaptures} bölüm yakalandı`
      : 'Yakalama başlatılıyor…';
  }

  function finishCapture(state, message) {
    isStopping = false;
    setBusy(false);
    elements.captureControl.hidden = true;
    elements.btnStop.disabled = false;
    setStatus(state, message);
  }

  function handleMessage(message) {
    const { action, status } = message;
    if (!['captureProgress', 'captureComplete', 'captureError', 'captureWarning', 'selectionCancelled'].includes(action)) return;
    statusRevision++;
    if (action === 'captureWarning') return showWarning(message.message);
    if (action === 'captureComplete') {
      if (message.warning) showWarning(message.warning);
      return finishCapture('complete', getMessage('statusComplete'));
    }
    if (action === 'captureError') return finishCapture('error', message.error || getMessage('errorCapture'));
    if (action === 'selectionCancelled') return finishCapture('ready', getMessage('statusReady'));
    setBusy(true);
    elements.captureControl.hidden = status === 'processing' || status === 'selecting';
    elements.btnStop.disabled = status !== 'capturing' || isStopping;
    if (isStopping && status === 'capturing') return;
    setStatus(status, message.message || (status === 'selecting' ? 'Sayfada bir alan seç.' : getMessage(status === 'processing' ? 'statusProcessing' : 'statusCapturing')));
    updateProgress(message);
  }

  async function startCapture(action) {
    statusRevision++;
    normalizeSettings();
    showWarning();
    isStopping = false;
    setBusy(true);
    elements.captureControl.hidden = action === 'captureArea';
    elements.btnStop.disabled = false;
    setStatus('capturing', getMessage('statusCapturing'));
    updateProgress({ progress: 0 });
    try {
      const response = await chrome.runtime.sendMessage({
        action,
        formats: getFormats(),
        downloadMerged: action === 'captureArea' || elements.downloadMerged.checked,
        downloadIndividual: action !== 'captureArea' && elements.downloadIndividual.checked,
        ...(action === 'captureArea' ? { mode: getSelectionMode() } : {})
      });
      if (response?.success === false) throw new Error(response.error);
      if (action === 'captureArea') window.close();
    } catch (error) {
      finishCapture('error', error.message || getMessage('errorCapture'));
    }
  }

  async function stopCapture() {
    isStopping = true;
    elements.btnStop.disabled = true;
    elements.captureInfoText.textContent = 'Yakalanan bölümler kaydediliyor…';
    setStatus('stopping', 'Durduruluyor…');
    try {
      await chrome.runtime.sendMessage({ action: 'stopCapture' });
    } catch (error) {
      isStopping = false;
      elements.btnStop.disabled = false;
      setStatus('capturing', getMessage('statusCapturing'));
      showWarning('Durdurma isteği iletilemedi. Tekrar deneyebilirsin.');
    }
  }

  if (!globalThis.chrome?.runtime?.id) {
    elements.btnFullPage.disabled = true;
    elements.btnAreaSelect.disabled = true;
    settings.forEach(input => input.addEventListener('change', handleSettingChange));
    setStatus('preview', 'Yakalamak için Chrome uzantısı olarak aç.');
    return;
  }

  document.querySelectorAll('[data-i18n]').forEach(element => {
    const text = chrome.i18n.getMessage(element.dataset.i18n);
    if (text) element.textContent = text;
  });

  chrome.storage.local.get([...checkboxKeys, 'selectionMode'], data => {
    if (chrome.runtime.lastError) return showWarning('Kayıtlı ayarlar okunamadı. Varsayılan seçimler kullanılıyor.');
    if (isBusy || hasChangedSettings) return;
    checkboxKeys.forEach(key => {
      if (typeof data[key] === 'boolean') elements[key].checked = data[key];
    });
    if (['rectangle', 'freeform'].includes(data.selectionMode)) {
      document.querySelector(`input[name="selectionMode"][value="${data.selectionMode}"]`).checked = true;
    }
    normalizeSettings();
  });

  settings.forEach(input => input.addEventListener('change', handleSettingChange));
  elements.btnFullPage.addEventListener('click', () => startCapture('captureFullPage'));
  elements.btnAreaSelect.addEventListener('click', () => startCapture('captureArea'));
  elements.btnStop.addEventListener('click', stopCapture);
  chrome.runtime.onMessage.addListener(handleMessage);
  const initialRevision = statusRevision;
  chrome.runtime.sendMessage({ action: 'getCaptureState' }).then(snapshot => {
    if (snapshot?.action && statusRevision === initialRevision) handleMessage(snapshot);
  }).catch(() => {});

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !isBusy) window.close();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!isBusy) elements.btnFullPage.click();
    }
  });
}, { once: true });

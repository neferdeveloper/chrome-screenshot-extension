const fs = require('fs');
const path = require('path');
const messages = require('../_locales/tr/messages.json');
const html = fs.readFileSync(path.join(__dirname, 'popup.html'), 'utf8');
let receiveMessage;
let savedSettings;
let sendMessage;
let eventSpy;

const element = id => document.getElementById(id);
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

beforeEach(() => {
  jest.resetModules();
  eventSpy = jest.spyOn(document, 'addEventListener');
  document.documentElement.innerHTML = html.replace(/<script[^>]*><\/script>/g, '');
  savedSettings = {};
  sendMessage = jest.fn().mockResolvedValue({ success: true });
  global.chrome = {
    i18n: { getMessage: key => messages[key]?.message || '' },
    runtime: {
      id: 'test-extension', sendMessage,
      onMessage: { addListener: handler => { receiveMessage = handler; } }
    },
    storage: { local: {
      get: jest.fn((keys, callback) => callback(savedSettings)),
      set: jest.fn((values, callback) => callback())
    } }
  };
  window.close = jest.fn();
  require('./popup');
  document.dispatchEvent(new Event('DOMContentLoaded'));
});

afterEach(() => {
  eventSpy.mock.calls.forEach(([type, listener]) => document.removeEventListener(type, listener));
  eventSpy.mockRestore();
  delete global.chrome;
});

test('localization preserves the button icons and help text', () => {
  expect(element('btnFullPage').querySelectorAll('svg')).toHaveLength(2);
  expect(element('fullPageHint').textContent).toContain('birleştir');
  expect(element('statusText').textContent).toBe(messages.statusReady.message);
});

test('full-page capture sends current export preferences and locks controls', () => {
  element('formatPdf').click();
  element('downloadIndividual').click();
  element('btnFullPage').click();
  expect(sendMessage).toHaveBeenLastCalledWith({
    action: 'captureFullPage', formats: ['png', 'pdf'], downloadMerged: true, downloadIndividual: true
  });
  expect(element('btnAreaSelect').disabled).toBe(true);
  expect(element('formatPdf').disabled).toBe(true);
  expect(element('captureControl').hidden).toBe(false);
});

test.each(['formatPng', 'downloadMerged'])('last option %s cannot be deselected', id => {
  element(id).click();
  expect(element(id).checked).toBe(true);
  expect(element('warningMessage').hidden).toBe(false);
});

test('preferences save selected mode and both formats', () => {
  element('formatPdf').click();
  document.querySelector('[value="freeform"]').click();
  expect(chrome.storage.local.set).toHaveBeenLastCalledWith({
    formatPng: true, formatPdf: true, downloadMerged: true, downloadIndividual: false, selectionMode: 'freeform'
  }, expect.any(Function));
  expect(element('exportSummary').textContent).toBe('PNG + PDF');
});

test('area capture exports the selected region even when full-page preferences are ZIP only', async () => {
  element('downloadIndividual').click();
  element('downloadMerged').click();
  document.querySelector('[value="freeform"]').click();
  element('btnAreaSelect').click();
  await flush();
  expect(sendMessage).toHaveBeenLastCalledWith({
    action: 'captureArea', mode: 'freeform', formats: ['png'], downloadMerged: true, downloadIndividual: false
  });
  expect(window.close).toHaveBeenCalledTimes(1);
});

test('failed area startup keeps the panel open and exposes the error', async () => {
  sendMessage.mockResolvedValueOnce({ success: false, error: 'Bu sayfada çalışmaz' });
  element('btnAreaSelect').click();
  await flush();
  expect(window.close).not.toHaveBeenCalled();
  expect(element('statusText').textContent).toBe('Bu sayfada çalışmaz');
  expect(element('btnAreaSelect').disabled).toBe(false);
});

test('transport failure restores controls instead of leaving capture stuck', async () => {
  sendMessage.mockRejectedValueOnce(new Error('Bağlantı kesildi'));
  element('btnFullPage').click();
  await flush();
  expect(element('btnFullPage').disabled).toBe(false);
  expect(document.querySelector('.panel').dataset.state).toBe('error');
  expect(element('captureControl').hidden).toBe(true);
});

test('background progress restores the busy state and bounds its accessible value', () => {
  receiveMessage({ action: 'captureProgress', status: 'capturing', progress: 140, captureIndex: 2, totalCaptures: 3 });
  expect(element('progressBar').getAttribute('aria-valuenow')).toBe('100');
  expect(element('captureInfoText').textContent).toBe('3 / 3 bölüm yakalandı');
  expect(element('btnFullPage').disabled).toBe(true);
});

test('processing hides the stop control and completion restores all controls', () => {
  receiveMessage({ action: 'captureProgress', status: 'processing' });
  expect(element('captureControl').hidden).toBe(true);
  expect(element('btnFullPage').disabled).toBe(true);
  receiveMessage({ action: 'captureComplete' });
  expect(element('formatPng').disabled).toBe(false);
  expect(element('statusText').textContent).toBe(messages.statusComplete.message);
});

test('an error remains visible while another capture starts without stale status timers', () => {
  receiveMessage({ action: 'captureError', error: 'İndirme başarısız' });
  expect(element('statusText').textContent).toBe('İndirme başarısız');
  element('btnFullPage').click();
  expect(element('statusText').textContent).toBe(messages.statusCapturing.message);
});

test('stop stays disabled when an in-flight progress message arrives', () => {
  element('btnFullPage').click();
  element('btnStop').click();
  receiveMessage({ action: 'captureProgress', status: 'capturing', progress: 50 });
  expect(element('btnStop').disabled).toBe(true);
  expect(document.querySelector('.panel').dataset.state).toBe('stopping');
});

test('a stale initial snapshot does not replace a new capture', async () => {
  await flush();
  element('btnFullPage').click();
  expect(element('btnFullPage').disabled).toBe(true);
  expect(document.querySelector('.panel').dataset.state).toBe('capturing');
});

test('keyboard shortcut sends one capture request', () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
  const captures = sendMessage.mock.calls.filter(([message]) => message.action === 'captureFullPage');
  expect(captures).toHaveLength(1);
});

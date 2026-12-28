const fs = require('fs');
const path = require('path');
const messages = require('../_locales/tr/messages.json');
const html = fs.readFileSync(path.join(__dirname, 'popup.html'), 'utf8');
let receiveMessage;
let savedSettings;
let snapshot;
let sendMessage;
let stage;
let eventSpy;

const element = id => document.getElementById(id);
const panelState = () => document.querySelector('.panel').dataset.state;
const flush = async () => { for (let index = 0; index < 30; index++) await Promise.resolve(); };
const hover = id => element(id).dispatchEvent(new Event('pointerenter'));
const measured = { width: 1000, height: 5000, viewportHeight: 800, scrollY: 0, dpr: 2 };

async function openPanel() {
  jest.resetModules();
  document.documentElement.innerHTML = html.replace(/<script[^>]*><\/script>/g, '');
  require('./popup');
  document.dispatchEvent(new Event('DOMContentLoaded'));
  await flush();
}

beforeEach(() => {
  eventSpy = jest.spyOn(document, 'addEventListener');
  savedSettings = {};
  snapshot = null;
  stage = { mode: 'full', setMode: jest.fn(mode => { stage.mode = mode; }), setPage: jest.fn(), addFrame: jest.fn(), finish: jest.fn() };
  global.createStage = jest.fn(() => stage);
  global.fetch = jest.fn().mockImplementation(async url => ({ blob: async () => url === 'data:image/jpeg;base64,' ? 'blob' : 'preview' }));
  global.createImageBitmap = jest.fn().mockImplementation(async source => source === 'preview' ? { width: 400, height: 320, close: jest.fn() } : { width: 2000, height: 1600, close: jest.fn() });
  sendMessage = jest.fn(async message => (message.action === 'getCaptureState' ? snapshot : { success: true }));
  global.chrome = {
    i18n: { getMessage: key => messages[key]?.message || '' },
    commands: { getAll: callback => callback([{ name: 'capture-visible', shortcut: 'Alt+ÜstKrktr+G' }, { name: 'capture-area', shortcut: '' }]) },
    runtime: { id: 'test-extension', sendMessage, getURL: file => 'chrome-extension://test-extension/' + file, onMessage: { addListener: handler => { receiveMessage = message => handler(message, { id: 'test-extension' }); } } },
    storage: { local: { get: jest.fn((keys, callback) => callback(savedSettings)), set: jest.fn((values, callback) => callback()) } },
    tabs: {
      query: jest.fn().mockResolvedValue([{ id: 7, windowId: 3, url: 'https://www.example.com/a' }]),
      captureVisibleTab: jest.fn().mockResolvedValue('data:image/jpeg;base64,'),
      sendMessage: jest.fn().mockResolvedValue(measured)
    },
    windows: { get: jest.fn().mockResolvedValue({ focused: true }) },
    scripting: { executeScript: jest.fn().mockResolvedValue([]) },
    downloads: { show: jest.fn() }
  };
  window.close = jest.fn();
});

afterEach(() => {
  eventSpy.mock.calls.forEach(([type, listener]) => document.removeEventListener(type, listener));
  eventSpy.mockRestore();
  delete global.chrome;
  delete global.createStage;
});

test('the panel shows the real page, its host and the output size', async () => {
  await openPanel();
  expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledWith(3, expect.objectContaining({ format: 'jpeg' }));
  expect(stage.setPage).toHaveBeenCalledWith(measured, expect.anything());
  expect(element('pageName').textContent).toBe('example.com');
  expect(element('measure').textContent).toBe('Çıktı 2.000 × 10.000 px');
});

test('hovering a command previews what it will capture', async () => {
  await openPanel();
  hover('btnVisible');
  expect(stage.setMode).toHaveBeenLastCalledWith('visible', { instant: false });
  expect(element('measure').textContent).toBe('Çıktı 2.000 × 1.600 px');
  hover('btnRectangle');
  expect(element('measure').textContent).toContain('sürükleyeceksin');
});

test('pages Chrome protects are explained before anything is clicked', async () => {
  chrome.tabs.captureVisibleTab.mockRejectedValue(new Error('Cannot access a chrome:// URL'));
  await openPanel();
  expect(element('stageNote').hidden).toBe(false);
  expect(element('btnFullPage').disabled).toBe(true);
});

test('a page that cannot be measured still gets a preview', async () => {
  chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents'));
  await openPanel();
  expect(stage.setPage).toHaveBeenCalledWith(expect.objectContaining({ width: 2000, height: 1600, scrollY: 0 }), expect.anything());
  expect(element('btnVisible').disabled).toBe(false);
});

test('a scrolling panel inside the page is cropped out of the preview', async () => {
  chrome.tabs.sendMessage.mockResolvedValue({ ...measured, clip: { x: 10, y: 20, width: 300, height: 200 } });
  await openPanel();
  expect(createImageBitmap).toHaveBeenLastCalledWith(expect.anything(), 20, 40, 600, 400);
});

test('full-page capture sends the current export preferences and locks controls', async () => {
  await openPanel();
  element('formatPdf').click();
  document.querySelector('[value="both"]').click();
  element('btnFullPage').click();
  expect(sendMessage).toHaveBeenLastCalledWith({
    action: 'captureFullPage', formats: ['png', 'pdf'], openEditor: false, downloadMerged: true, downloadIndividual: true
  });
  expect(element('btnVisible').disabled).toBe(true);
  expect(element('formatPdf').disabled).toBe(true);
  expect(element('progress').hidden).toBe(false);
  expect(element('setup').hidden).toBe(true);
});

test('the last file type cannot be deselected', async () => {
  await openPanel();
  element('formatPng').click();
  expect(element('formatPng').checked).toBe(true);
  expect(element('warningText').textContent).not.toBe('');
});

test.each([['merged', true, false], ['individual', false, true], ['both', true, true]])('layout %s is stored and restored', async (value, downloadMerged, downloadIndividual) => {
  savedSettings = { downloadMerged, downloadIndividual, formatJpeg: true };
  await openPanel();
  expect(document.querySelector('input[name="layout"]:checked').value).toBe(value);
  element('openEditor').click();
  expect(chrome.storage.local.set).toHaveBeenLastCalledWith({
    formatPng: true, formatJpeg: true, formatPdf: false, openEditor: true, downloadMerged, downloadIndividual
  }, expect.any(Function));
});

test('area capture remembers its shape for the shortcut and closes the panel', async () => {
  await openPanel();
  element('btnFreeform').click();
  await flush();
  expect(chrome.storage.local.set).toHaveBeenLastCalledWith(expect.objectContaining({ selectionMode: 'freeform' }), expect.any(Function));
  expect(sendMessage).toHaveBeenLastCalledWith({ action: 'captureArea', mode: 'freeform', formats: ['png'], openEditor: false });
  expect(window.close).toHaveBeenCalledTimes(1);
});

test('failed startup keeps the panel open, shows the error and restores controls', async () => {
  await openPanel();
  sendMessage.mockResolvedValueOnce({ success: false, error: 'Bu sayfada çalışmaz' });
  element('btnRectangle').click();
  await flush();
  expect(window.close).not.toHaveBeenCalled();
  expect(element('statusText').textContent).toBe('Bu sayfada çalışmaz');
  expect(panelState()).toBe('error');
  sendMessage.mockRejectedValueOnce(new Error('Bağlantı kesildi'));
  element('btnFullPage').click();
  await flush();
  expect(element('btnFullPage').disabled).toBe(false);
  expect(element('setup').hidden).toBe(false);
});

test('captured frames are laid onto the strip and bound the accessible progress', async () => {
  await openPanel();
  receiveMessage({ action: 'captureProgress', status: 'capturing', progress: 140, captureIndex: 2, totalCaptures: 3, frame: { image: 'data:image/jpeg;base64,dGVzdA==', top: 1600 } });
  await flush();
  expect(stage.addFrame).toHaveBeenCalledWith(expect.objectContaining({ top: 1600 }));
  expect(element('progressBar').getAttribute('aria-valuenow')).toBe('100');
  expect(element('progressCount').textContent).toBe('3');
  expect(element('progressTotal').textContent).toBe('/ 3 ekran');
});

test('a panel opened mid-capture rebuilds the strip without spending a capture call', async () => {
  snapshot = { action: 'captureProgress', status: 'capturing', progress: 50, captureIndex: 1, totalCaptures: 4, frames: [{ image: 'data:image/jpeg;base64,YQ==', top: 0 }, { image: 'data:image/jpeg;base64,Yg==', top: 800 }] };
  await openPanel();
  expect(stage.addFrame).toHaveBeenCalledTimes(2);
  expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  expect(element('progress').hidden).toBe(false);
});

test('the result shows what was saved and can reveal the file', async () => {
  await openPanel();
  element('btnFullPage').click();
  receiveMessage({ action: 'captureProgress', status: 'processing' });
  expect(element('btnStop').disabled).toBe(true);
  receiveMessage({ action: 'captureComplete', output: { width: 2000, height: 10000, files: ['PNG', 'PDF'], downloadId: 12 } });
  expect(element('result').hidden).toBe(false);
  expect(element('resultDetail').textContent).toBe('2.000 × 10.000 px\nPNG, PDF');
  expect(stage.finish).toHaveBeenCalled();
  element('btnShow').click();
  expect(chrome.downloads.show).toHaveBeenCalledWith(12);
  element('btnAgain').click();
  expect(element('setup').hidden).toBe(false);
  expect(element('btnFullPage').disabled).toBe(false);
});

test('an earlier result does not get in the way of the next capture', async () => {
  snapshot = { action: 'captureComplete', output: { width: 1, height: 1, files: [], downloadId: 1 } };
  await openPanel();
  expect(element('setup').hidden).toBe(false);
  expect(element('statusText').textContent).toBe(messages.statusComplete.message);
});

test('stop stays disabled when an in-flight progress message arrives', async () => {
  await openPanel();
  element('btnFullPage').click();
  element('btnStop').click();
  receiveMessage({ action: 'captureProgress', status: 'capturing', progress: 50 });
  expect(element('btnStop').disabled).toBe(true);
  expect(panelState()).toBe('stopping');
});

test('keyboard shortcut captures the highlighted mode once', async () => {
  await openPanel();
  hover('btnVisible');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
  expect(sendMessage.mock.calls.filter(([message]) => message.action === 'captureVisible')).toHaveLength(1);
});

test('only shortcuts assigned in Chrome are shown', async () => {
  await openPanel();
  const labels = Array.from(document.querySelectorAll('.marker kbd'), label => label.textContent);
  expect(labels).toEqual(['', 'Alt+Shift+G', '', '']);
  expect(element('btnVisible').getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+G');
});

test('moving the pointer releases a keyboard focus left on another command', async () => {
  await openPanel();
  element('btnFullPage').focus();
  hover('btnVisible');
  expect(document.activeElement).toBe(document.body);
});

test('invalid preview-frame URLs never cause a fetch', async () => {
  await openPanel();
  fetch.mockClear();
  receiveMessage({ action: 'captureProgress', status: 'capturing', frame: { image: 'https://invalid.example/screenshot', top: 0 } });
  await flush();
  expect(fetch).not.toHaveBeenCalled();
});

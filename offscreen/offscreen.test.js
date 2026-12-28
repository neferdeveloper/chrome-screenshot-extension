const fs = require('fs');
const path = require('path');
const vm = require('vm');
global.TextEncoder = require('util').TextEncoder;
global.TextDecoder = require('util').TextDecoder;
const jspdf = require('../lib/jspdf.umd.min.js');
const JSZip = require('../lib/jszip.min.js');
const source = fs.readFileSync(path.join(__dirname, 'offscreen.js'), 'utf8');
const png = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '../icons/icon16.png')).toString('base64')}`;
let offscreen;
let connect;

beforeEach(() => {
  offscreen = vm.createContext({
    jspdf, JSZip, FileReader, Blob, window, console, setTimeout, clearTimeout,
    chrome: { runtime: { id: 'test-extension', getURL: file => 'chrome-extension://test-extension/' + file, onConnect: { addListener: callback => { connect = callback; } } } }
  });
  vm.runInContext(source, offscreen);
});

function decodeDataUrl(dataUrl) {
  return Buffer.from(dataUrl.split(',')[1], 'base64').toString('latin1');
}

test('the bundled PDF library generates a real single-page PDF from PNG', async () => {
  const pdf = decodeDataUrl(await offscreen.createPdf(png, 1200, 800));
  expect(pdf.startsWith('%PDF-')).toBe(true);
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(1);
  expect(pdf).toContain('/MediaBox [0 0 900. 600.]');
});

test('a shorter final PDF page retains its requested width and height', async () => {
  const pdf = decodeDataUrl(await offscreen.createMultiPagePdf([
    { dataUrl: png, width: 1200, height: 11000 },
    { dataUrl: png, width: 1200, height: 500 }
  ]));
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(2);
  expect(pdf).toContain('/MediaBox [0 0 900. 375.]');
});

test('the bundled ZIP library creates a readable archive with unmodified file bytes', async () => {
  const dataUrl = await offscreen.createZip([{ name: 'capture.png', data: png }]);
  const zip = await JSZip.loadAsync(Buffer.from(dataUrl.split(',')[1], 'base64'));
  expect(await zip.file('capture.png').async('base64')).toBe(png.split(',')[1]);
});

test('offscreen reconstructs a chunked request and bounds every reply', async () => {
  let receive;
  let resolveResult;
  const complete = new Promise(resolve => { resolveResult = resolve; });
  const reply = [];
  const port = {
    name: 'exportData',
    sender: { id: 'test-extension', url: 'chrome-extension://test-extension/background/service_worker.js' },
    disconnect: jest.fn(),
    onMessage: { addListener: callback => { receive = callback; } },
    onDisconnect: { addListener: jest.fn() },
    postMessage: message => {
      reply.push(message);
      if (message.action === 'resultChunk' && reply.length - 1 === reply[0].totalChunks) resolveResult();
    }
  };
  connect(port);
  offscreen.createZip = jest.fn().mockResolvedValue('data:application/zip;base64,' + 'z'.repeat(3 * 1024 * 1024));
  const request = JSON.stringify({ action: 'createZip', files: [{ name: 'large.png', data: png }] });
  receive({ action: 'requestStart', totalChunks: 2 });
  receive({ action: 'requestChunk', index: 1, data: request.slice(50) });
  receive({ action: 'requestChunk', index: 1, data: request.slice(50) });
  receive({ action: 'requestChunk', index: 0, data: request.slice(0, 50) });
  await complete;
  expect(offscreen.createZip).toHaveBeenCalledTimes(1);
  expect(offscreen.createZip.mock.calls[0][0][0].data).toBe(png);
  expect(reply.slice(1).every(message => message.data.length <= 1024 * 1024)).toBe(true);
  expect(reply.slice(1).map(message => message.data).join('')).toHaveLength(3 * 1024 * 1024 + 'data:application/zip;base64,'.length);
});

test('offscreen rejects content-script and oversized transfer senders', () => {
  let receive;
  const port = {
    name: 'exportData',
    sender: { id: 'test-extension', url: 'https://example.com/', tab: { id: 1 } },
    disconnect: jest.fn(), postMessage: jest.fn(),
    onMessage: { addListener: callback => { receive = callback; } },
    onDisconnect: { addListener: jest.fn() }
  };
  connect(port);
  expect(receive).toBeUndefined();
  port.sender = { id: 'test-extension', url: 'chrome-extension://test-extension/background/service_worker.js' };
  connect(port);
  receive({ action: 'requestStart', totalChunks: 2147483647 });
  expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
  expect(port.disconnect).toHaveBeenCalledTimes(1);
});

test('offscreen schema rejects executable names and path traversal', () => {
  for (const name of ['../file.png', 'z.exe', 'a/b.pdf']) {
    expect(() => offscreen.processExport({ action: 'createZip', files: [{ name, data: png }] })).toThrow();
  }
});

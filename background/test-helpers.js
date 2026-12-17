const fs = require('fs');
const path = require('path');
const vm = require('vm');
const source = fs.readFileSync(path.join(__dirname, 'service_worker.js'), 'utf8');

function createWorker({ width = 1200, height = 800, pngData = 'data:image/png;base64,dGVzdA==', resultData } = {}) {
  let listener;
  const ports = [];
  const context = { drawImage: jest.fn(), beginPath: jest.fn(), moveTo: jest.fn(), lineTo: jest.fn(), closePath: jest.fn(), clip: jest.fn(), save: jest.fn(), restore: jest.fn(), fillRect: jest.fn() };
  const chrome = {
    runtime: {
      onMessage: { addListener: handler => { listener = handler; } },
      sendMessage: jest.fn().mockResolvedValue(undefined),
      connect: jest.fn(({ name }) => {
        let receive;
        let chunks;
        let received = 0;
        const disconnectListeners = [];
        const port = {
          name, messages: [], results: [],
          disconnect: jest.fn(() => disconnectListeners.forEach(callback => callback())),
          onMessage: { addListener: callback => { receive = callback; } },
          onDisconnect: { addListener: callback => disconnectListeners.push(callback) },
          postMessage(message) {
            if (JSON.stringify(message).length > 2 * 1024 * 1024) throw new Error('Unbounded message');
            port.messages.push(message);
            if (message.action === 'requestStart') { chunks = new Array(message.totalChunks); return; }
            chunks[message.index] = message.data;
            if (++received !== chunks.length) return;
            port.request = JSON.parse(chunks.join(''));
            const result = resultData || (port.request.action === 'createZip'
              ? 'data:application/zip;base64,dGVzdA==' : 'data:application/pdf;base64,dGVzdA==');
            setTimeout(() => {
              const totalChunks = Math.ceil(result.length / (1024 * 1024));
              port.results.push({ action: 'resultStart', totalChunks });
              receive(port.results[0]);
              for (let index = 0; index < totalChunks; index++) {
                const output = { action: 'resultChunk', index, data: result.slice(index * 1024 * 1024, (index + 1) * 1024 * 1024) };
                port.results.push(output);
                receive(output);
              }
            }, 0);
          }
        };
        ports.push(port);
        return port;
      })
    },
    tabs: {
      query: jest.fn().mockResolvedValue([{ id: 42, url: 'https://example.com' }]),
      captureVisibleTab: jest.fn().mockResolvedValue(pngData),
      sendMessage: jest.fn().mockResolvedValue(undefined)
    },
    scripting: { executeScript: jest.fn().mockResolvedValue([]) },
    downloads: { download: jest.fn().mockResolvedValue(1) },
    offscreen: { hasDocument: jest.fn().mockResolvedValue(false), createDocument: jest.fn().mockResolvedValue(undefined) }
  };
  const bitmap = { width, height, close: jest.fn() };
  const OffscreenCanvas = jest.fn().mockImplementation((canvasWidth, canvasHeight) => ({
    width: canvasWidth, height: canvasHeight,
    getContext: () => context,
    convertToBlob: jest.fn().mockResolvedValue(new Blob(['png']))
  }));
  class FileReader {
    readAsDataURL() { this.result = pngData; setTimeout(() => this.onload(), 0); }
  }
  vm.runInNewContext(source, {
    chrome, OffscreenCanvas, FileReader, Blob, Date, console, setTimeout, clearTimeout,
    fetch: jest.fn().mockResolvedValue({ blob: async () => new Blob(['png']) }),
    createImageBitmap: jest.fn().mockResolvedValue(bitmap)
  });
  async function dispatch(message, sender = { tab: { id: 42 } }) {
    let response;
    listener(message, sender, value => { response = value; });
    await jest.advanceTimersByTimeAsync(5000);
    return response;
  }
  return { chrome, ports, bitmap, OffscreenCanvas, context, dispatch };
}

const viewport = (overrides = {}) => ({
  action: 'captureViewport', totalHeight: 800, viewportHeight: 800, viewportWidth: 1200,
  devicePixelRatio: 1, scrollY: 0, captureIndex: 0, isLast: true, progress: 100, ...overrides
});

module.exports = { createWorker, viewport };

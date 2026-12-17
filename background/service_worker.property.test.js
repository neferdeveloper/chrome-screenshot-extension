const fc = require('fast-check');
const { createWorker, viewport } = require('./test-helpers');

beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

test('large PDF payloads are transferred in bounded, complete port chunks', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1024 * 1024 + 1, max: 6 * 1024 * 1024 }), async size => {
    const pngData = `data:image/png;base64,${'a'.repeat(size)}`;
    const worker = createWorker({ pngData });
    await worker.dispatch({ action: 'captureFullPage', formats: ['pdf'] });
    await worker.dispatch(viewport());
    const port = worker.ports.find(item => item.request.action === 'createPdf');
    const chunks = port.messages.filter(message => message.action === 'requestChunk');
    expect(chunks.every(chunk => chunk.data.length <= 1024 * 1024)).toBe(true);
    expect(JSON.parse(chunks.map(chunk => chunk.data).join('')).pngDataUrl).toBe(pngData);
    expect(port.request).toMatchObject({ action: 'createPdf', width: 1200, height: 800 });
    expect(port.messages[0].totalChunks).toBe(chunks.length);
    expect(worker.chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ filename: expect.stringMatching(/\.pdf$/) }));
    jest.clearAllTimers();
  }), { numRuns: 6 });
});

test('tall PDFs split into bounded pages without decoding the full image again', async () => {
  const worker = createWorker({ height: 18000 });
  await worker.dispatch({ action: 'captureFullPage', formats: ['pdf'] });
  await worker.dispatch(viewport({ totalHeight: 18000, viewportHeight: 18000 }));
  const pages = worker.ports.find(port => port.request.action === 'createMultiPagePdf').request.pages;
  expect(pages.map(page => page.height)).toEqual([11000, 7000]);
  expect(worker.bitmap.close).toHaveBeenCalledTimes(1);
  expect(worker.chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ filename: expect.stringMatching(/\.pdf$/) }));
});

test.each(['pdf', 'zip'])('large %s transfers are chunked in both directions', async format => {
  const pngData = `data:image/png;base64,${'x'.repeat(3 * 1024 * 1024)}`;
  const resultData = `data:application/${format};base64,${'y'.repeat(3 * 1024 * 1024)}`;
  const worker = createWorker({ height: 18000, pngData, resultData });
  await worker.dispatch({ action: 'captureFullPage', formats: format === 'zip' ? ['png'] : ['pdf'], downloadMerged: format !== 'zip', downloadIndividual: format === 'zip' });
  await worker.dispatch(viewport({ totalHeight: 18000, viewportHeight: 18000 }));
  const port = worker.ports[0];
  expect(port.messages.filter(message => message.action === 'requestChunk').every(message => message.data.length <= 1024 * 1024)).toBe(true);
  expect(port.results.filter(message => message.action === 'resultChunk').every(message => message.data.length <= 1024 * 1024)).toBe(true);
  if (format === 'zip') expect(port.request.files[0].data).toBe(pngData);
  else expect(port.request.pages.every(page => page.dataUrl === pngData)).toBe(true);
  expect(worker.chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ url: resultData }));
});

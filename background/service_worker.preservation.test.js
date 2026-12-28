const fc = require('fast-check');
const { createWorker, viewport } = require('./test-helpers');

beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

test('area capture preserves pixel bounds across device pixel ratios and formats', async () => {
  await fc.assert(fc.asyncProperty(
    fc.record({ x: fc.integer({ min: 0, max: 100 }), y: fc.integer({ min: 0, max: 100 }), width: fc.integer({ min: 5, max: 800 }), height: fc.integer({ min: 5, max: 600 }) }),
    fc.constantFrom(1, 1.25, 2), fc.constantFrom(['png'], ['pdf'], ['png', 'pdf']),
    async (bounds, dpr, formats) => {
      const worker = createWorker({ width: 2400, height: 1600 });
      await worker.dispatch({ action: 'captureArea', mode: 'rectangle', formats });
      await worker.dispatch({ action: 'areaSelected', bounds, devicePixelRatio: dpr });
      expect(worker.OffscreenCanvas).toHaveBeenCalledWith(Math.round(bounds.width * dpr), Math.round(bounds.height * dpr));
      expect(worker.context.drawImage).toHaveBeenCalledWith(worker.bitmap, Math.round(bounds.x * dpr), Math.round(bounds.y * dpr), Math.round(bounds.width * dpr), Math.round(bounds.height * dpr), 0, 0, Math.round(bounds.width * dpr), Math.round(bounds.height * dpr));
      expect(worker.chrome.downloads.download).toHaveBeenCalledTimes(formats.length);
      jest.clearAllTimers();
    }
  ), { numRuns: 18 });
});

test('overlapping final viewport produces the exact page height', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport({ totalHeight: 1300, isLast: false, progress: 50 }));
  await worker.dispatch(viewport({ totalHeight: 1300, scrollY: 500, captureIndex: 1 }));
  expect(worker.OffscreenCanvas).toHaveBeenCalledWith(1200, 1300);
  expect(worker.context.drawImage).toHaveBeenLastCalledWith(worker.bitmap, 0, 300, 1200, 500, 0, 800, 1200, 500);
  expect(worker.bitmap.close).toHaveBeenCalledTimes(4);
});

test('a short final scroll cannot overwrite the header pixels in the first frame', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport({ totalHeight: 900, isLast: false }));
  await worker.dispatch(viewport({ totalHeight: 900, scrollY: 100, captureIndex: 1 }));
  expect(worker.context.drawImage).toHaveBeenNthCalledWith(1, worker.bitmap, 0, 0, 1200, 800, 0, 0, 1200, 800);
  expect(worker.context.drawImage).toHaveBeenLastCalledWith(worker.bitmap, 0, 700, 1200, 100, 0, 800, 1200, 100);
});

test('freeform capture clips the path relative to the selected bounds', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureArea', mode: 'freeform', formats: ['png'] });
  await worker.dispatch({ action: 'areaSelected', bounds: { x: 20, y: 30, width: 50, height: 50 }, path: [{ x: 20, y: 30 }, { x: 70, y: 30 }, { x: 40, y: 80 }], devicePixelRatio: 2 });
  expect(worker.context.moveTo).toHaveBeenCalledWith(0, 0);
  expect(worker.context.lineTo).toHaveBeenCalledWith(100, 0);
  expect(worker.context.clip).toHaveBeenCalledTimes(1);
});

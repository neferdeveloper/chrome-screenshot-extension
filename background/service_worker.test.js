const { createWorker, viewport } = require('./test-helpers');

beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

test('full-page startup acknowledges injection and returns live capture state', async () => {
  const worker = createWorker();
  expect(await worker.dispatch({ action: 'captureFullPage' })).toEqual({ success: true });
  expect(worker.chrome.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: 42 }, files: ['content/content.js'] });
  expect(worker.chrome.tabs.sendMessage).toHaveBeenCalledWith(42, expect.objectContaining({ action: 'startScroll' }), { documentId: 'document' });
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureProgress', status: 'capturing' });
});

test.each(['chrome://settings', 'chrome-extension://test/popup.html', 'https://chromewebstore.google.com/detail/example'])('restricted URL %s never injects code', async url => {
  const worker = createWorker();
  worker.chrome.tabs.query.mockResolvedValue([{ id: 42, windowId: 7, url }]);
  expect(await worker.dispatch({ action: 'captureArea', mode: 'rectangle' })).toMatchObject({ success: false });
  expect(worker.chrome.scripting.executeScript).not.toHaveBeenCalled();
});

test('injection failure returns an actionable response and releases the capture lock', async () => {
  const worker = createWorker();
  worker.chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Erişim yok'));
  expect(await worker.dispatch({ action: 'captureFullPage' })).toEqual({ success: false, error: 'Erişim yok' });
  expect(await worker.dispatch({ action: 'captureFullPage' })).toEqual({ success: true });
});

test('concurrent capture is rejected without resetting the existing capture', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  expect(await worker.dispatch({ action: 'captureArea' })).toMatchObject({ success: false });
  expect(worker.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
});

test('one-viewport PNG goes directly to downloads without creating an offscreen document', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport());
  expect(worker.chrome.downloads.download).toHaveBeenCalledWith({ url: expect.stringContaining('data:image/png'), filename: expect.stringMatching(/^screenshot_.*\.png$/) });
  expect(worker.chrome.offscreen.createDocument).not.toHaveBeenCalled();
  expect(worker.bitmap.close).toHaveBeenCalledTimes(2);
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureComplete', success: true });
});

test('stopping before the first frame restores the page and reports cancellation', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch({ action: 'stopCapture' });
  expect(worker.chrome.tabs.sendMessage).toHaveBeenCalledWith(42, expect.objectContaining({ action: 'restoreScroll' }), { documentId: 'document' });
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureError' });
});

test('stop saves the captured portion at its actual height', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport({ totalHeight: 4000, isLast: false, progress: 20 }));
  await worker.dispatch({ action: 'stopCapture' });
  expect(worker.OffscreenCanvas).toHaveBeenCalledWith(1200, 800);
  expect(worker.chrome.downloads.download).toHaveBeenCalledTimes(1);
});

test('a frame arriving after stop is discarded', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch({ action: 'stopCapture' });
  await worker.dispatch(viewport());
  expect(worker.chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
});

test('download rejection is reported and never becomes success', async () => {
  const worker = createWorker();
  worker.chrome.downloads.download.mockRejectedValue(new Error('Disk dolu'));
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport());
  expect(worker.chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ action: 'captureError', error: expect.stringContaining('Disk dolu') }));
  expect(worker.chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'captureComplete' }));
});

test('PNG-only ZIP uses captured data without allocating a merged canvas', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage', downloadMerged: false, downloadIndividual: true, formats: ['png'] });
  await worker.dispatch(viewport());
  expect(worker.OffscreenCanvas).not.toHaveBeenCalled();
  const files = worker.ports.find(port => port.request.action === 'createZip').request.files;
  expect(files).toHaveLength(1);
  expect(files[0].data).toBe('data:image/png;base64,dGVzdA==');
  expect(worker.chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ filename: expect.stringMatching(/\.zip$/) }));
});

test('selection cancellation resets the state so the next capture can start', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureArea', mode: 'freeform' });
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ status: 'selecting' });
  await worker.dispatch({ action: 'selectionCancelled' });
  expect(await worker.dispatch({ action: 'captureFullPage' })).toEqual({ success: true });
});

test.each([false, true])('timeout restores the page after partial save; rendering failure = %s', async shouldFail => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport({ totalHeight: 4000, isLast: false, progress: 20 }));
  worker.chrome.tabs.sendMessage.mockClear();
  if (shouldFail) worker.context.drawImage.mockImplementationOnce(() => { throw new Error('Canvas allocation failed'); });
  await jest.advanceTimersByTimeAsync(120000);
  expect(worker.chrome.tabs.sendMessage).toHaveBeenCalledWith(42, expect.objectContaining({ action: 'restoreScroll' }), { documentId: 'document' });
  expect(await worker.dispatch({ action: 'captureFullPage' })).toEqual({ success: true });
});

test('partial export holds the capture lock while restoring scroll', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage', formats: ['png'] });
  await worker.dispatch(viewport({ totalHeight: 2400, isLast: false, progress: 34 }));
  let restore;
  worker.chrome.tabs.sendMessage.mockImplementationOnce(() => new Promise(resolve => { restore = resolve; }));
  await worker.dispatch({ action: 'stopCapture' });
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ status: 'processing' });
  expect(await worker.dispatch({ action: 'captureArea' })).toMatchObject({ success: false });
  await worker.dispatch(viewport({ totalHeight: 2400, captureIndex: 2, scrollY: 1600 }));
  expect(worker.chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
  restore();
  await jest.advanceTimersByTimeAsync(10);
  expect(worker.chrome.downloads.download).toHaveBeenCalledTimes(1);
  expect(await worker.dispatch({ action: 'captureArea' })).toMatchObject({ success: true });
});

test('duplicate stop and stale selection cancel cannot clear active finalization', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  let download;
  worker.chrome.downloads.download.mockImplementationOnce(() => new Promise(resolve => { download = resolve; }));
  await worker.dispatch(viewport());
  await worker.dispatch({ action: 'selectionCancelled' });
  expect(await worker.dispatch({ action: 'stopCapture' })).toMatchObject({ success: false });
  expect(await worker.dispatch({ action: 'captureFullPage' })).toMatchObject({ success: false });
  expect(worker.chrome.downloads.download).toHaveBeenCalledTimes(1);
  download(1);
  await jest.advanceTimersByTimeAsync(10);
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureComplete' });
});

test('an area selection message from another tab does not trigger a capture', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureArea' });
  const bounds = { x: 5, y: 5, width: 42, height: 42 };
  await worker.dispatch({ action: 'areaSelected', bounds }, { tab: { id: 99 } });
  expect(worker.chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  await worker.dispatch({ action: 'areaSelected', bounds });
  expect(worker.chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
});

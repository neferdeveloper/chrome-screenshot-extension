const { createWorker, viewport } = require('./test-helpers');
beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

test('only exact extension popup may begin or stop capture', async () => {
  const worker = createWorker();
  for (const sender of [worker.contentSender, { id: 'other', url: worker.popupSender.url },
    { ...worker.popupSender, url: 'chrome-extension://test-extension/offscreen/offscreen.html' }]) {
    expect(await worker.dispatch({ action: 'captureFullPage' }, sender)).toBeUndefined();
  }
  expect(worker.chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  expect(worker.chrome.scripting.executeScript).not.toHaveBeenCalled();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch({ action: 'stopCapture' }, worker.contentSender);
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ status: 'capturing' });
});

test('start requests reject invalid format, mode, and contradictory options', async () => {
  const worker = createWorker();
  for (const message of [
    { action: 'captureFullPage', formats: ['exe'] },
    { action: 'captureArea', mode: 'unknown' },
    { action: 'captureFullPage', downloadMerged: false, downloadIndividual: false },
    { action: 'captureFullPage', formats: ['pdf', 'pdf'] }
  ]) expect(await worker.dispatch(message)).toMatchObject({ success: false });
  expect(worker.chrome.scripting.executeScript).not.toHaveBeenCalled();
});

test('capture discards frames from another document, window, job, or subframe', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  const { contentSender } = worker;
  for (const sender of [
    { ...contentSender, frameId: 1 },
    { ...contentSender, documentId: 'old-document' },
    { ...contentSender, tab: { ...contentSender.tab, windowId: 9 } }
  ]) await worker.dispatch(viewport(), sender);
  await worker.dispatch(viewport({ jobId: 'old-job' }));
  await worker.dispatch(viewport({ captureIndex: 19 }));
  expect(worker.chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  await worker.dispatch(viewport());
  expect(worker.chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
  expect(worker.chrome.tabs.captureVisibleTab).toHaveBeenCalledWith(7, { format: 'png' });
});

test('activation changes before frame capture abort and restore', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  worker.callbacks.activated({ tabId: 99, windowId: 7 });
  await worker.dispatch(viewport());
  expect(worker.chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  expect(worker.chrome.downloads.download).not.toHaveBeenCalled();
  expect(worker.chrome.tabs.sendMessage).toHaveBeenCalledWith(42, expect.objectContaining({ action: 'cancelCapture' }), { documentId: 'document' });
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureError' });
});

test('switching away and back during actual capture discards the result', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  let finish;
  worker.chrome.tabs.captureVisibleTab.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await worker.dispatch(viewport());
  worker.callbacks.activated({ tabId: 99, windowId: 7 });
  worker.callbacks.activated({ tabId: 42, windowId: 7 });
  finish('data:image/png;base64,dGVzdA==');
  await jest.advanceTimersByTimeAsync(100);
  expect(worker.chrome.downloads.download).not.toHaveBeenCalled();
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureError' });
});

test('area frame is discarded if focus changes while pending', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureArea' });
  let finish;
  worker.chrome.tabs.captureVisibleTab.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await worker.dispatch({ action: 'areaSelected', bounds: { x: 0, y: 0, width: 100, height: 100 } });
  worker.callbacks.focusChanged(9);
  finish('data:image/png;base64,dGVzdA==');
  await jest.advanceTimersByTimeAsync(100);
  expect(worker.chrome.downloads.download).not.toHaveBeenCalled();
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureError' });
});

test('area crop rejects invalid bounds before building canvas', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureArea' });
  await worker.dispatch({ action: 'areaSelected', bounds: { x: 0, y: 0, width: 32767, height: 32767 } });
  expect(worker.chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  expect(worker.OffscreenCanvas).not.toHaveBeenCalled();
});

test('actual image dimensions and bytes are bounded', async () => {
  const worker = createWorker({ width: 8000, height: 8000 });
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport());
  expect(worker.OffscreenCanvas).not.toHaveBeenCalled();
  expect(worker.chrome.downloads.download).not.toHaveBeenCalled();
  expect(worker.bitmap.close).toHaveBeenCalled();

  const large = createWorker({ pngData: 'data:image/png;base64,' + 'x'.repeat(24 * 1024 * 1024) });
  await large.dispatch({ action: 'captureFullPage' });
  await large.dispatch(viewport());
  expect(large.OffscreenCanvas).not.toHaveBeenCalled();
});

test('total pixel budget saves only the safe captured portion', async () => {
  const worker = createWorker({ width: 4000, height: 4000 });
  await worker.dispatch({ action: 'captureFullPage' });
  for (let index = 0; index <= 3; index++) {
    await worker.dispatch(viewport({ totalHeight: 40000, viewportWidth: 4000, viewportHeight: 4000,
      scrollY: 4000 * index, captureIndex: index, isLast: false, progress: 10 * (index + 1) }));
  }
  expect(worker.OffscreenCanvas).toHaveBeenCalledTimes(1);
  expect(worker.OffscreenCanvas).toHaveBeenCalledWith(4000, 12000);
  expect(worker.chrome.downloads.download).toHaveBeenCalledTimes(1);
});

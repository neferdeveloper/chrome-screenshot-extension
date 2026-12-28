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

test('visible capture saves the current view without touching the page', async () => {
  const worker = createWorker();
  expect(await worker.dispatch({ action: 'captureVisible', formats: ['png', 'jpeg'] })).toEqual({ success: true });
  expect(worker.chrome.scripting.executeScript).not.toHaveBeenCalled();
  expect(worker.chrome.tabs.captureVisibleTab).toHaveBeenCalledWith(7, { format: 'png' });
  expect(worker.OffscreenCanvas).toHaveBeenCalledWith(1200, 800);
  const names = worker.chrome.downloads.download.mock.calls.map(([options]) => options.filename);
  expect(names).toEqual([expect.stringMatching(/^screenshot_example\.com_.*\.png$/), expect.stringMatching(/^screenshot_example\.com_.*\.jpg$/)]);
});

test('visible capture failure is reported and releases the lock', async () => {
  const worker = createWorker();
  worker.chrome.tabs.captureVisibleTab.mockRejectedValueOnce(new Error("Either the '<all_urls>' or 'activeTab' permission is required."));
  expect(await worker.dispatch({ action: 'captureVisible' })).toMatchObject({ success: false, error: expect.stringContaining('erişilemiyor') });
  expect(await worker.dispatch({ action: 'captureVisible' })).toEqual({ success: true });
});

test('editor mode stores the image and opens a tab instead of downloading', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureVisible', formats: ['png'], openEditor: true });
  expect(worker.captureStore.put).toHaveBeenCalledWith({ blob: expect.anything(), name: expect.stringMatching(/^screenshot_example\.com_[^.]*$/) });
  expect(worker.chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome-extension://test/editor/editor.html?id=capture-1' });
  expect(worker.chrome.downloads.download).not.toHaveBeenCalled();
});

test('a failing editor falls back to a download so the capture is not lost', async () => {
  const worker = createWorker();
  worker.captureStore.put.mockRejectedValue(new Error('Kota dolu'));
  await worker.dispatch({ action: 'captureVisible', formats: ['png'], openEditor: true });
  expect(worker.chrome.downloads.download).toHaveBeenCalledTimes(1);
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureComplete', warning: expect.stringContaining('Kota dolu') });
});

test('switching tabs aborts capture without mixing another tab or saving partial unsafe frames', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport({ totalHeight: 2400, isLast: false }));
  worker.callbacks.activated({ tabId: 99, windowId: 7 });
  await worker.dispatch(viewport({ totalHeight: 2400, scrollY: 800, captureIndex: 1, isLast: false }));
  expect(worker.chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
  expect(worker.chrome.downloads.download).not.toHaveBeenCalled();
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureError' });
});

test('a tab switch during the capture call discards that frame', async () => {
  const worker = createWorker();
  worker.chrome.tabs.captureVisibleTab.mockImplementationOnce(() => {
    worker.callbacks.activated({ tabId: 99, windowId: 7 });
    return Promise.resolve('data:image/png;base64,dGVzdA==');
  });
  expect(await worker.dispatch({ action: 'captureVisible' })).toMatchObject({ success: false });
  expect(worker.chrome.downloads.download).not.toHaveBeenCalled();
});

test('pages beyond the bounded canvas are saved as gapless numbered parts', async () => {
  const worker = createWorker({ width: 1200, height: 12000 });
  await worker.dispatch({ action: 'captureFullPage' });
  const frame = { totalHeight: 45000, viewportHeight: 12000 };
  await worker.dispatch(viewport({ ...frame, isLast: false }));
  await worker.dispatch(viewport({ ...frame, scrollY: 12000, captureIndex: 1, isLast: false }));
  await worker.dispatch(viewport({ ...frame, scrollY: 24000, captureIndex: 2, isLast: false }));
  await worker.dispatch(viewport({ ...frame, scrollY: 33000, captureIndex: 3 }));
  expect(worker.OffscreenCanvas.mock.calls).toEqual([[1200, 32767], [1200, 12233]]);
  expect(worker.chrome.downloads.download.mock.calls.map(([options]) => options.filename)).toEqual([
    expect.stringMatching(/_1\.png$/), expect.stringMatching(/_2\.png$/)
  ]);
});

test('freeform PNG stays transparent while the JPG copy gets a background', async () => {
  const worker = createWorker();
  const path = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 20, y: 50 }];
  const select = async formats => {
    await worker.dispatch({ action: 'captureArea', mode: 'freeform', formats });
    await worker.dispatch({ action: 'areaSelected', bounds: { x: 0, y: 0, width: 50, height: 50 }, path });
  };
  await select(['png']);
  expect(worker.context.fillRect).not.toHaveBeenCalled();
  await select(['png', 'jpeg']);
  expect(worker.context.fillRect).toHaveBeenCalledTimes(1);
});

test('keyboard commands use the saved preferences and report through the badge', async () => {
  const worker = createWorker();
  worker.chrome.storage.local.get.mockResolvedValue({ formatPng: false, formatJpeg: true });
  await worker.press('capture-visible');
  expect(worker.chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ filename: expect.stringMatching(/\.jpg$/) }));
  expect(worker.chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '✓' });
  expect(worker.chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
});

test('an error stays on the badge until the panel is opened', async () => {
  const worker = createWorker();
  worker.chrome.tabs.query.mockResolvedValue([{ id: 42, windowId: 7, url: 'chrome://settings' }]);
  await worker.press('capture-full');
  expect(worker.chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '!' });
  await worker.dispatch({ action: 'getCaptureState' });
  expect(worker.chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
});

test('ZIP contains every selected format for each frame', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage', formats: ['png', 'jpeg', 'pdf'], downloadMerged: false, downloadIndividual: true });
  await worker.dispatch(viewport());
  const { files } = worker.ports.find(port => port.request.action === 'createZip').request;
  expect(files.map(file => file.name.split('.').pop())).toEqual(['png', 'jpg', 'pdf']);
});

test('inner panel frames are cropped to the panel before stitching', async () => {
  const worker = createWorker({ width: 1600, height: 1200 });
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport({ devicePixelRatio: 1.25, clip: { x: 200, y: 101, width: 800, height: 600 }, viewportHeight: 600, totalHeight: 600 }));
  expect(worker.OffscreenCanvas).toHaveBeenNthCalledWith(1, 1000, 750);
  expect(worker.context.drawImage).toHaveBeenNthCalledWith(1, worker.bitmap, 250, 126, 1000, 750, 0, 0, 1000, 750);
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ action: 'captureComplete', message: expect.stringContaining('kayan bölüm') });
});

test('each frame is sent to the panel as a small copy with its page position', async () => {
  const worker = createWorker();
  await worker.dispatch({ action: 'captureFullPage' });
  await worker.dispatch(viewport({ totalHeight: 2400, isLast: false }));
  await worker.dispatch(viewport({ totalHeight: 2400, isLast: false, scrollY: 800, captureIndex: 1 }));
  const frame = { image: 'data:image/jpeg;base64,preview', top: 800, height: 800, pageWidth: 1200, pageHeight: 2400, dpr: 1 };
  expect(worker.chrome.runtime.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ frame }));
  const snapshot = await worker.dispatch({ action: 'getCaptureState' });
  expect(snapshot.frames.map(item => item.top)).toEqual([0, 800]);
});

test('a preview that cannot be created never breaks the capture', async () => {
  const worker = createWorker();
  worker.OffscreenCanvas.mockImplementationOnce(() => { throw new Error('Bellek yok'); });
  await expect(worker.createPreview('data:image/png;base64,')).resolves.toBeNull();
});

test('the result reports size, file types and the download to reveal', async () => {
  const worker = createWorker();
  worker.chrome.downloads.download.mockResolvedValueOnce(5).mockResolvedValueOnce(6);
  await worker.dispatch({ action: 'captureVisible', formats: ['png', 'jpeg'] });
  expect(await worker.dispatch({ action: 'getCaptureState' })).toMatchObject({ output: { width: 1200, height: 800, files: ['PNG', 'JPG'], downloadId: 6 } });
});

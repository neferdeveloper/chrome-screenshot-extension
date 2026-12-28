let receive;

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  document.body.innerHTML = '';
  delete window.__ssExtLoaded;
  global.chrome = { runtime: {
    id: 'test-extension',
    onMessage: { addListener: jest.fn(listener => { receive = message => listener({ jobId: 'test-job', ...message }, { id: 'test-extension' }); }) },
    sendMessage: jest.fn().mockResolvedValue(undefined)
  } };
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 3000, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
  window.scrollTo = jest.fn();
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ beginPath: jest.fn(), moveTo: jest.fn(), lineTo: jest.fn(), stroke: jest.fn() });
  require('./content');
});

afterEach(() => {
  receive({ action: 'restoreScroll' });
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  delete global.chrome;
});

test('reinjection registers only one message listener', () => {
  jest.resetModules();
  require('./content');
  expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
});

test('capture freezes the page and sends its dimensions after layout settles', () => {
  receive({ action: 'startScroll' });
  expect(document.getElementById('__ss-freeze')).not.toBeNull();
  jest.advanceTimersByTime(650);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ action: 'captureViewport', totalHeight: 3000, viewportHeight: 800, captureIndex: 0, isLast: false }));
});

test('one-screen pages finish after the first capture', () => {
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 500, configurable: true });
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ isLast: true }));
});

test('fixed header is captured in the first frame and hidden only in later frames', () => {
  document.body.innerHTML = '<nav style="position:fixed;top:0">Navigation</nav>';
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  expect(getComputedStyle(document.querySelector('nav')).opacity).not.toBe('0');
  receive({ action: 'scrollNext' });
  jest.advanceTimersByTime(450);
  expect(getComputedStyle(document.querySelector('nav')).opacity).toBe('0');
  receive({ action: 'restoreScroll' });
  expect(document.querySelector('nav').hasAttribute('data-nfr-capture-fixed')).toBe(false);
  expect(getComputedStyle(document.querySelector('nav')).opacity).not.toBe('0');
  expect(document.getElementById('__ss-freeze')).toBeNull();
});

test('sticky headers remain visible in natural flow, including below-fold headers', () => {
  document.body.innerHTML = '<style>.sticky { position:sticky; top:0; height:116px; }</style><header class="sticky">Header</header><div style="height:1400px"></div><h2 class="sticky">Section</h2>';
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  receive({ action: 'scrollNext' });
  jest.advanceTimersByTime(450);
  for (const element of document.querySelectorAll('header,h2')) {
    expect(getComputedStyle(element).position).toBe('relative');
    expect(getComputedStyle(element).opacity).not.toBe('0');
  }
  receive({ action: 'restoreScroll' });
  expect(getComputedStyle(document.querySelector('header')).position).toBe('sticky');
});

test('restoration preserves pre-existing attributes and inline styles', () => {
  document.body.innerHTML = '<nav data-nfr-capture-fixed="original" style="position:fixed;opacity:.8">Navigation</nav>';
  const originalStyle = document.querySelector('nav').getAttribute('style');
  receive({ action: 'startScroll' });
  receive({ action: 'restoreScroll' });
  expect(document.querySelector('nav').getAttribute('data-nfr-capture-fixed')).toBe('original');
  expect(document.querySelector('nav').getAttribute('style')).toBe(originalStyle);
});

test('fixed elements introduced by scrolling are hidden before the next frame', () => {
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  document.body.innerHTML = '<nav style="position:fixed">Dynamic header</nav>';
  receive({ action: 'scrollNext' });
  jest.advanceTimersByTime(450);
  expect(getComputedStyle(document.querySelector('nav')).opacity).toBe('0');
});

test('stop prevents a delayed capture or scroll request from running', () => {
  receive({ action: 'startScroll' });
  receive({ action: 'restoreScroll' });
  receive({ action: 'scrollNext' });
  jest.advanceTimersByTime(1000);
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});

test('rectangle selection sends its bounds and removes the overlay', () => {
  receive({ action: 'startSelection', mode: 'rectangle' });
  const overlay = document.getElementById('__ss-overlay');
  overlay.dispatchEvent(new MouseEvent('mousedown', { clientX: 30, clientY: 40 }));
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: 130, clientY: 90 }));
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: 130, clientY: 90 }));
  jest.advanceTimersByTime(150);
  expect(document.getElementById('__ss-overlay')).toBeNull();
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ action: 'areaSelected', bounds: { x: 30, y: 40, width: 100, height: 50 } }));
});

test('Escape during a drag removes document listeners and cancels selection', () => {
  receive({ action: 'startSelection', mode: 'rectangle' });
  document.getElementById('__ss-overlay').dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 10 }));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: 100, clientY: 100 }));
  jest.advanceTimersByTime(150);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'selectionCancelled', jobId: 'test-job' });
});

test('an undersized selection cancels instead of leaving the worker busy', () => {
  receive({ action: 'startSelection', mode: 'rectangle' });
  document.getElementById('__ss-overlay').dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 10 }));
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: 11, clientY: 11 }));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'selectionCancelled', jobId: 'test-job' });
});

test('freeform selection creates a drawable canvas', () => {
  receive({ action: 'startSelection', mode: 'freeform' });
  expect(document.querySelector('#__ss-overlay canvas')).not.toBeNull();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(document.getElementById('__ss-overlay')).toBeNull();
});

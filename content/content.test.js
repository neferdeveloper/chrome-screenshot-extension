let receive;

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  document.body.innerHTML = '';
  delete window.__ssExtLoaded;
  global.chrome = { runtime: {
    id: 'test-extension',
    onMessage: { addListener: jest.fn(listener => { receive = (message, sender, reply) => listener({ jobId: 'test-job', ...message }, { id: 'test-extension' }, reply); }) },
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

const frames = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message).filter(message => message.action === 'captureViewport');
const setPageHeight = value => Object.defineProperty(document.documentElement, 'scrollHeight', { value, configurable: true });

test('content loaded while scrolling extends the capture to the new page end', () => {
  setPageHeight(1600);
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  receive({ action: 'scrollNext' });
  setPageHeight(2400);
  jest.advanceTimersByTime(450);
  expect(frames().at(-1)).toMatchObject({ captureIndex: 1, totalHeight: 2400, isLast: false });
  receive({ action: 'scrollNext' });
  jest.advanceTimersByTime(450);
  expect(window.scrollTo).toHaveBeenLastCalledWith(0, 1600);
  expect(frames().at(-1)).toMatchObject({ captureIndex: 2, isLast: true });
});

test('an endless feed stops at the growth limit', () => {
  setPageHeight(1000);
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  for (let index = 1; index < 40 && !frames().at(-1).isLast; index++) {
    setPageHeight(1000 + index * 2000);
    receive({ action: 'scrollNext' });
    jest.advanceTimersByTime(450);
  }
  expect(frames().at(-1)).toMatchObject({ isLast: true, totalHeight: 9000 });
});

test('the frame limit ends the capture once and reports the cut', () => {
  setPageHeight(80000);
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  for (let index = 1; index < 60 && !frames().at(-1).isLast; index++) {
    receive({ action: 'scrollNext' });
    jest.advanceTimersByTime(450);
  }
  expect(frames()).toHaveLength(50);
  const actions = chrome.runtime.sendMessage.mock.calls.map(([message]) => message.action);
  expect(actions.filter(action => action === 'maxCapturesReached')).toHaveLength(1);
  expect(actions.filter(action => action === 'captureWarning')).toHaveLength(1);
});

test.each([['load', 100], [null, 1600]])('visible images are awaited before a frame (event: %s)', (event, delay) => {
  document.body.innerHTML = '<img alt="">';
  const image = document.querySelector('img');
  Object.defineProperty(image, 'complete', { value: false });
  image.getBoundingClientRect = () => ({ width: 10, height: 10, top: 5, bottom: 15 });
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(700);
  expect(frames()).toHaveLength(0);
  if (event) image.dispatchEvent(new Event(event));
  jest.advanceTimersByTime(delay);
  expect(frames()).toHaveLength(1);
});

test('a restarted capture ignores delayed steps of the stopped one', () => {
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(300);
  receive({ action: 'restoreScroll' });
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(400);
  expect(frames()).toHaveLength(0);
  jest.advanceTimersByTime(300);
  expect(frames()).toHaveLength(1);
});

test('rectangle selection shows the output size and ignores the right button', () => {
  receive({ action: 'startSelection', mode: 'rectangle' });
  const overlay = document.getElementById('__ss-overlay');
  overlay.dispatchEvent(new MouseEvent('mousedown', { clientX: 5, clientY: 5, button: 2 }));
  document.dispatchEvent(new MouseEvent('mouseup', { clientX: 90, clientY: 90, button: 2 }));
  expect(document.getElementById('__ss-overlay')).not.toBeNull();
  overlay.dispatchEvent(new MouseEvent('mousedown', { clientX: 30, clientY: 40 }));
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: 130, clientY: 90 }));
  expect(document.getElementById('__ss-selection').textContent).toBe('100 × 50 px');
});

function createPanel({ scrollHeight = 2000, width = 900, minTop = 0 } = {}) {
  setPageHeight(800);
  document.body.innerHTML = '<div id="app" style="position:fixed"><aside>Menü</aside><div id="panel" style="overflow-y:auto"><p>İçerik</p></div><button>Yeni</button></div>';
  const panel = document.getElementById('panel');
  const page = { scrollHeight, top: 300 };
  const define = (name, get, set) => Object.defineProperty(panel, name, { get, set, configurable: true });
  define('scrollHeight', () => page.scrollHeight);
  define('clientHeight', () => 600);
  define('clientWidth', () => width);
  define('scrollTop', () => page.top, value => { page.top = Math.max(minTop, Math.min(minTop + page.scrollHeight - 600, value)); });
  panel.getBoundingClientRect = () => ({ left: 200, top: 100, right: 200 + width, bottom: 700 });
  panel.scrollIntoView = jest.fn();
  panel.scrollTo = ({ top }) => { panel.scrollTop = top; };
  document.elementsFromPoint = () => [document.querySelector('button'), panel, document.getElementById('app')];
  return { panel, page };
}

function runCapture(onStep = () => {}) {
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  for (let index = 1; index < 60 && !frames().at(-1).isLast; index++) {
    onStep(index);
    receive({ action: 'scrollNext' });
    jest.advanceTimersByTime(450);
  }
}

test('a page that scrolls inside a panel is captured panel by panel', () => {
  const { panel, page } = createPanel();
  runCapture();
  expect(frames().map(frame => frame.scrollY)).toEqual([0, 600, 1200, 1400]);
  expect(frames()[1]).toMatchObject({ clip: { x: 200, y: 100, width: 900, height: 600 }, viewportHeight: 600, totalHeight: 2000 });
  expect(getComputedStyle(document.querySelector('button')).opacity).toBe('0');
  expect(getComputedStyle(document.getElementById('app')).opacity).not.toBe('0');
  receive({ action: 'restoreScroll' });
  expect(page.top).toBe(300);
  expect(document.querySelectorAll('[data-nfr-capture-panel], [data-nfr-capture-overlay], [data-nfr-capture-fixed]')).toHaveLength(0);
  expect(panel.isConnected).toBe(true);
});

test('bottom-anchored chats with negative scroll positions start from the oldest message', () => {
  createPanel({ minTop: -1400 });
  runCapture();
  expect(frames().map(frame => frame.scrollY)).toEqual([0, 600, 1200, 1400]);
  expect(frames().at(-1).totalHeight).toBe(2000);
});

test('history inserted above the panel does not shift the stitched positions', () => {
  const { page } = createPanel();
  runCapture(index => { if (index === 1) { page.scrollHeight += 500; page.top += 500; } });
  expect(frames().map(frame => frame.scrollY)).toEqual([0, 600, 1200, 1400]);
  receive({ action: 'restoreScroll' });
  expect(page.top).toBe(800);
});

test('a panel that refuses to scroll ends the capture instead of repeating frames', () => {
  const { panel } = createPanel();
  Object.defineProperty(panel, 'scrollTop', { get: () => 0, set: () => {} });
  runCapture();
  expect(frames()).toHaveLength(2);
});

test('small side panels and scrolling pages keep the whole-page capture', () => {
  createPanel({ width: 200 });
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  expect(frames()[0]).toMatchObject({ isLast: true, viewportHeight: 800 });
  expect(frames()[0].clip).toBeUndefined();
  receive({ action: 'restoreScroll' });
  createPanel();
  setPageHeight(3000);
  receive({ action: 'startScroll' });
  jest.advanceTimersByTime(650);
  expect(frames().at(-1).clip).toBeUndefined();
});

test('measuring reports the page or its scrolling panel without changing anything', () => {
  const respond = jest.fn();
  receive({ action: 'measurePage' }, {}, respond);
  expect(respond).toHaveBeenLastCalledWith({ width: 1200, height: 3000, viewportHeight: 800, scrollY: 0, dpr: 1 });
  const { page } = createPanel();
  const before = document.body.innerHTML;
  receive({ action: 'measurePage' }, {}, respond);
  expect(respond).toHaveBeenLastCalledWith({ width: 900, height: 2000, viewportHeight: 600, scrollY: 300, dpr: 1, clip: { x: 200, y: 100, width: 900, height: 600 } });
  expect(document.body.innerHTML).toBe(before);
  expect(page.top).toBe(300);
});

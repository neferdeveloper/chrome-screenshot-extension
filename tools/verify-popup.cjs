const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

async function attachTarget(connection, targetId) {
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: false });
  const pending = new Map();
  let sequence = 0;
  connection.on('Target.receivedMessageFromTarget', event => {
    if (event.sessionId !== sessionId) return;
    const message = JSON.parse(event.message);
    const task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);
    if (message.error) task.reject(new Error(message.error.message)); else task.resolve(message.result);
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    connection.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
  });
}

async function run() {
  const root = path.resolve(__dirname, '..');
  const output = path.resolve(root, 'dist/test-artifacts');
  await fs.mkdir(path.join(root, 'dist'), { recursive: true });
  const profile = await fs.mkdtemp(path.join(root, 'dist', 'nfr-popup-check-'));
  const browser = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}),
    headless: true,
    viewport: null,
    // Varsayılan sanal ekran 800 × 600'dür ve paneli Chrome'un gerçek 600 piksel sınırından önce keser.
    args: ['--screen-info={1600x1000}', '--window-size=1280,900', `--disable-extensions-except=${root}`, `--load-extension=${root}`]
  });
  try {
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
    await worker.evaluate(() => chrome.action.openPopup());
    const connection = await browser.browser().newBrowserCDPSession();
    const { targetInfos } = await connection.send('Target.getTargets');
    const target = targetInfos.find(item => item.url.endsWith('/popup/popup.html'));
    if (!target) throw new Error('Chrome did not open the action popup');
    const send = await attachTarget(connection, target.targetId);
    const readMetrics = () => ({
      url: location.href,
      width: innerWidth,
      height: innerHeight,
      bodyWidth: document.body.getBoundingClientRect().width,
      htmlWidth: document.documentElement.getBoundingClientRect().width,
      contentHeight: document.documentElement.scrollHeight,
      clientWidth: document.documentElement.clientWidth,
      overflow: document.documentElement.scrollWidth > innerWidth,
      clippedControls: [...document.querySelectorAll('button, .choices label, .toggle, .footer')].filter(element => {
        if (!element.getClientRects().length) return false;
        const rect = element.getBoundingClientRect();
        return rect.left < 0 || rect.right > innerWidth || rect.bottom > innerHeight;
      }).map(element => element.id || element.className),
      // Uzun komut adı veya kısayol ikinci satıra düşerse satır yüksekliği aşılır.
      wrappedCommands: [...document.querySelectorAll('.command span')].filter(element => element.getClientRects()[0]?.height > 40).length,
      font: document.fonts.check("700 25px 'National Park'") && getComputedStyle(document.querySelector('.command')).fontFamily,
      state: document.querySelector('.panel').dataset.state
    });
    const waitForPaint = `new Promise(resolve => { if (document.readyState === 'complete') resolve(); else addEventListener('load', resolve, { once: true }); }).then(() => document.fonts.ready).then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve((${readMetrics.toString()})())))))`;
    const response = await send('Runtime.evaluate', { expression: waitForPaint, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails));
    const metrics = response.result.value;
    const name = 'popup-real';
    await fs.mkdir(output, { recursive: true });
    const screenshot = await send('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(path.join(output, `${name}.png`), Buffer.from(screenshot.data, 'base64'));
    await fs.writeFile(path.join(output, `${name}.json`), JSON.stringify(metrics, null, 2));
    console.log(JSON.stringify(metrics, null, 2));
    if ((metrics.width !== 568 || metrics.bodyWidth !== 568 || metrics.htmlWidth !== 568 || metrics.overflow || metrics.wrappedCommands || !String(metrics.font).includes('National Park') || metrics.contentHeight > metrics.height || metrics.clippedControls.length)) {
      throw new Error('Real extension popup geometry failed');
    }
  } finally {
    await browser.close();
    const tempRoot = path.resolve(root, 'dist') + path.sep;
    if (path.resolve(profile).startsWith(tempRoot) && path.basename(profile).startsWith('nfr-popup-check-')) {
      await fs.rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });

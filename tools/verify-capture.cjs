// Uzantıyı gerçek Chromium'da çalıştırır, yakalar ve çıkan dosyaları piksel düzeyinde denetler.
// Otomasyon simgeye tıklayıp activeTab izni alamadığı için geçici kopyaya <all_urls> izni eklenir (captureVisibleTab daha darını kabul etmez).
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const output = path.resolve(root, 'dist/test-artifacts');
const BAND = 100;
const bandColor = index => [(index * 5) % 256, (index * 11) % 256, 128];

const page = bands => `<!DOCTYPE html><meta charset="utf-8"><title>Yakalama testi</title>
<style>body{margin:0;font:16px sans-serif}.band{height:${BAND}px;color:#fff;padding-left:60px;box-sizing:border-box}
header{position:sticky;top:0;height:0;z-index:2}header b{position:absolute;right:0;width:80px;height:40px;background:#f0f}
aside{position:fixed;right:0;bottom:0;width:50px;height:50px;background:#0ff}img{width:80px;height:60px;display:block}</style>
<header><b></b></header><aside></aside><main></main>
<script>
const main = document.querySelector('main');
const color = ${bandColor};
function add(from, to) { for (let i = from; i < to; i++) { const e = document.createElement('div'); e.className = 'band'; e.style.background = 'rgb(' + color(i) + ')'; e.textContent = i; if (i % 9 === 4) { const image = new Image(); image.loading = 'lazy'; image.src = '/slow.svg?' + i; e.append(image); } main.append(e); } }
add(0, ${bands});
// Sona yaklaşınca bir kez uzayan sayfa
if (location.hash === '#grow') { let grown = false; addEventListener('scroll', () => { if (!grown && scrollY > 1500) { grown = true; setTimeout(() => add(${bands}, ${bands} + 10), 100); } }); }
</script>`;

// Sayfanın değil, içindeki bir panelin kaydığı düzenler.
const PANEL_BANDS = 30;
const panelPage = kind => `<!DOCTYPE html><meta charset="utf-8"><title>Panel testi</title>
<style>*{box-sizing:border-box}html,body{margin:0;height:100%;font:16px sans-serif}.band{height:${BAND}px;flex:none;color:#fff;padding-left:60px}
#app{position:fixed;inset:0;display:flex;background:#222}nav{width:220px;overflow:auto;color:#fff}nav p{height:300px}
#wrap{position:relative;flex:1;margin:51px 13px 17px 0}#panel{height:100%;overflow-y:auto;border:3px solid #f00;scroll-behavior:smooth}
#bar{position:absolute;top:0;left:0;right:0;height:60px;background:#f0f;z-index:2}#fab{position:fixed;left:240px;bottom:40px;width:90px;height:90px;background:#0ff;z-index:3}
.reverse #panel{display:flex;flex-direction:column-reverse}
.body{overflow:hidden}.body body{overflow-y:auto}</style><body>
${kind === 'body' ? '' : '<div id="app"><nav><p>1<p>2<p>3<p>4<p>5</nav><div id="wrap"><div id="bar"></div><div id="panel"></div></div><div id="fab"></div></div>'}
<script>
const kind = '${kind}';
document.documentElement.className = kind;
const color = ${bandColor};
const panel = document.getElementById('panel') || document.body;
const make = i => { const e = document.createElement('div'); e.className = 'band'; e.style.background = 'rgb(' + color(i) + ')'; e.textContent = i; return e; };
const bands = Array.from({ length: ${PANEL_BANDS} }, (_, i) => make(i));
if (kind === 'reverse') bands.reverse();
panel.append(...bands);
if (kind === 'history') {
  panel.scrollTo({ top: 1e6, behavior: 'instant' });
  let loaded = false;
  // İkinci kare civarında üste eski mesajlar eklenir.
  panel.addEventListener('scroll', () => { if (!loaded && panel.scrollTop > 300 && panel.scrollTop < 1200) { loaded = true; setTimeout(() => panel.prepend(...[200, 201, 202, 203].map(make)), 50); } });
}
window.startTop = panel.scrollTop;
</script>`;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function startServer() {
  const server = http.createServer((request, response) => {
    if (request.url.startsWith('/slow.svg')) {
      return setTimeout(() => {
        response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        response.end('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#00ff00"/></svg>');
      }, 700);
    }
    response.writeHead(200, { 'Content-Type': 'text/html' });
    const panel = new URL(request.url, 'http://x').searchParams.get('panel');
    if (panel) return response.end(panelPage(panel));
    response.end(page(Number(new URL(request.url, 'http://x').searchParams.get('bands')) || 40));
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function launch(scale) {
  await fs.mkdir(path.join(root, 'dist'), { recursive: true });
  const profile = await fs.mkdtemp(path.join(root, 'dist', 'nfr-capture-check-'));
  const extension = path.join(profile, 'extension');
  await fs.mkdir(extension);
  for (const item of ['_locales', 'background', 'content', 'editor', 'fonts', 'icons', 'lib', 'offscreen', 'popup', 'utils']) {
    await fs.cp(path.join(root, item), path.join(extension, item), { recursive: true });
  }
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  await fs.writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
  const downloads = path.join(profile, 'downloads');
  const browserData = path.join(profile, 'data');
  await fs.mkdir(downloads);
  await fs.mkdir(path.join(browserData, 'Default'), { recursive: true });
  await fs.writeFile(path.join(browserData, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false } }));
  const browser = await chromium.launchPersistentContext(browserData, {
    downloadsPath: downloads,
    channel: 'chromium',
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}),
    headless: true,
    viewport: null,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, `--force-device-scale-factor=${scale}`, '--window-size=1280,900']
  });
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const close = async () => {
    await browser.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  return { browser, worker, close };
}

// Eylemden sonra başlayan indirmeleri tamamlanınca okur.
async function collect(worker, action, count = 1) {
  const known = await worker.evaluate(async () => (await chrome.downloads.search({})).map(item => item.id));
  await action();
  for (let attempt = 0; attempt < 500; attempt++) {
    const items = await worker.evaluate(async ids => (await chrome.downloads.search({ orderBy: ['startTime'] })).filter(item => !ids.includes(item.id)), known);
    const snapshot = await worker.evaluate(() => captureSnapshot);
    if (!items.length && snapshot?.action === 'captureError') throw new Error(`Yakalama başarısız: ${snapshot.error}`);
    const failed = items.find(item => item.state === 'interrupted');
    if (failed) throw new Error(`İndirme kesildi: ${failed.error}`);
    if (items.length >= count && items.every(item => item.state === 'complete')) {
      return Promise.all(items.map(async item => ({ mime: item.mime, data: await fs.readFile(item.filename) })));
    }
    await wait(100);
  }
  throw new Error(`İndirme tamamlanmadı: ${JSON.stringify(await worker.evaluate(() => captureSnapshot))}`);
}

function readPixels(tab, file, points) {
  return tab.evaluate(async ({ data, mime, points }) => {
    const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: mime }));
    const canvas = new OffscreenCanvas(1, 1);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const pixels = points.map(([x, y]) => {
      context.clearRect(0, 0, 1, 1);
      context.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    });
    return { width: image.width, height: image.height, pixels };
  }, { data: file.data.toString('base64'), mime: file.mime, points });
}

async function assertBands(tab, file, { from, to, scale, offset = 0, tolerance = 0 }) {
  const indexes = Array.from({ length: to - from }, (_, index) => from + index);
  const result = await readPixels(tab, file, indexes.map(index => [20 * scale, (index * BAND + BAND / 2) * scale - offset]));
  result.pixels.forEach((pixel, position) => bandColor(indexes[position]).forEach((value, channel) => {
    assert.ok(Math.abs(pixel[channel] - value) <= tolerance, `Bant ${indexes[position]}: ${pixel} yerine ${bandColor(indexes[position])} bekleniyordu`);
  }));
  return result;
}

const start = (worker, kind, options) => worker.evaluate(([kind, options]) => startCapture(kind, options), [kind, options]);

async function verifyEverydayUse(url) {
  const scale = 1.25;
  const { browser, worker, close } = await launch(scale);
  try {
    const shortcuts = await worker.evaluate(async () => (await chrome.commands.getAll()).filter(command => command.name.startsWith('capture-')).map(command => command.shortcut));
    assert.ok(shortcuts.length === 3 && shortcuts.every(Boolean), 'Önerilen kısayollardan biri Chrome tarafından kullanılıyor');

    const tab = await browser.newPage();
    const open = async hash => { await tab.goto('about:blank'); await tab.goto(`${url}/?bands=40${hash}`); await tab.bringToFront(); };

    await open('#grow');
    const began = Date.now();
    const [full, jpeg, pdf, zip] = await collect(worker, () => start(worker, 'full', { formats: ['png', 'jpeg', 'pdf'], downloadMerged: true, downloadIndividual: true }), 4);
    const elapsed = Date.now() - began;
    const { height } = await assertBands(tab, full, { from: 0, to: 50, scale });
    assert.equal(height, 50 * BAND * scale);
    await assertBands(tab, jpeg, { from: 0, to: 50, scale, tolerance: 6 });
    assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
    assert.equal(zip.data.subarray(0, 2).toString(), 'PK');
    const lazy = await readPixels(tab, full, [4, 13, 22, 31].map(index => [100 * scale, (index * BAND + 50) * scale]));
    lazy.pixels.forEach(pixel => assert.deepEqual(pixel.slice(0, 3), [0, 255, 0], 'Geç yüklenen görsel eksik'));
    const frames = await worker.evaluate(() => captureSnapshot);
    assert.equal(frames.warning, '');
    assert.equal(await tab.evaluate(() => document.querySelectorAll('[id^="__ss-"], [data-nfr-capture-fixed], [data-nfr-capture-sticky]').length), 0);
    console.log(`Tam sayfa: uzayan sayfa, PNG/JPG/PDF/ZIP ve geç yüklenen görseller doğru (${(elapsed / 1000).toFixed(1)} sn).`);

    await open('');
    await tab.evaluate(() => scrollTo(0, 1000));
    const [visible] = await collect(worker, () => start(worker, 'visible', { formats: ['png'] }));
    const viewport = await tab.evaluate(() => [innerWidth, innerHeight]);
    const seen = await assertBands(tab, visible, { from: 10, to: 15, scale, offset: 1000 * scale });
    assert.ok(Math.abs(seen.height - viewport[1] * scale) <= 1);
    console.log('Görünen alan: yalnızca ekrandaki bölüm kaydedildi.');

    const [area] = await collect(worker, async () => {
      await start(worker, 'area', { formats: ['png'], mode: 'rectangle' });
      await tab.mouse.move(10, 110);
      await tab.mouse.down();
      await tab.mouse.move(200, 250, { steps: 4 });
      await tab.screenshot({ path: path.join(output, 'area-selection.png') });
      await tab.mouse.move(210, 310);
      await tab.mouse.up();
    });
    const selected = await readPixels(tab, area, [[5, 40 * scale], [5, 140 * scale]]);
    assert.deepEqual([selected.width, selected.height], [200 * scale, 200 * scale]);
    assert.deepEqual(selected.pixels.map(pixel => pixel.slice(0, 3)), [bandColor(11), bandColor(12)]);
    await start(worker, 'area', { formats: ['png'], mode: 'freeform' });
    await tab.keyboard.press('Escape');
    await wait(200);
    assert.equal((await worker.evaluate(() => captureSnapshot)).action, 'selectionCancelled');
    console.log('Alan seçimi: sınırlar doğru, Esc iptal ediyor.');

    await verifyEditor(browser, worker, tab, scale);

    await open('');
    const other = await browser.newPage();
    await tab.bringToFront();
    const before = await worker.evaluate(async () => (await chrome.downloads.search({})).map(item => item.id));
    await start(worker, 'full', { formats: ['png'] });
    await wait(1200);
    await other.bringToFront();
    await wait(500);
    assert.equal((await worker.evaluate(() => captureSnapshot)).action, 'captureError');
    assert.deepEqual(await worker.evaluate(async () => (await chrome.downloads.search({})).map(item => item.id)), before);
    console.log('Tab switch correctly aborted capture; no file created.');
  } finally {
    await close();
  }
}

async function verifyEditor(browser, worker, tab, scale) {
  await tab.evaluate(() => scrollTo(0, 0));
  const opened = browser.waitForEvent('page');
  await start(worker, 'full', { formats: ['png'], openEditor: true });
  const editor = await opened;
  const problems = [];
  editor.on('pageerror', error => problems.push(error.message));
  await editor.waitForFunction(() => document.getElementById('status').textContent.startsWith('Düzenle'));
  assert.match(await editor.textContent('#dimensions'), new RegExp(`× ${(40 * BAND * scale).toLocaleString('tr-TR')} px`));
  const box = await editor.locator('#scroller').boundingBox();
  const sheet = await editor.locator('#sheet').boundingBox();
  const zoom = await editor.evaluate(() => document.getElementById('sheet').getBoundingClientRect().height) / (40 * BAND * scale);
  const drag = async (tool, x1, y1, x2, y2) => {
    await editor.check(`input[name="tool"][value="${tool}"]`, { force: true });
    await editor.mouse.move(sheet.x + x1, sheet.y + y1);
    await editor.mouse.down();
    await editor.mouse.move(sheet.x + (x1 + x2) / 2, sheet.y + (y1 + y2) / 2, { steps: 3 });
    await editor.mouse.move(sheet.x + x2, sheet.y + y2);
    await editor.mouse.up();
  };
  await drag('fill', 20, 20, 120, 80);
  await drag('arrow', 420, 260, 220, 140);
  await drag('frame', 440, 230, 640, 310);
  await drag('pen', 200, 330, 400, 380);
  await drag('highlight', 40, 220, 200, 260);
  await drag('mosaic', 40, 110, 180, 190);
  await editor.check('input[name="tool"][value="text"]', { force: true });
  await editor.mouse.click(sheet.x + 460, sheet.y + 270);
  await editor.keyboard.type('Şöyle bir not');
  await editor.keyboard.press('Enter');
  assert.ok(sheet.y + 400 < box.y + box.height);
  await editor.screenshot({ path: path.join(output, 'editor.png') });

  const point = [50 / zoom, 50 / zoom];
  const [annotated] = await collect(worker, () => editor.click('#download'));
  const marked = await readPixels(tab, annotated, [point, [180 / zoom, 240 / zoom]]);
  assert.ok(marked.pixels[1][0] > 90, 'Vurgulama koyu zeminde görünmüyor');
  assert.deepEqual(marked.pixels[0].slice(0, 3), [0x11, 0x14, 0x19]);
  assert.equal(marked.height, 40 * BAND * scale);

  for (let index = 0; index < 7; index++) await editor.keyboard.press('Control+z');
  assert.ok(await editor.isDisabled('#undo'));
  const [clean] = await collect(worker, () => editor.keyboard.press('Control+s'));
  await assertBands(tab, clean, { from: 0, to: 40, scale });

  await drag('crop', 20, 100, 320, 300);
  const cropped = (await editor.textContent('#dimensions')).replace(/\./g, '').match(/\d+/g).map(Number);
  assert.ok(Math.abs(cropped[0] - 300 / zoom) <= 3 && Math.abs(cropped[1] - 200 / zoom) <= 3);
  await editor.check('input[name="format"][value="pdf"]', { force: true });
  const [pdf] = await collect(worker, () => editor.click('#download'));
  assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
  await browser.grantPermissions(['clipboard-read']);
  await editor.click('#copy');
  await editor.waitForFunction(() => document.getElementById('status').textContent.includes('Panoya kopyalandı'));
  const copied = await editor.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const image = await createImageBitmap(await item.getType('image/png'));
    return [image.width, image.height];
  });
  assert.deepEqual(copied, cropped);
  assert.deepEqual(problems, []);
  await editor.close();
  console.log('Düzenleyici: çizim, geri alma, kırpma, PNG/PDF indirme ve pano çalışıyor.');
}

async function verifyInnerPanels(url) {
  const scale = 1.25;
  const { browser, worker, close } = await launch(scale);
  try {
    const tab = await browser.newPage();
    for (const kind of ['mail', 'reverse', 'history', 'body']) {
      await tab.goto(`${url}/?panel=${kind}`);
      await tab.bringToFront();
      const [image] = await collect(worker, () => start(worker, 'full', { formats: ['png'] }));
      if (kind === 'mail') await fs.writeFile(path.join(output, 'inner-panel.png'), image.data);
      const expected = await tab.evaluate(() => (document.getElementById('panel') || document.body).clientWidth);
      const { width, height } = await assertBands(tab, image, { from: 0, to: PANEL_BANDS, scale });
      // Kesirli ölçekte panelin kenarındaki yarım pikseller dışarıda bırakılır.
      assert.ok(Math.abs(height - PANEL_BANDS * BAND * scale) <= 2, `${kind}: yükseklik ${height}`);
      // Hiçbir satırda kenarlık (kırmızı) veya panelin üstündeki öğeler (mor, camgöbeği) görünmemeli.
      for (const x of [0, 200, width - 1]) {
        const column = await readPixels(tab, image, Array.from({ length: height }, (_, y) => [x, y]));
        column.pixels.forEach(([red, green, blue], y) => assert.ok(!(red > 170 && green < 90) && !(red < 40 && green > 200 && blue > 200), `${kind}: ${x},${y} noktasında yabancı piksel ${[red, green, blue]}`));
      }
      // Yakalama sırasında gizlenen kaydırma çubuğu kadar geniş olabilir.
      assert.ok(width >= Math.floor(expected * scale) - 2 && width <= (expected + 20) * scale, `${kind}: genişlik ${width}`);
      const right = await readPixels(tab, image, Array.from({ length: PANEL_BANDS }, (_, index) => [width - 3, (index * BAND + 50) * scale]));
      right.pixels.forEach((pixel, index) => assert.deepEqual(pixel.slice(0, 3), bandColor(index), `${kind}: sağ kenar, bant ${index}`));
      if (kind === 'history') assert.equal(await tab.evaluate(() => document.querySelectorAll('.band').length), PANEL_BANDS + 4, 'Eski mesajlar yakalama sırasında yüklenmedi');
      const left = await tab.evaluate(() => ({
        marks: document.querySelectorAll('[id^="__ss-"], [data-nfr-capture-panel], [data-nfr-capture-overlay], [data-nfr-capture-fixed]').length,
        top: (document.getElementById('panel') || document.body).scrollTop,
        end: (panel => panel.scrollHeight - panel.clientHeight)(document.getElementById('panel') || document.body),
        startTop
      }));
      assert.equal(left.marks, 0);
      assert.ok(Math.abs(left.top - (kind === 'history' ? left.end : left.startTop)) <= 1, `${kind}: kaydırma konumu geri yüklenmedi`);
    }
    console.log('Kayan panel: web posta, ters sohbet, geçmişi yüklenen sohbet ve body kaydırması doğru.');
  } finally {
    await close();
  }
}

async function verifyVeryLongPage(url) {
  const scale = 2;
  const { browser, worker, close } = await launch(scale);
  try {
    const tab = await browser.newPage();
    await tab.goto(`${url}/?bands=600`);
    const [viewportWidth, viewportHeight] = await tab.evaluate(() => [innerWidth, innerHeight]);
    const width = viewportWidth * scale;
    const frameHeight = viewportHeight * scale;
    const maxFrames = Math.min(50, Math.floor(96_000_000 / (width * frameHeight)));
    const expected = Math.min(600 * BAND * scale, maxFrames * frameHeight);
    const partHeight = Math.min(32767, Math.floor(48_000_000 / width));
    const expectedParts = Math.ceil(expected / partHeight);
    const files = await collect(worker, () => start(worker, 'full', { formats: ['png'] }), expectedParts);
    let offset = 0;
    for (const file of files) {
      const { height } = await readPixels(tab, file, []);
      assert.ok(height <= partHeight);
      await assertBands(tab, file, { from: Math.ceil(offset / scale / BAND), to: Math.floor((offset + height) / scale / BAND), scale, offset });
      offset += height;
    }
    assert.equal(offset, expected);
    if (600 * BAND * scale > expected) assert.ok((await worker.evaluate(() => captureSnapshot)).warning);
    console.log('Bounded long page: ' + expected + ' pixels in ' + files.length + ' parts.');
  } finally {
    await close();
  }
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = await startServer();
  const url = `http://127.0.0.1:${server.address().port}`;
  const results = await Promise.allSettled([verifyEverydayUse(url), verifyInnerPanels(url), verifyVeryLongPage(url)]);
  server.closeAllConnections();
  server.close();
  for (const { reason } of results) if (reason) { console.error(reason); process.exitCode = 1; }
})();

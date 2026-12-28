const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const messages = JSON.parse(fs.readFileSync(path.join(root, '_locales/tr/messages.json'), 'utf8'));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.ttf': 'font/ttf' };

const simulation = `
// Yakalanmış ekran yerine geçen basit örnek sayfa.
function samplePage(index) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 400 });
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 640, 400);
  context.fillStyle = ['#2f6fb3', '#b3582f', '#5b8a3c', '#7a5aa8', '#b38f2f'][index % 5];
  context.fillRect(60, 40, 520, 130);
  context.fillStyle = '#8b9491';
  for (let row = 0; row < 8; row++) context.fillRect(60, 200 + row * 22, 520 - (row * 67) % 180, 7);
  return canvas.toDataURL('image/jpeg');
}
const listeners = [];
const messages = ${JSON.stringify(messages)};
const frame = index => ({ image: samplePage(index), top: index * 800, height: 800, pageWidth: 1280, pageHeight: 4000, dpr: 1 });
let timer;
window.chrome = {
  i18n: { getMessage: key => messages[key]?.message || '' },
  storage: { local: {
    get: (keys, callback) => callback(JSON.parse(localStorage.getItem('preview-settings') || '{}')),
    set: (values, callback) => { localStorage.setItem('preview-settings', JSON.stringify(values)); callback(); }
  } },
  tabs: {
    query: async () => [{ id: 1, windowId: 1, url: 'https://ornek-sayfa.com/yazi' }],
    captureVisibleTab: async () => samplePage(0),
    sendMessage: async () => ({ width: 1280, height: 4000, viewportHeight: 800, scrollY: 0, dpr: 1 })
  },
  windows: { get: async () => ({ focused: true }) },
  scripting: { executeScript: async () => [] },
  downloads: { show() {} },
  commands: { getAll: callback => callback([
    { name: 'capture-full', shortcut: 'Alt+Shift+S' }, { name: 'capture-visible', shortcut: 'Alt+Shift+G' }, { name: 'capture-area', shortcut: 'Alt+Shift+E' }
  ]) },
  runtime: {
    id: 'development-preview', getURL: file => location.origin + '/' + file,
    onMessage: { addListener: listener => listeners.push(listener) },
    sendMessage: async message => {
      if (message.action === 'getCaptureState') return null;
      if (message.action === 'captureArea') return { success: false, error: 'Önizleme: alan seçimi Chrome uzantısında çalışır.' };
      if (message.action === 'captureVisible') setTimeout(() => listeners.forEach(listener => listener({ action: 'captureComplete' }, { id: 'development-preview' })), 500);
      if (message.action === 'captureFullPage') {
        let step = 0;
        clearInterval(timer);
        timer = setInterval(() => {
          step++;
          const update = step < 5
            ? { action: 'captureProgress', status: 'capturing', progress: step * 20, captureIndex: step - 1, totalCaptures: 5, frame: frame(step - 1) }
            : step === 5 ? { action: 'captureProgress', status: 'processing', frame: frame(4) }
            : { action: 'captureComplete', output: { width: 1280, height: 4000, files: ['PNG'], downloadId: 1 } };
          listeners.forEach(listener => listener(update, { id: 'development-preview' }));
          if (step === 6) clearInterval(timer);
        }, 700);
      }
      if (message.action === 'stopCapture') {
        clearInterval(timer);
        listeners.forEach(listener => listener({ action: 'captureComplete' }, { id: 'development-preview' }));
      }
      return { success: true };
    }
  }
};
document.addEventListener('DOMContentLoaded', () => {
  document.title = 'Geliştirme önizlemesi · API simülasyonu';
  const label = document.createElement('p');
  label.textContent = 'Geliştirme önizlemesi · Chrome API simülasyonu';
  label.style.cssText = 'margin:0;padding:8px 20px;color:#b9d6cc;font-size:12px';
  document.body.append(label);
});
`;

const allowedFiles = new Set(['/popup/popup.html','/popup/popup.js','/popup/popup.css','/popup/stage.js','/utils/ruler.js',
  '/icons/mark.png','/icons/logo.png','/fonts/national-park-bold.ttf','/fonts/national-park-regular.ttf']);
function previewFile(pathname) {
  if (pathname === '/') pathname = '/popup/popup.html';
  if (!allowedFiles.has(pathname)) return null;
  return path.join(root, pathname.slice(1));
}
if (require.main === module) http.createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405); return response.end(); }
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/') { response.writeHead(302, { Location: '/popup/popup.html' }); return response.end(); }
  if (url.pathname === '/__preview.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
    return response.end(simulation);
  }
  const file = previewFile(url.pathname);
  if (!file) { response.writeHead(404); return response.end('Not found'); }
  fs.readFile(file, (error, buffer) => {
    if (error) { response.writeHead(404); return response.end('Not found'); }
    let content = buffer;
    if (file.endsWith('popup.html')) content = buffer.toString('utf8').replace('<script src="popup.js', '<script src="/__preview.js"></script><script src="popup.js');
    response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(content);
  });
}).listen(4174, '127.0.0.1', () => console.log('Preview (simulated Chrome API): http://127.0.0.1:4174'));

module.exports = { previewFile };

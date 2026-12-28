const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const messages = JSON.parse(fs.readFileSync(path.join(root, '_locales/tr/messages.json'), 'utf8'));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.ttf': 'font/ttf' };

const simulation = `
const listeners = [];
const messages = ${JSON.stringify(messages)};
let timer;
window.chrome = {
  i18n: { getMessage: key => messages[key]?.message || '' },
  storage: { local: {
    get: (keys, callback) => callback(JSON.parse(localStorage.getItem('preview-settings') || '{}')),
    set: (values, callback) => { localStorage.setItem('preview-settings', JSON.stringify(values)); callback(); }
  } },
  runtime: {
    id: 'development-preview',
    onMessage: { addListener: listener => listeners.push(listener) },
    sendMessage: async message => {
      if (message.action === 'getCaptureState') return null;
      if (message.action === 'captureArea') return { success: false, error: 'Önizleme: alan seçimi Chrome uzantısında çalışır.' };
      if (message.action === 'captureFullPage') {
        let step = 0;
        clearInterval(timer);
        timer = setInterval(() => {
          step++;
          const update = step < 5
            ? { action: 'captureProgress', status: 'capturing', progress: step * 20, captureIndex: step - 1, totalCaptures: 5 }
            : step === 5 ? { action: 'captureProgress', status: 'processing' }
            : { action: 'captureComplete' };
          listeners.forEach(listener => listener(update));
          if (step === 6) clearInterval(timer);
        }, 1000);
      }
      if (message.action === 'stopCapture') {
        clearInterval(timer);
        listeners.forEach(listener => listener({ action: 'captureComplete' }));
      }
      return { success: true };
    }
  }
};
document.addEventListener('DOMContentLoaded', () => {
  document.title = 'Geliştirme önizlemesi · API simülasyonu';
  const label = document.createElement('p');
  label.textContent = 'Geliştirme önizlemesi · Chrome API simülasyonu';
  label.style.cssText = 'margin:0;padding:8px 24px;color:#a5b0a7;font:10px Manrope,sans-serif;border-bottom:1px solid #343e37';
  document.body.append(label);
});
`;

const allowedFiles = new Set(['/popup/popup.html', '/popup/popup.js', '/popup/popup.css', '/icons/logo.png', '/fonts/manrope.ttf']);
function previewFile(pathname) {
  if (pathname === '/') pathname = '/popup/popup.html';
  if (!allowedFiles.has(pathname)) return null;
  return path.join(root, pathname.slice(1));
}

if (require.main === module) http.createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405); return response.end(); }
  const url = new URL(request.url, 'http://localhost');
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

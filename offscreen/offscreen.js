// Offscreen Document — PDF ve ZIP oluşturma
// jspdf ve jszip service worker'da çalışmadığı için offscreen document kullanıyoruz

const TRANSFER_CHUNK_SIZE = 1024 * 1024;
const MAX_TRANSFER_CHUNKS = 128;
const MAX_TRANSFER_CHARS = MAX_TRANSFER_CHUNKS * TRANSFER_CHUNK_SIZE;
const MAX_PIXELS = 48_000_000;
let busy = false;

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'exportData' || port.sender?.id !== chrome.runtime.id || port.sender.tab ||
      (port.sender.url && port.sender.url !== chrome.runtime.getURL('background/service_worker.js'))) return;
  let chunks = null;
  let received = 0;
  let connected = true;
  let processing = false;
  let ownsLock = false;
  let started = false;
  let transferTimeout;
  const fail = () => {
    chunks = null;
    connected = false;
    clearTimeout(transferTimeout);
    if (ownsLock && !processing) { busy = false; ownsLock = false; }
    port.postMessage({ success: false, error: 'Ge\u00e7ersiz veya fazla b\u00fcy\u00fck dosya aktar\u0131m\u0131' });
    port.disconnect();
  };
  port.onDisconnect.addListener(() => {
    connected = false; chunks = null;
    clearTimeout(transferTimeout);
    if (ownsLock && !processing) { busy = false; ownsLock = false; }
  });
  port.onMessage.addListener(message => {
    if (processing || !connected) return;
    if (!message || typeof message !== 'object') return fail();
    if (message.action === 'requestStart') {
      if (started || busy || !Number.isInteger(message.totalChunks) ||
          message.totalChunks < 1 || message.totalChunks > MAX_TRANSFER_CHUNKS) return fail();
      started = ownsLock = busy = true;
      transferTimeout = setTimeout(fail, 120000);
      chunks = new Array(message.totalChunks);
      received = 0;
      return;
    }
    if (message.action !== 'requestChunk' || !chunks || !Number.isInteger(message.index) ||
        message.index < 0 || message.index >= chunks.length || typeof message.data !== 'string' ||
        message.data.length > TRANSFER_CHUNK_SIZE) return fail();
    if (chunks[message.index] !== undefined) return;
    chunks[message.index] = message.data;
    if (++received !== chunks.length) return;
    processing = true;
    clearTimeout(transferTimeout);
    const data = chunks.join('');
    chunks = null;
    Promise.resolve().then(() => processExport(JSON.parse(data))).then(result => {
      if (connected) postChunkedResult(port, result);
    }).catch(error => {
      if (connected) port.postMessage({ success: false, error: error.message });
    }).finally(() => { busy = false; ownsLock = false; processing = false; });
  });
});

function validPage(page) {
  return page && Number.isInteger(page.width) && page.width >= 1 && page.width <= 32767 &&
    Number.isInteger(page.height) && page.height >= 1 && page.height <= 32767 &&
    page.width * page.height <= MAX_PIXELS && validData(page.dataUrl || page.pngDataUrl, 'image/png');
}
function validData(value, mime) {
  return typeof value === 'string' && value.length <= MAX_TRANSFER_CHARS &&
    value.startsWith('data:' + mime + ';base64,');
}

function processExport(request) {
  if (!request || typeof request !== 'object') throw new Error('Ge\u00e7ersiz dosya iste\u011fi');
  if (request.action === 'createPdf' && validPage(request))
    return createPdf(request.pngDataUrl, request.width, request.height);
  if (request.action === 'createMultiPagePdf' && Array.isArray(request.pages) &&
      request.pages.length > 0 && request.pages.length <= 50 && request.pages.every(validPage) &&
      request.pages.reduce((sum, page) => sum + page.width * page.height, 0) <= MAX_PIXELS)
    return createMultiPagePdf(request.pages);
  if (request.action === 'createZip' && Array.isArray(request.files) &&
      request.files.length > 0 && request.files.length <= 100 &&
      request.files.every(file => file && typeof file.name === 'string' && /^[a-zA-Z0-9_-]{1,140}\.(png|pdf)$/.test(file.name) &&
        validData(file.data, file.name.endsWith('.png') ? 'image/png' : 'application/pdf')) &&
      new Set(request.files.map(file => file.name)).size === request.files.length)
    return createZip(request.files);
  throw new Error('Ge\u00e7ersiz veya fazla b\u00fcy\u00fck dosya iste\u011fi');
}

function postChunkedResult(port, data) {
  if (typeof data !== 'string' || data.length > MAX_TRANSFER_CHARS) throw new Error('Dosya \u00e7ok b\u00fcy\u00fck');
  const totalChunks = Math.ceil(data.length / TRANSFER_CHUNK_SIZE);
  port.postMessage({ action: 'resultStart', totalChunks });
  for (let index = 0; index < totalChunks; index++) {
    port.postMessage({ action: 'resultChunk', index, data: data.slice(index * TRANSFER_CHUNK_SIZE, (index + 1) * TRANSFER_CHUNK_SIZE) });
  }
}

async function createPdf(pngDataUrl, imgWidth, imgHeight) {
  var jsPDFConstructor;
  if (typeof jspdf !== 'undefined' && jspdf.jsPDF) {
    jsPDFConstructor = jspdf.jsPDF;
  } else if (typeof window.jspdf !== 'undefined' && window.jspdf.jsPDF) {
    jsPDFConstructor = window.jspdf.jsPDF;
  } else {
    console.error('[Offscreen] jsPDF not loaded. jspdf:', typeof jspdf, 'window.jspdf:', typeof window.jspdf);
    throw new Error('jsPDF yüklenemedi');
  }

  var orientation = imgWidth > imgHeight ? 'l' : 'p';

  var pdf = new jsPDFConstructor({
    orientation: orientation,
    unit: 'px',
    format: [imgWidth, imgHeight],
    hotfixes: ['px_scaling'],
    compress: true  // PDF sıkıştırma
  });

  // Kaynak PNG verisini kayıpsız olarak ekle
  pdf.addImage(pngDataUrl, 'PNG', 0, 0, imgWidth, imgHeight, undefined, 'FAST');

  var pdfBlob = pdf.output('blob');
  if (pdfBlob.size > 96 * 1024 * 1024) throw new Error('PDF \u00e7ok b\u00fcy\u00fck');
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() { resolve(reader.result); };
    reader.onerror = reject;
    reader.readAsDataURL(pdfBlob);
  });
}

async function createZip(files) {
  if (typeof JSZip === 'undefined') {
    console.error('[Offscreen] JSZip not loaded');
    throw new Error('JSZip yüklenemedi');
  }

  var zip = new JSZip();

  // Her dosyayı ZIP'e ekle
  for (var i = 0; i < files.length; i++) {
    var file = files[i];
    // Data URL'den base64 kısmını al
    var base64Data = file.data.split(',')[1];
    zip.file(file.name, base64Data, { base64: true });
  }

  // ZIP'i blob olarak oluştur (compression: DEFLATE, level: 6)
  var zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  if (zipBlob.size > 96 * 1024 * 1024) throw new Error('ZIP \u00e7ok b\u00fcy\u00fck');

  // Blob'u data URL'e çevir
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() { resolve(reader.result); };
    reader.onerror = reject;
    reader.readAsDataURL(zipBlob);
  });
}

async function createMultiPagePdf(pages) {
  var jsPDFConstructor;
  if (typeof jspdf !== 'undefined' && jspdf.jsPDF) {
    jsPDFConstructor = jspdf.jsPDF;
  } else if (typeof window.jspdf !== 'undefined' && window.jspdf.jsPDF) {
    jsPDFConstructor = window.jspdf.jsPDF;
  } else {
    console.error('[Offscreen] jsPDF not loaded for multi-page');
    throw new Error('jsPDF yüklenemedi');
  }

  // İlk sayfanın boyutlarını kullan
  var firstPage = pages[0];
  var orientation = firstPage.width > firstPage.height ? 'l' : 'p';

  var pdf = new jsPDFConstructor({
    orientation: orientation,
    unit: 'px',
    format: [firstPage.width, firstPage.height],
    hotfixes: ['px_scaling'],
    compress: true  // PDF sıkıştırma
  });

  // İlk sayfayı ekle
  pdf.addImage(firstPage.dataUrl, 'PNG', 0, 0, firstPage.width, firstPage.height, undefined, 'FAST');

  // Diğer sayfaları ekle
  for (var i = 1; i < pages.length; i++) {
    var page = pages[i];
    pdf.addPage([page.width, page.height], page.width > page.height ? 'l' : 'p');
    pdf.addImage(page.dataUrl, 'PNG', 0, 0, page.width, page.height, undefined, 'FAST');
  }

  var pdfBlob = pdf.output('blob');
  if (pdfBlob.size > 96 * 1024 * 1024) throw new Error('PDF \u00e7ok b\u00fcy\u00fck');
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() { resolve(reader.result); };
    reader.onerror = reject;
    reader.readAsDataURL(pdfBlob);
  });
}

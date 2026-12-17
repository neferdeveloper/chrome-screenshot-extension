// Offscreen Document — PDF ve ZIP oluşturma
// jspdf ve jszip service worker'da çalışmadığı için offscreen document kullanıyoruz

const TRANSFER_CHUNK_SIZE = 1024 * 1024;

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'exportData') return;
  let chunks = null;
  let received = 0;
  let connected = true;
  let processing = false;
  port.onDisconnect.addListener(() => { connected = false; chunks = null; });
  port.onMessage.addListener(message => {
    if (processing || !connected) return;
    if (message.action === 'requestStart' && Number.isInteger(message.totalChunks) && message.totalChunks > 0) {
      chunks = new Array(message.totalChunks);
      received = 0;
      return;
    }
    if (message.action !== 'requestChunk') return;
    if (!chunks || !Number.isInteger(message.index) || message.index < 0 || message.index >= chunks.length || typeof message.data !== 'string') {
      port.postMessage({ success: false, error: 'Geçersiz dosya aktarımı' });
      return;
    }
    if (chunks[message.index] !== undefined) return;
    chunks[message.index] = message.data;
    if (++received !== chunks.length) return;
    processing = true;
    const data = chunks.join('');
    chunks = null;
    Promise.resolve().then(() => processExport(JSON.parse(data))).then(result => {
      if (connected) postChunkedResult(port, result);
    }).catch(error => {
      if (connected) port.postMessage({ success: false, error: error.message });
    });
  });
});

function processExport(request) {
  if (request.action === 'createPdf') return createPdf(request.pngDataUrl, request.width, request.height);
  if (request.action === 'createMultiPagePdf') return createMultiPagePdf(request.pages);
  if (request.action === 'createZip') return createZip(request.files);
  throw new Error('Bilinmeyen dosya işlemi');
}

function postChunkedResult(port, data) {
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
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() { resolve(reader.result); };
    reader.onerror = reject;
    reader.readAsDataURL(pdfBlob);
  });
}

/**
 * PDF oluşturma modülü
 * A4 sayfalarına bölerek çok sayfalı PDF oluşturma işlevselliği sağlar.
 * Gereksinimler: 4.1, 4.2, 4.3
 */

// A4 boyutları (mm)
const A4_WIDTH = 210;
const A4_HEIGHT = 297;

/**
 * Verilen canvas boyutları için gereken PDF sayfa sayısını hesaplar
 * @param {number} canvasWidth - Canvas genişliği (px)
 * @param {number} canvasHeight - Canvas yüksekliği (px)
 * @returns {number} Gereken sayfa sayısı
 */
function calculatePdfPageCount(canvasWidth, canvasHeight) {
  const imgHeight = (canvasHeight * A4_WIDTH) / canvasWidth;
  return Math.ceil(imgHeight / A4_HEIGHT);
}

/**
 * Uzun görüntüyü A4 sayfalarına bölerek PDF oluşturur
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas - Kaynak canvas
 * @returns {Promise<Blob>} PDF blob
 */
async function createMultiPagePdf(canvas) {
  const { jsPDF } = jspdf;
  const pdf = new jsPDF('p', 'mm', 'a4');
  const pageWidth = A4_WIDTH;
  const pageHeight = A4_HEIGHT;

  const imgWidth = pageWidth;
  const imgHeight = (canvas.height * pageWidth) / canvas.width;

  let heightLeft = imgHeight;
  let position = 0;

  // İlk sayfa
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, position, imgWidth, imgHeight);
  heightLeft -= pageHeight;

  // Sonraki sayfalar
  while (heightLeft > 0) {
    position -= pageHeight;
    pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, position, imgWidth, imgHeight);
    heightLeft -= pageHeight;
  }

  return pdf.output('blob');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { calculatePdfPageCount, createMultiPagePdf, A4_WIDTH, A4_HEIGHT };
}

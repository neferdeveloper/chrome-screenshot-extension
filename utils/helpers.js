/**
 * screenshot_YYYY-MM-DD_HH-mm-ss formatında dosya adı üretir
 * @param {Date} date - Tarih nesnesi
 * @param {string} extension - Dosya uzantısı ('png' veya 'pdf')
 * @returns {string} Formatlanmış dosya adı
 */
function generateFilename(date, extension) {
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const timeStr = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `screenshot_${dateStr}_${timeStr}.${extension}`;
}

/**
 * Nokta dizisinden minimum sınırlayıcı dikdörtgen hesaplar
 * @param {Array<{x: number, y: number}>} points - Nokta dizisi
 * @returns {{x: number, y: number, width: number, height: number}} Sınırlayıcı dikdörtgen
 */
function calculateBoundingBox(points) {
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { generateFilename, calculateBoundingBox };
}

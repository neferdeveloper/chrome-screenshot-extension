/**
 * Birleştirme boyutlarını hesaplayan saf yardımcı fonksiyon
 * @param {number} viewportWidth - Görüntü alanı genişliği
 * @param {number} viewportHeight - Görüntü alanı yüksekliği
 * @param {number} totalHeight - Sayfa toplam yüksekliği
 * @param {number} captureCount - Yakalanan parça sayısı
 * @returns {{width: number, height: number, numCaptures: number}} Birleştirme boyutları
 */
function calculateStitchDimensions(viewportWidth, viewportHeight, totalHeight, captureCount) {
  return {
    width: viewportWidth,
    height: totalHeight,
    numCaptures: captureCount
  };
}

/**
 * Yakalanan viewport parçalarını tek bir canvas üzerinde birleştirir
 * @param {string[]} captures - Base64 data URL dizisi
 * @param {number} viewportWidth - Görüntü alanı genişliği
 * @param {number} viewportHeight - Görüntü alanı yüksekliği
 * @param {number} totalHeight - Sayfa toplam yüksekliği
 * @returns {Promise<OffscreenCanvas>} Birleştirilmiş canvas
 */
async function stitchCaptures(captures, viewportWidth, viewportHeight, totalHeight) {
  const canvas = new OffscreenCanvas(viewportWidth, totalHeight);
  const ctx = canvas.getContext('2d');

  for (let i = 0; i < captures.length; i++) {
    const img = await createImageBitmap(await fetch(captures[i]).then(r => r.blob()));
    const y = i * viewportHeight;
    const remainingHeight = totalHeight - y;

    if (remainingHeight < viewportHeight) {
      // Son parça: sadece kalan yükseklik kadar çiz
      const sourceY = viewportHeight - remainingHeight;
      ctx.drawImage(img, 0, sourceY, viewportWidth, remainingHeight, 0, y, viewportWidth, remainingHeight);
    } else {
      ctx.drawImage(img, 0, y);
    }
  }

  return canvas;
}

/**
 * Kırpma boyutlarını hesaplayan saf yardımcı fonksiyon
 * @param {{x: number, y: number, width: number, height: number}} bounds - Kırpma sınırları
 * @returns {{width: number, height: number}} Kırpılmış görüntü boyutları
 */
function calculateCropDimensions(bounds) {
  return { width: bounds.width, height: bounds.height };
}

/**
 * Kaynak görüntüyü verilen sınırlara göre kırpar
 * @param {OffscreenCanvas} sourceCanvas - Kaynak canvas
 * @param {{x: number, y: number, width: number, height: number}} bounds - Kırpma sınırları
 * @param {Array<{x: number, y: number}>|null} path - Serbest çizim yolu (null ise dikdörtgen kırpma)
 * @returns {OffscreenCanvas} Kırpılmış canvas
 */
function cropImage(sourceCanvas, bounds, path) {
  const canvas = new OffscreenCanvas(bounds.width, bounds.height);
  const ctx = canvas.getContext('2d');

  if (path && path.length > 0) {
    // Serbest çizim: clip path kullanarak kırpma
    ctx.beginPath();
    ctx.moveTo(path[0].x - bounds.x, path[0].y - bounds.y);
    for (let i = 1; i < path.length; i++) {
      ctx.lineTo(path[i].x - bounds.x, path[i].y - bounds.y);
    }
    ctx.closePath();
    ctx.clip();
  }

  // Kaynak görüntüden kırpma alanını çiz
  ctx.drawImage(
    sourceCanvas,
    bounds.x, bounds.y, bounds.width, bounds.height,
    0, 0, bounds.width, bounds.height
  );

  return canvas;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { stitchCaptures, calculateStitchDimensions, cropImage, calculateCropDimensions };
}

const { calculatePdfPageCount, A4_WIDTH, A4_HEIGHT } = require('./pdf');

describe('calculatePdfPageCount', () => {
  test('tek sayfaya sığan görüntü için 1 döner', () => {
    // A4 oranında bir canvas (210:297) → tam 1 sayfa
    expect(calculatePdfPageCount(210, 297)).toBe(1);
  });

  test('kare görüntü için doğru sayfa sayısı hesaplar', () => {
    // 210x210 canvas → imgHeight = (210 * 210) / 210 = 210mm → ceil(210/297) = 1
    expect(calculatePdfPageCount(210, 210)).toBe(1);
  });

  test('uzun görüntü için birden fazla sayfa döner', () => {
    // 210x594 canvas → imgHeight = (594 * 210) / 210 = 594mm → ceil(594/297) = 2
    expect(calculatePdfPageCount(210, 594)).toBe(2);
  });

  test('çok uzun görüntü için doğru sayfa sayısı', () => {
    // 210x891 canvas → imgHeight = 891mm → ceil(891/297) = 3
    expect(calculatePdfPageCount(210, 891)).toBe(3);
  });

  test('farklı genişlikte canvas için ölçekleme doğru çalışır', () => {
    // 1920x1080 canvas → imgHeight = (1080 * 210) / 1920 = 118.125mm → ceil(118.125/297) = 1
    expect(calculatePdfPageCount(1920, 1080)).toBe(1);
  });

  test('çok uzun dar görüntü birden fazla sayfa gerektirir', () => {
    // 100x10000 canvas → imgHeight = (10000 * 210) / 100 = 21000mm → ceil(21000/297) = 71
    expect(calculatePdfPageCount(100, 10000)).toBe(71);
  });

  test('sayfa yüksekliğini tam bölen görüntü', () => {
    // canvasWidth=210, canvasHeight=297*3=891 → imgHeight=891 → ceil(891/297) = 3
    expect(calculatePdfPageCount(210, 297 * 3)).toBe(3);
  });

  test('sayfa yüksekliğini 1 piksel aşan görüntü ek sayfa gerektirir', () => {
    // canvasWidth=210, canvasHeight=298 → imgHeight=298 → ceil(298/297) = 2
    expect(calculatePdfPageCount(210, 298)).toBe(2);
  });
});

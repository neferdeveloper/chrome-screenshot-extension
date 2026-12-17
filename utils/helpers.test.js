const { generateFilename, calculateBoundingBox } = require('./helpers');

describe('generateFilename', () => {
  test('PNG uzantısı ile doğru format üretir', () => {
    const date = new Date(2024, 0, 15, 9, 5, 3); // 2024-01-15 09:05:03
    expect(generateFilename(date, 'png')).toBe('screenshot_2024-01-15_09-05-03.png');
  });

  test('PDF uzantısı ile doğru format üretir', () => {
    const date = new Date(2024, 11, 31, 23, 59, 59); // 2024-12-31 23:59:59
    expect(generateFilename(date, 'pdf')).toBe('screenshot_2024-12-31_23-59-59.pdf');
  });

  test('tek haneli ay ve gün değerlerini sıfırla doldurur', () => {
    const date = new Date(2025, 2, 5, 1, 2, 3); // 2025-03-05 01:02:03
    expect(generateFilename(date, 'png')).toBe('screenshot_2025-03-05_01-02-03.png');
  });

  test('gece yarısı (00:00:00) doğru çalışır', () => {
    const date = new Date(2024, 5, 1, 0, 0, 0); // 2024-06-01 00:00:00
    expect(generateFilename(date, 'pdf')).toBe('screenshot_2024-06-01_00-00-00.pdf');
  });
});

describe('calculateBoundingBox', () => {
  test('tek noktadan sıfır boyutlu dikdörtgen üretir', () => {
    const result = calculateBoundingBox([{ x: 10, y: 20 }]);
    expect(result).toEqual({ x: 10, y: 20, width: 0, height: 0 });
  });

  test('iki noktadan doğru dikdörtgen hesaplar', () => {
    const result = calculateBoundingBox([
      { x: 5, y: 10 },
      { x: 25, y: 40 }
    ]);
    expect(result).toEqual({ x: 5, y: 10, width: 20, height: 30 });
  });

  test('birden fazla noktayı kapsayan minimum dikdörtgen üretir', () => {
    const points = [
      { x: 10, y: 20 },
      { x: 50, y: 80 },
      { x: 30, y: 10 },
      { x: 5, y: 60 }
    ];
    const result = calculateBoundingBox(points);
    expect(result).toEqual({ x: 5, y: 10, width: 45, height: 70 });
  });

  test('negatif koordinatlarla doğru çalışır', () => {
    const points = [
      { x: -10, y: -20 },
      { x: 10, y: 20 }
    ];
    const result = calculateBoundingBox(points);
    expect(result).toEqual({ x: -10, y: -20, width: 20, height: 40 });
  });

  test('aynı x veya y değerlerine sahip noktalarla çalışır (yatay/dikey çizgi)', () => {
    const points = [
      { x: 0, y: 5 },
      { x: 0, y: 15 },
      { x: 0, y: 10 }
    ];
    const result = calculateBoundingBox(points);
    expect(result).toEqual({ x: 0, y: 5, width: 0, height: 10 });
  });

  test('tüm noktalar aynı olduğunda sıfır boyutlu dikdörtgen üretir', () => {
    const points = [
      { x: 7, y: 3 },
      { x: 7, y: 3 },
      { x: 7, y: 3 }
    ];
    const result = calculateBoundingBox(points);
    expect(result).toEqual({ x: 7, y: 3, width: 0, height: 0 });
  });
});

const fc = require('fast-check');
const { generateFilename, calculateBoundingBox } = require('./helpers');

/**
 * Feature: chrome-screenshot-extension, Property 4: Dosya Adı Format Doğruluğu
 * Validates: Requirements 3.3, 5.1
 *
 * Herhangi bir geçerli Date nesnesi ve dosya uzantısı ('png' veya 'pdf') için,
 * generateFilename fonksiyonunun ürettiği dosya adı
 * screenshot_YYYY-MM-DD_HH-mm-ss.{uzantı} regex kalıbına uymalıdır.
 * Ayrıca dosya adındaki tarih ve saat bileşenleri, girdi Date nesnesinin
 * karşılık gelen değerleriyle eşleşmelidir.
 */
describe('Property 4: Dosya Adı Format Doğruluğu', () => {
  it('should produce filenames matching screenshot_YYYY-MM-DD_HH-mm-ss.{ext} and date/time components should match the input Date', () => {
    const pad = (n) => String(n).padStart(2, '0');

    fc.assert(
      fc.property(
        fc.date({ min: new Date('1970-01-01T00:00:00Z'), max: new Date('2099-12-31T23:59:59Z') }),
        fc.constantFrom('png', 'pdf'),
        (date, extension) => {
          const filename = generateFilename(date, extension);

          // 1. Regex format check
          const regex = /^screenshot_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})\.(png|pdf)$/;
          const match = filename.match(regex);
          expect(match).not.toBeNull();

          // 2. Extension matches input
          expect(match[7]).toBe(extension);

          // 3. Date/time components match the input Date object
          const [, year, month, day, hours, minutes, seconds] = match;
          expect(year).toBe(String(date.getFullYear()));
          expect(month).toBe(pad(date.getMonth() + 1));
          expect(day).toBe(pad(date.getDate()));
          expect(hours).toBe(pad(date.getHours()));
          expect(minutes).toBe(pad(date.getMinutes()));
          expect(seconds).toBe(pad(date.getSeconds()));
        }
      ),
      { numRuns: 100 }
    );
  });
});


/**
 * Feature: chrome-screenshot-extension, Property 3: Serbest Çizim Sınırlayıcı Dikdörtgen Doğruluğu
 * Validates: Requirements 2.5
 *
 * Herhangi bir en az 3 noktadan oluşan nokta dizisi (path) için,
 * hesaplanan sınırlayıcı dikdörtgen (bounding box) tüm noktaları içermeli
 * ve minimum boyutta olmalıdır. Yani: tüm noktalar için
 * bounds.x <= point.x <= bounds.x + bounds.width ve
 * bounds.y <= point.y <= bounds.y + bounds.height sağlanmalı,
 * ve bounds sınırlarında en az bir nokta bulunmalıdır.
 */
describe('Property 3: Serbest Çizim Sınırlayıcı Dikdörtgen Doğruluğu', () => {
  it('should contain all points and be minimal (tight) on all four sides', () => {
    // Use integer coordinates to represent realistic pixel values
    // and avoid IEEE 754 floating-point precision edge cases
    const coordArb = fc.integer({ min: -10000, max: 10000 });
    const pointArb = fc.record({ x: coordArb, y: coordArb });

    fc.assert(
      fc.property(
        fc.array(pointArb, { minLength: 3 }),
        (points) => {
          const bounds = calculateBoundingBox(points);

          // 1. Containment: all points must be within the bounding box
          for (const p of points) {
            expect(p.x).toBeGreaterThanOrEqual(bounds.x);
            expect(p.x).toBeLessThanOrEqual(bounds.x + bounds.width);
            expect(p.y).toBeGreaterThanOrEqual(bounds.y);
            expect(p.y).toBeLessThanOrEqual(bounds.y + bounds.height);
          }

          // 2. Tightness/Minimality: at least one point touches each boundary
          // Note: We use a helper to normalize -0 to 0 for comparison,
          // since IEEE 754 -0 === 0 but Object.is(-0, 0) is false.
          const norm = (v) => (v === 0 ? 0 : v);
          const xs = points.map(p => p.x);
          const ys = points.map(p => p.y);

          expect(norm(Math.min(...xs))).toBe(norm(bounds.x));
          expect(norm(Math.max(...xs))).toBe(norm(bounds.x + bounds.width));
          expect(norm(Math.min(...ys))).toBe(norm(bounds.y));
          expect(norm(Math.max(...ys))).toBe(norm(bounds.y + bounds.height));
        }
      ),
      { numRuns: 100 }
    );
  });
});

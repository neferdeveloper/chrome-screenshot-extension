const fc = require('fast-check');
const { calculatePdfPageCount, A4_WIDTH, A4_HEIGHT } = require('./pdf');

/**
 * Feature: chrome-screenshot-extension, Property 5: PDF Sayfa Sayısı Doğruluğu
 * Validates: Requirements 4.2
 *
 * Herhangi bir pozitif görüntü yüksekliği için, çok sayfalı PDF oluşturma işleminde
 * üretilen sayfa sayısı Math.ceil(imgHeight / pageHeight) formülüne eşit olmalıdır
 * (burada pageHeight A4 sayfa yüksekliğidir).
 */
describe('Property 5: PDF Sayfa Sayısı Doğruluğu', () => {
  it('should return page count equal to Math.ceil(imgHeight / A4_HEIGHT) for any positive canvas dimensions', () => {
    const canvasArb = fc.tuple(
      fc.integer({ min: 1, max: 10000 }),  // canvasWidth
      fc.integer({ min: 1, max: 100000 })  // canvasHeight
    );

    fc.assert(
      fc.property(canvasArb, ([canvasWidth, canvasHeight]) => {
        const result = calculatePdfPageCount(canvasWidth, canvasHeight);
        const imgHeight = (canvasHeight * A4_WIDTH) / canvasWidth;
        const expected = Math.ceil(imgHeight / A4_HEIGHT);

        // Page count must match the formula
        expect(result).toBe(expected);

        // Must always be at least 1 page
        expect(result).toBeGreaterThanOrEqual(1);
      }),
      { numRuns: 100 }
    );
  });

  it('should be monotonically non-decreasing as canvasHeight increases for a fixed width', () => {
    const widthArb = fc.integer({ min: 1, max: 10000 });
    const heightPairArb = fc.tuple(
      fc.integer({ min: 1, max: 100000 }),
      fc.integer({ min: 1, max: 100000 })
    );

    fc.assert(
      fc.property(widthArb, heightPairArb, (canvasWidth, [h1, h2]) => {
        const smaller = Math.min(h1, h2);
        const larger = Math.max(h1, h2);

        const countSmaller = calculatePdfPageCount(canvasWidth, smaller);
        const countLarger = calculatePdfPageCount(canvasWidth, larger);

        // Larger height should never produce fewer pages
        expect(countLarger).toBeGreaterThanOrEqual(countSmaller);
      }),
      { numRuns: 100 }
    );
  });
});

const fc = require('fast-check');
const { calculateStitchDimensions, calculateCropDimensions } = require('./canvas');

/**
 * Feature: chrome-screenshot-extension, Property 1: Viewport Birleştirme Boyut Doğruluğu
 * Validates: Requirements 1.2, 1.3
 *
 * Herhangi bir pozitif viewport genişliği, viewport yüksekliği ve toplam sayfa yüksekliği için;
 * ve bu boyutlara uygun rastgele viewport parçaları dizisi için, birleştirme (stitch) işleminin
 * sonucunda oluşan canvas'ın genişliği viewport genişliğine, yüksekliği ise toplam sayfa
 * yüksekliğine eşit olmalıdır.
 */
describe('Property 1: Viewport Birleştirme Boyut Doğruluğu', () => {
  it('should produce canvas with width === viewportWidth, height === totalHeight, and correct numCaptures', () => {
    // Generate viewportWidth, viewportHeight, then totalHeight >= viewportHeight
    const viewportArb = fc.integer({ min: 1, max: 5000 });
    const paramsArb = fc.tuple(viewportArb, viewportArb).chain(([vw, vh]) =>
      fc.tuple(
        fc.constant(vw),
        fc.constant(vh),
        fc.integer({ min: vh, max: vh * 50 })
      )
    );

    fc.assert(
      fc.property(paramsArb, ([viewportWidth, viewportHeight, totalHeight]) => {
        const expectedCaptures = Math.ceil(totalHeight / viewportHeight);
        const result = calculateStitchDimensions(viewportWidth, viewportHeight, totalHeight, expectedCaptures);

        // 1. Canvas width must equal viewport width
        expect(result.width).toBe(viewportWidth);

        // 2. Canvas height must equal total page height
        expect(result.height).toBe(totalHeight);

        // 3. Number of captures must equal Math.ceil(totalHeight / viewportHeight)
        expect(result.numCaptures).toBe(expectedCaptures);
      }),
      { numRuns: 100 }
    );
  });
});

/**
 * Feature: chrome-screenshot-extension, Property 2: Dikdörtgen Kırpma Boyut Doğruluğu
 * Validates: Requirements 2.4
 *
 * Herhangi bir kaynak görüntü ve geçerli sınırlayıcı dikdörtgen (bounds: x, y, width, height —
 * kaynak görüntü sınırları içinde) için, kırpma işleminin sonucunda oluşan görüntünün genişliği
 * bounds.width'e ve yüksekliği bounds.height'e eşit olmalıdır.
 */
describe('Property 2: Dikdörtgen Kırpma Boyut Doğruluğu', () => {
  it('should produce cropped dimensions with width === bounds.width and height === bounds.height', () => {
    const boundsArb = fc.record({
      x: fc.integer({ min: 0, max: 5000 }),
      y: fc.integer({ min: 0, max: 5000 }),
      width: fc.integer({ min: 1, max: 5000 }),
      height: fc.integer({ min: 1, max: 5000 })
    });

    fc.assert(
      fc.property(boundsArb, (bounds) => {
        const result = calculateCropDimensions(bounds);

        // Cropped width must equal bounds.width
        expect(result.width).toBe(bounds.width);

        // Cropped height must equal bounds.height
        expect(result.height).toBe(bounds.height);
      }),
      { numRuns: 100 }
    );
  });
});

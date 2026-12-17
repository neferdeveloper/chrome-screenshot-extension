const { calculateStitchDimensions, calculateCropDimensions } = require('./canvas');

describe('calculateStitchDimensions', () => {
  test('returns correct dimensions for a single viewport page', () => {
    const result = calculateStitchDimensions(1920, 1080, 1080, 1);
    expect(result).toEqual({ width: 1920, height: 1080, numCaptures: 1 });
  });

  test('returns correct dimensions for a multi-viewport page', () => {
    const result = calculateStitchDimensions(1920, 1080, 3000, 3);
    expect(result).toEqual({ width: 1920, height: 3000, numCaptures: 3 });
  });

  test('canvas width equals viewportWidth', () => {
    const result = calculateStitchDimensions(800, 600, 2400, 4);
    expect(result.width).toBe(800);
  });

  test('canvas height equals totalHeight', () => {
    const result = calculateStitchDimensions(800, 600, 2400, 4);
    expect(result.height).toBe(2400);
  });

  test('numCaptures matches provided captureCount', () => {
    const result = calculateStitchDimensions(1024, 768, 5000, 7);
    expect(result.numCaptures).toBe(7);
  });
});

describe('calculateCropDimensions', () => {
  test('returns correct width and height from bounds', () => {
    const result = calculateCropDimensions({ x: 10, y: 20, width: 300, height: 200 });
    expect(result).toEqual({ width: 300, height: 200 });
  });

  test('returns dimensions for bounds starting at origin', () => {
    const result = calculateCropDimensions({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(result).toEqual({ width: 1920, height: 1080 });
  });

  test('returns dimensions for small crop area', () => {
    const result = calculateCropDimensions({ x: 500, y: 400, width: 1, height: 1 });
    expect(result).toEqual({ width: 1, height: 1 });
  });

  test('width and height are independent of x and y position', () => {
    const result1 = calculateCropDimensions({ x: 0, y: 0, width: 100, height: 50 });
    const result2 = calculateCropDimensions({ x: 999, y: 999, width: 100, height: 50 });
    expect(result1).toEqual(result2);
  });
});

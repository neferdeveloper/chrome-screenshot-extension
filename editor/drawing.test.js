const drawing = require('./drawing');
const bounds = { x: 100, y: 50, width: 400, height: 300 };

test('rectangles are normalized regardless of the drag direction', () => {
  expect(drawing.rectFromPoints({ x: 90, y: 80 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, width: 80, height: 60 });
});

test('points stay inside the current crop', () => {
  expect(drawing.clampPoint({ x: 0, y: 900 }, bounds)).toEqual({ x: 100, y: 350 });
});

test('crops cover whole pixels without leaving the image', () => {
  expect(drawing.snapRect({ x: 120.4, y: 60.6, width: 10.2, height: 10.2 }, bounds)).toEqual({ x: 120, y: 60, width: 11, height: 11 });
  expect(drawing.snapRect({ x: 490.5, y: 340.5, width: 50, height: 50 }, bounds)).toEqual({ x: 490, y: 340, width: 10, height: 10 });
});

test('arrow heads never extend past a short arrow', () => {
  const head = drawing.getArrowHead({ x: 0, y: 0 }, { x: 10, y: 0 }, 20);
  expect(head.left.x).toBeGreaterThanOrEqual(0);
  expect(head.left.y).toBeCloseTo(-head.right.y);
});

test.each([
  [{ type: 'arrow', from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }, false],
  [{ type: 'fill', rect: { width: 20, height: 2 } }, false],
  [{ type: 'fill', rect: { width: 20, height: 20 } }, true],
  [{ type: 'text', text: '  ' }, false],
  [{ type: 'pen', points: [{ x: 0, y: 0 }] }, true]
])('accidental clicks do not create operations: %j', (operation, expected) => {
  expect(drawing.isMeaningful(operation, 4)).toBe(expected);
});

test('multi-line text is drawn line by line and restores the context', () => {
  const context = { save: jest.fn(), restore: jest.fn(), fillText: jest.fn() };
  drawing.render(context, { type: 'text', x: 5, y: 10, text: 'bir\niki', color: '#fff', size: 20 });
  expect(context.fillText.mock.calls).toEqual([['bir', 5, 22.5], ['iki', 5, 47.5]]);
  expect(context.restore).toHaveBeenCalledTimes(1);
});
